import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';

// Authoring only. The browser receives the resulting styles, never the artifact runtime.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.resolve(root, '../tmp/gantt-export-qa');
const runtime = path.resolve(root, '../tmp/gantt-export-runtime');
const artifactModules = process.env.CODEX_ARTIFACT_NODE_MODULES || path.join(process.env.USERPROFILE, '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
await fs.mkdir(runtime, { recursive: true });
await fs.mkdir(output, { recursive: true });
let moduleEntry=path.join(runtime,'entry.mjs');
try { await fs.access(path.join(runtime, 'node_modules')); }
catch { try { await fs.symlink(artifactModules, path.join(runtime, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch { moduleEntry=path.join(path.dirname(artifactModules),'artifact-entry.mjs'); console.log('Junction unavailable; resolving the configured bundled modules directly.'); } }
const runtimeRequire = createRequire(pathToFileURL(moduleEntry));
const { Workbook, SpreadsheetFile } = await import(pathToFileURL(runtimeRequire.resolve('@oai/artifact-tool')));
const strFromU8 = bytes => Buffer.from(bytes).toString('utf8');
// Read-only ZIP extraction with Node's standard library keeps authoring on the bundled runtime.
function unzipSync(bytes) {
  const b=Buffer.from(bytes), out={};let end=b.length-22;
  while(end>=0&&b.readUInt32LE(end)!==0x06054b50)end--;
  if(end<0)throw Error('Invalid XLSX ZIP');
  const count=b.readUInt16LE(end+10);let offset=b.readUInt32LE(end+16);
  for(let i=0;i<count;i++){
    if(b.readUInt32LE(offset)!==0x02014b50)throw Error('Invalid ZIP central directory');
    const method=b.readUInt16LE(offset+10),size=b.readUInt32LE(offset+20),nl=b.readUInt16LE(offset+28),el=b.readUInt16LE(offset+30),cl=b.readUInt16LE(offset+32),local=b.readUInt32LE(offset+42);
    const name=b.subarray(offset+46,offset+46+nl).toString('utf8');
    const start=local+30+b.readUInt16LE(local+26)+b.readUInt16LE(local+28),data=b.subarray(start,start+size);
    out[name]=method===0?data:method===8?inflateRawSync(data):null;
    if(!out[name])throw Error('Unsupported ZIP compression');offset+=46+nl+el+cl;
  }return out;
}
const wb = Workbook.create();
const sheet = wb.worksheets.add('项目甘特图');
sheet.showGridLines = false;
sheet.tabColor = '#203451';
sheet.getRange('A1:N18').format = { font: { name: 'Arial', size: 10, color: '#203451' }, verticalAlignment: 'center', rowHeight: 22 };
sheet.getRange('A2').values = [['项目甘特图']];
sheet.getRange('A2').format = { font: { name: 'Arial', size: 16, bold: true, color: '#203451' }, rowHeight: 28 };
sheet.getRange('A3').values = [['数据截至']];
sheet.getRange('A3').format = { font: { name: 'Arial', size: 9, color: '#758399' } };
sheet.getRange('A7:N7').values = [['WBS','任务名称','负责人','计划开始','计划完成','实际开始','实际截至','状态','进度','进度口径','轨迹','10/01','10/02','10/03']];
sheet.getRange('A7:N7').format = { fill:'#203451', font: { name:'Arial',size:10,bold:true,color:'#FFFFFF' }, horizontalAlignment:'center', verticalAlignment:'center', rowHeight:28, borders:{insideVertical:{style:'thin',color:'#FFFFFF'}} };
const palette = [
 ['A9','正文', {font:{name:'Arial',size:10,color:'#203451'}}],
 ['B9','汇总节点', {font:{name:'Arial',size:10,bold:true,color:'#203451'},fill:'#F3F5FA'}],
 ['C9','层级名称', {font:{name:'Arial',size:10,italic:true,color:'#7A8799'},fill:'#FAFBFD'}],
 ['D9',new Date('2026-10-01T00:00:00Z'), {numberFormat:'yyyy-mm-dd',horizontalAlignment:'center'}],
 ['E9',0.5, {numberFormat:'0.0%',horizontalAlignment:'right'}],
 ['F9','状态', {horizontalAlignment:'center'}],
 ['G9','进度口径', {font:{name:'Arial',size:9,color:'#758399'},wrapText:true}],
 ['H9','', {fill:'#FFFFFF',borders:{bottom:{style:'thin',color:'#F0F2F6'}}}],
 ['I9','计划', {font:{name:'Arial',size:9,color:'#8870CC'},horizontalAlignment:'center'}],
 ['J9','实际', {font:{name:'Arial',size:9,color:'#248F86'},horizontalAlignment:'center'}],
 ['K9','基线', {font:{name:'Arial',size:9,color:'#8991A4'},horizontalAlignment:'center'}],
 ['L9','说明', {font:{name:'Arial',size:9,color:'#758399'},wrapText:true}],
 ['M9',new Date('2026-10-01T00:00:00Z'), {numberFormat:'m/d',horizontalAlignment:'center'}],
 ['N9',new Date('2026-10-01T00:00:00Z'), {numberFormat:'ddd',horizontalAlignment:'center'}],
];
for (const [cell,value,format] of palette) { sheet.getRange(cell).values=[[value]];sheet.getRange(cell).format=format; }
sheet.getRange('L11:L13').values=[[''],[''],['']];
for (const [cell,color] of [['L11','#B9A5F5'],['L12','#56BCAF'],['L13','#B6BDCC']]) sheet.getRange(cell).conditionalFormats.addCustom('=TRUE()', {fill:color});
sheet.getRange('A1:A18').format.columnWidth=12;
sheet.getRange('B1:B18').format.columnWidth=30;
sheet.getRange('C1:N18').format.columnWidth=15;
sheet.freezePanes.freezeRows(7);sheet.freezePanes.freezeColumns(2);
wb.recalculate();
console.log((await wb.inspect({kind:'table',range:'项目甘特图!A7:G9',include:'values,formulas',tableMaxRows:3,tableMaxCols:7,maxChars:1000})).ndjson);
const file=await SpreadsheetFile.exportXlsx(wb);
const filename=path.join(output,'项目甘特导出样式.xlsx');
await file.save(filename);
const archive=unzipSync(await fs.readFile(filename));
const sheetXml=strFromU8(archive['xl/worksheets/sheet1.xml']).replace(/(<\/?)x:/g,'$1');
const styles={};
const anchors={title:'A2',meta:'A3',header:'A7',body:'A9',group:'B9',context:'C9',date:'D9',percent:'E9',status:'F9',label:'G9',timeline:'H9',planLabel:'I9',actualLabel:'J9',baselineLabel:'K9',note:'L9',bucketStart:'M9',bucketDay:'N9'};
for(const [key,cell] of Object.entries(anchors)){const match=sheetXml.match(new RegExp(`<c\\b[^>]*\\br="${cell}"[^>]*>`));styles[key]=Number(match?.[0].match(/\bs="(\d+)"/)?.[1]||0);}
const dxfs={};
for(const [key,cell]of [['plan','L11'],['actual','L12'],['baseline','L13']]){const match=sheetXml.match(new RegExp(`<conditionalFormatting\\b[^>]*sqref="${cell}(?::${cell})?"[^>]*>([\\s\\S]*?)</conditionalFormatting>`));const dxf=match?.[1].match(/dxfId="(\d+)"/);if(!dxf)throw Error('Missing conditional style '+key);dxfs[key]=Number(dxf[1]);}
const payload={stylesXml:strFromU8(archive['xl/styles.xml']).replace(/(<\/?)x:/g,'$1').replace('xmlns:x=','xmlns='),themeXml:archive['xl/theme/theme1.xml']?strFromU8(archive['xl/theme/theme1.xml']):null,styles,dxfs};
await fs.writeFile(path.join(root,'src/gantt-xlsx-template-payload.mjs'),'// Generated by scripts/build-gantt-export-template.mjs using the bundled artifact runtime.\nexport const GANTT_XLSX_TEMPLATE = '+JSON.stringify(payload)+';\n');
try { const image=await wb.render({sheetName:'项目甘特图',range:'A1:N13',scale:1,format:'png'});await fs.writeFile(path.join(output,'样式预览.png'),new Uint8Array(await image.arrayBuffer())); }
catch(error){console.log('Template render unavailable: '+error.message);}
console.log(JSON.stringify({template:filename,styles,dxfs}));
