import { zipSync, strToU8 } from 'fflate';
import { GANTT_XLSX_TEMPLATE as template } from './gantt-xlsx-template-payload.mjs';
import { exportText } from './gantt-export-locale.mjs';

const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const DAY=86400000;
const text=value=>String(value??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const col=index=>{let label='';for(let n=index;n>0;n=Math.floor((n-1)/26))label=String.fromCharCode(65+(n-1)%26)+label;return label;};
const cleanString=value=>{const v=String(value??'');if(v.length>32767)throw Error('导出文字超出Excel单元格长度，请缩短标题或任务名称');return v;};

export function excelDate(value) {
  if(value===null||value===undefined||value==='')return null;
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d$/.test(value))throw Error('导出包含无效日期');
  const n=Date.parse(value+'T00:00:00Z');
  if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,10)!==value||value<'1900-01-01')throw Error('Excel导出日期须为1900年以后有效日期');
  return (n-Date.UTC(1899,11,31))/DAY+(value>='1900-03-01'?1:0);
}

export function filenameGanttXlsx(model) {
  const fallback=exportText(model.language).ganttTitle;
  const label=String(model.title||model.projectName||fallback).replace(/[<>:"/\\|?*\u0000-\u001F]/g,'_').replace(/[. ]+$/g,'').slice(0,90)||fallback;
  return `${label}_${model.range.start}_${model.range.end}.xlsx`;
}

const inlineCell=(ref,value,style)=>`<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${text(cleanString(value))}</t></is></c>`;
const numberCell=(ref,value,style)=>value===null||value===undefined?`<c r="${ref}" s="${style}"/>`:`<c r="${ref}" s="${style}"><v>${value}</v></c>`;
const lengthUnits=value=>[...String(value??'')].reduce((n,c)=>n+(c.charCodeAt(0)>255?2:1),0);

function layout(model) {
  const t=exportText(model.language),english=model.language==='en',dateWidth=english?14:12.5;
  const fields=[{key:'wbs',label:'WBS',width:12},{key:'name',label:t.taskName,width:42}];
  if(model.columns?.includeOwner)fields.push({key:'owner',label:t.owner,width:17});
  fields.push({key:'plannedStart',label:t.plannedStart,width:dateWidth,date:true},{key:'plannedFinish',label:t.plannedFinish,width:dateWidth,date:true});
  if(model.includeActual)fields.push({key:'actualStart',label:t.actualStart,width:dateWidth,date:true},{key:'actualFinish',label:t.actualFinish,width:dateWidth,date:true});
  if(model.includeBaseline)fields.push({key:'baselineStart',label:t.baselineStart,width:dateWidth,date:true},{key:'baselineFinish',label:t.baselineFinish,width:dateWidth,date:true});
  if(model.columns?.includeStatus)fields.push({key:'status',label:t.status,width:english?17:12});
  if(model.columns?.includeProgress)fields.push({key:'progress',label:t.progress,width:english?14:11},{key:'progressLabel',label:t.progressBasis,width:23});
  fields.push({key:'track',label:t.track,width:english?13:9});
  const positions=Object.fromEntries(fields.map((f,i)=>[f.key,i+1]));
  return {fields,positions,timelineStart:fields.length+1,last:fields.length+model.buckets.length};
}

// This writes the displayed snapshot only; it never includes internal records or IDs.
export function buildGanttXlsx(model) {
  if(!model||!Array.isArray(model.rows)||!model.rows.length)throw Error('请先选择需要导出的计划条目');
  if(!Array.isArray(model.buckets)||!model.buckets.length||model.buckets.length>120)throw Error('导出时间轴须为1至120列，请缩小日期范围或改用周/月');
  if(model.rows.length>5000)throw Error('单次最多导出5000项，请按节点分批导出');
  const t=exportText(model.language),english=model.language==='en';
  const sheetName=t.sheetName,quotedSheet="'"+sheetName.replace(/'/g,"''")+"'";
  const {fields,positions,timelineStart,last}=layout(model),lastCol=col(last),styles=template.styles;
  const header=8,helper=9,first=10,merges=[],rows=[],rules=[];
  let stylesXml=template.stylesXml.replace(/<patternFill patternType="solid">\s*<bgColor rgb="([^"]+)"\s*\/>/g,'<patternFill patternType="solid"><fgColor rgb="$1"/><bgColor rgb="$1"/>');
  if(english)stylesXml=stylesXml.replace(/formatCode="ddd"/g,'formatCode="[$-409]ddd"');
  const xfsMatch=stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);
  if(!xfsMatch)throw Error('甘特图样式模板无效');
  const xfs=[...xfsMatch[1].matchAll(/<xf\b[^>]*(?:\/>|>[\s\S]*?<\/xf>)/g)].map(m=>m[0]);
  const extraStyles=[],indents=new Map();
  function nameStyle(base,depth){
    const indent=Math.min(15,Math.max(0,Number(depth)||0)),key=base+':'+indent;
    if(indents.has(key))return indents.get(key);
    let xf=xfs[base];if(!xf)throw Error('甘特图样式索引无效');
    const alignment=`<alignment horizontal="left" vertical="center" wrapText="1" indent="${indent}"/>`;
    if(/<alignment\b/.test(xf))xf=xf.replace(/<alignment\b[^>]*\/>/,alignment);
    else xf=xf.endsWith('/>')?xf.slice(0,-2)+'>'+alignment+'</xf>':xf.replace('</xf>',alignment+'</xf>');
    const id=xfs.length+extraStyles.length;extraStyles.push(xf);indents.set(key,id);return id;
  }
  const sheetRow=(r,cells,height=22,attrs='')=>`<row r="${r}" ht="${height}" customHeight="1" ${attrs}>${cells.join('')}</row>`;
  const mergedLine=(r,value,style,height)=>{merges.push(`A${r}:${lastCol}${r}`);rows.push(sheetRow(r,[inlineCell('A'+r,value,style)],height));};
  rows.push(sheetRow(1,[],8));
  mergedLine(2,model.title||`${model.projectName||''} ${t.ganttTitle}`.trim(),styles.title,30);
  const version=model.planVersion===null||model.planVersion===undefined||model.planVersion===''?NaN:Number(model.planVersion),asOf=excelDate(model.asOf);
  if(asOf===null)throw Error('请提供导出数据业务日');
  const generated=String(model.generatedAt||'').replace('T',' ').replace(/\.\d{3}Z$/,' UTC');
  rows.push(sheetRow(3,[inlineCell('A3',t.asOf,styles.meta),numberCell('B3',asOf,styles.date),inlineCell('C3',t.planVersion,styles.meta),Number.isFinite(version)?numberCell('D3',version,styles.body):inlineCell('D3',t.unavailable,styles.meta),inlineCell('E3',t.exportedAt,styles.meta),inlineCell('F3',generated,styles.meta)],22));
  if(last>=6)merges.push(`F3:${lastCol}3`);
  mergedLine(4,`${model.projectName||''}  ${t.selected}: ${model.selectedCount??model.rows.filter(r=>!r.contextOnly).length}   ${t.context}: ${model.contextCount??model.rows.filter(r=>r.contextOnly).length}   ${t.range}: ${model.range?.start||''} – ${model.range?.end||''}`,styles.meta,22);
  rows.push(sheetRow(5,[inlineCell('A5',t.planned,styles.planLabel),inlineCell('B5',model.includeActual?t.actual:'',styles.actualLabel),inlineCell('C5',model.includeBaseline?t.baseline:'',styles.baselineLabel)],20));
  mergedLine(6,t.editDatesNote,styles.note,28);
  rows.push(sheetRow(7,[],8));
  const headCells=fields.map((f,i)=>{merges.push(`${col(i+1)}${header}:${col(i+1)}${helper}`);return inlineCell(col(i+1)+header,f.label,styles.header);});
  const lowerCells=[];
  for(const [i,bucket]of model.buckets.entries()){
    const c=col(timelineStart+i),start=excelDate(bucket.start),end=excelDate(bucket.end);
    if(start===null||end===null||end<start)throw Error('导出时间轴区间无效');
    headCells.push(numberCell(c+header,start,styles.bucketStart));
    lowerCells.push(numberCell(c+helper,end,model.granularity==='day'?styles.bucketDay:styles.bucketStart));
  }
  rows.push(sheetRow(header,headCells,23),sheetRow(helper,lowerCells,21));
  const tracks=[{key:'plan',label:t.planned,start:'plannedStart',end:'plannedFinish',style:styles.planLabel}];
  if(model.includeActual)tracks.push({key:'actual',label:t.actual,start:'actualStart',end:'actualFinish',style:styles.actualLabel});
  if(model.includeBaseline)tracks.push({key:'baseline',label:t.baseline,start:'baselineStart',end:'baselineFinish',style:styles.baselineLabel});
  let rowNumber=first,priority=0;
  for(const item of model.rows){
    const count=item.contextOnly?1:tracks.length,anchor=rowNumber,endRow=anchor+count-1,depth=Math.min(7,Math.max(0,Number(item.depth)||0));
    const base=item.contextOnly?styles.context:item.group?styles.group:styles.body;
    const lines=Math.max(1,Math.ceil(lengthUnits(item.name)/Math.max(12,42-depth*2)));
    const height=Math.min(120,Math.max(item.contextOnly?22:18,Math.ceil(lines*13/count)));
    for(let band=0;band<count;band++){
      const track=item.contextOnly?null:tracks[band],cells=[];
      for(const [i,field]of fields.entries()){
        const ref=col(i+1)+rowNumber;
        if(field.key==='track'){cells.push(inlineCell(ref,item.contextOnly?t.hierarchy:track.label,item.contextOnly?styles.context:track.style));continue;}
        if(band>0)continue;
        if(count>1)merges.push(`${col(i+1)}${anchor}:${col(i+1)}${endRow}`);
        const value=item.contextOnly&&!['wbs','name'].includes(field.key)?null:item[field.key];
        if(field.date)cells.push(numberCell(ref,excelDate(value),styles.date));
        else if(field.key==='progress'){
          const ratio=value===null||value===undefined?null:Number(value);
          if(ratio!==null&&(!Number.isFinite(ratio)||ratio<0||ratio>1))throw Error('导出进度比例须在0至1之间');
          cells.push(numberCell(ref,ratio,styles.percent));
        }else cells.push(inlineCell(ref,value??'',field.key==='name'?nameStyle(base,item.depth):field.key==='progressLabel'?styles.label:field.key==='status'?styles.status:base));
      }
      rows.push(sheetRow(rowNumber,cells,height,`outlineLevel="${depth}"`));
      if(track){
        const s='$'+col(positions[track.start])+'$'+anchor,e='$'+col(positions[track.end])+'$'+anchor;
        const begin=`IF(ISNUMBER(${s}),${s},${e})`,finish=track.key==='actual'?`IF(ISNUMBER(${e}),${e},IF(ISNUMBER(${s}),$B$3,""))`:e;
        const startCol=col(timelineStart),formula=`AND(OR(ISNUMBER(${s}),ISNUMBER(${e})),OR(${s}="",ISNUMBER(${s})),OR(${e}="",ISNUMBER(${e})),ISNUMBER(${begin}),ISNUMBER(${finish}),${begin}<=${finish},${startCol}$${header}<=${finish},${startCol}$${helper}>=${begin})`;
        rules.push(`<conditionalFormatting sqref="${startCol}${rowNumber}:${lastCol}${rowNumber}"><cfRule type="expression" dxfId="${template.dxfs[track.key]}" priority="${++priority}"><formula>${text(formula)}</formula></cfRule></conditionalFormatting>`);
      }
      rowNumber++;
    }
  }
  const dataEnd=rowNumber-1;
  rows.push(sheetRow(rowNumber++,[],9));
  for(const note of [...(model.notes||[]),t.fileNote]){
    const r=rowNumber++;merges.push(`A${r}:${lastCol}${r}`);rows.push(sheetRow(r,[inlineCell('A'+r,note,styles.note)],Math.min(56,Math.max(22,Math.ceil(lengthUnits(note)/Math.max(75,last*7))*13))));
  }
  stylesXml=stylesXml.replace(xfsMatch[0],`<cellXfs count="${xfs.length+extraStyles.length}">${xfs.join('')}${extraStyles.join('')}</cellXfs>`);
  const columns=fields.map((f,i)=>`<col min="${i+1}" max="${i+1}" width="${f.width}" customWidth="1"/>`).join('')+`<col min="${timelineStart}" max="${last}" width="${model.granularity==='day'?5.3:8}" customWidth="1" style="${styles.timeline}"/>`;
  const footer=english?`&L${t.footerNote}&RPage &P / &N`:`&L${t.footerNote}&R第 &P / &N 页`;
  const sheet=XML+`<worksheet xmlns="${NS}" xmlns:r="${REL}"><sheetPr><tabColor rgb="FF203451"/><outlinePr summaryBelow="0"/><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${lastCol}${rowNumber-1}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0" zoomScale="85"><pane xSplit="2" ySplit="9" topLeftCell="C10" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="C10" sqref="C10"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18" outlineLevelRow="7"/><cols>${columns}</cols><sheetData>${rows.join('')}</sheetData><mergeCells count="${merges.length}">${merges.map(ref=>`<mergeCell ref="${ref}"/>`).join('')}</mergeCells>${rules.join('')}<printOptions horizontalCentered="0" gridLines="0"/><pageMargins left="0.25" right="0.25" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup paperSize="8" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>${text(footer)}</oddFooter></headerFooter></worksheet>`;
  const workbook=XML+`<workbook xmlns="${NS}" xmlns:r="${REL}"><workbookPr date1904="0"/><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="${text(sheetName)}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">${text(quotedSheet)}!$A$1:$${lastCol}$${rowNumber-1}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">${text(quotedSheet)}!$1:$9,${text(quotedSheet)}!$A:$B</definedName></definedNames><calcPr calcId="191029" fullCalcOnLoad="1" forceFullCalc="1" calcMode="auto"/></workbook>`;
  const relationships=XML+`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/>${template.themeXml?`<Relationship Id="rId3" Type="${REL}/theme" Target="theme/theme1.xml"/>`:''}</Relationships>`;
  const contentTypes=XML+`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${template.themeXml?'<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>':''}</Types>`;
  const files={'[Content_Types].xml':strToU8(contentTypes),'_rels/.rels':strToU8(XML+`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),'xl/workbook.xml':strToU8(workbook),'xl/_rels/workbook.xml.rels':strToU8(relationships),'xl/styles.xml':strToU8(stylesXml),'xl/worksheets/sheet1.xml':strToU8(sheet)};
  if(template.themeXml)files['xl/theme/theme1.xml']=strToU8(template.themeXml);
  return zipSync(files,{level:6});
}
