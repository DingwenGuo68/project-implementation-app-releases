import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import readExcelFile from 'read-excel-file/node';
import { buildGanttXlsx, excelDate, filenameGanttXlsx } from '../src/gantt-xlsx.mjs';
import { exportText } from '../src/gantt-export-locale.mjs';

function fixture(overrides={}) {
  const item={id:'INTERNAL-DO-NOT-EXPORT',wbs:'7.7.1',name:'入网与通信检查',depth:2,contextOnly:false,group:false,owner:'合成实施人',plannedStart:'2026-09-25',plannedFinish:'2026-09-30',actualStart:'2026-09-25',actualFinish:null,baselineStart:'2026-09-24',baselineFinish:'2026-09-29',status:'进行中',progress:0.5,progressLabel:'50/100 台',ip:'192.0.2.10',credential:'PRIVATE-SECRET',notes:'INTERNAL-NOTES'};
  return {title:'客户项目计划',projectName:'合成仓储项目',planVersion:3,asOf:'2026-09-28',generatedAt:'2026-10-30T12:00:00.000Z',range:{start:'2026-09-24',end:'2026-09-30'},granularity:'day',buckets:Array.from({length:7},(_,i)=>({start:`2026-09-${24+i}`,end:`2026-09-${24+i}`,label:`09/${24+i}`})),columns:{includeOwner:true,includeStatus:true,includeProgress:true},includeActual:true,includeBaseline:true,rows:[{id:'INTERNAL-PARENT',wbs:'7',name:'现场实施',depth:0,contextOnly:true,group:true,owner:'HIDDEN-OWNER',plannedStart:'2026-01-01',plannedFinish:'2026-12-31',status:'UNSELECTED-STATUS',progress:0.9,progressLabel:'UNSELECTED-LABEL'},item],notes:['所选条目为当前项目快照。'],selectedCount:1,contextCount:1,...overrides};
}
const archive=m=>unzipSync(buildGanttXlsx(m));
const xml=(a,path)=>strFromU8(a[path]);

test('Excel date serials are numeric, retain whole days across DST and respect the 1900 compatibility boundary',()=>{
  assert.equal(excelDate('1900-01-01'),1);
  assert.equal(excelDate('1900-02-28'),59);
  assert.equal(excelDate('1900-03-01'),61);
  assert.equal(excelDate('2026-03-30')-excelDate('2026-03-28'),2);
  assert.equal(excelDate('2028-03-01')-excelDate('2028-02-28'),2);
  assert.equal(excelDate(''),null);
  for(const d of ['2026-02-29','2026-13-01','1899-12-31','2026/10/01'])assert.throws(()=>excelDate(d),/日期/);
});

test('one real workbook sheet contains editable dates, numeric percentages and no fabricated actual finish',async()=>{
  const model=fixture(),sheets=await readExcelFile(Buffer.from(buildGanttXlsx(model)));
  assert.deepEqual(sheets.map(s=>s.sheet),['项目甘特图']);
  const rows=sheets[0].data,headers=rows[7],record=rows[10];
  assert.equal(headers[3],'计划开始');assert.equal(headers[6],'实际完成');
  assert.ok(record[3] instanceof Date);assert.equal(record[3].toISOString().slice(0,10),'2026-09-25');
  assert.ok(record[5] instanceof Date);assert.equal(record[6],null);
  assert.equal(record[10],0.5);assert.equal(record[11],'50/100 台');
  assert.ok(rows[2][1] instanceof Date);assert.equal(rows[2][1].toISOString().slice(0,10),model.asOf);
});

test('native conditional formats use editable date cells and a fixed business-day cutoff for ongoing actual bars',()=>{
  const a=archive(fixture()),s=xml(a,'xl/worksheets/sheet1.xml'),styles=xml(a,'xl/styles.xml');
  assert.equal((s.match(/<conditionalFormatting\b/g)||[]).length,3);
  assert.match(s,/<conditionalFormatting sqref="N11:T11">/);
  assert.match(s,/<conditionalFormatting sqref="N12:T12">/);
  assert.match(s,/<conditionalFormatting sqref="N13:T13">/);
  assert.match(s,/\$D\$11/);assert.match(s,/\$E\$11/);assert.match(s,/N\$8/);assert.match(s,/N\$9/);
  assert.match(s,/IF\(ISNUMBER\(\$G\$11\),\$G\$11,IF\(ISNUMBER\(\$F\$11\),\$B\$3,&quot;&quot;\)\)/);
  assert.match(styles,/<dxfs count="3">/);assert.match(styles,/FFB9A5F5/);assert.match(styles,/FF56BCAF/);assert.match(styles,/FFB6BDCC/);
  assert.doesNotMatch(s,/<f>/,'task cells are data, not generated or user-provided formulas');
});

test('a missing planned start remains blank and the formula draws a finish-date point rather than inventing a duration',async()=>{
  const model=fixture();model.rows[1].plannedStart=null;model.rows[1].actualStart=null;model.rows[1].actualFinish='2026-09-28';
  const a=archive(model),s=xml(a,'xl/worksheets/sheet1.xml');
  assert.match(s,/IF\(ISNUMBER\(\$D\$11\),\$D\$11,\$E\$11\)/);
  const rows=(await readExcelFile(Buffer.from(buildGanttXlsx(model))))[0].data;
  assert.equal(rows[10][3],null);assert.equal(rows[10][5],null);assert.equal(rows[10][6].toISOString().slice(0,10),'2026-09-28');
});

test('context ancestors contain names only and export never serializes private extras or stable internal IDs',()=>{
  const a=archive(fixture()),s=xml(a,'xl/worksheets/sheet1.xml');
  const context=s.match(/<row r="10"[\s>][\s\S]*?<\/row>/)?.[0];
  assert.ok(context);assert.match(context,/现场实施/);assert.doesNotMatch(context,/<v>/);
  const all=Object.values(a).map(strFromU8).join('');
  for(const secret of ['HIDDEN-OWNER','UNSELECTED-STATUS','UNSELECTED-LABEL','INTERNAL-DO-NOT-EXPORT','INTERNAL-PARENT','PRIVATE-SECRET','INTERNAL-NOTES','192.0.2.10'])assert.ok(!all.includes(secret),secret);
});

test('all user text is inert inline text and invalid XML control characters are removed',()=>{
  const model=fixture();model.title='=HYPERLINK("https://example.invalid")';model.rows[1].name='=1+1 <tag> & "quote"\u0001';
  const s=xml(archive(model),'xl/worksheets/sheet1.xml');
  assert.match(s,/t="inlineStr"/);assert.match(s,/=1\+1 &lt;tag&gt; &amp; &quot;quote&quot;/);assert.doesNotMatch(s,/\u0001|<f>|<hyperlinks/);
});

test('frozen labels and headers, real outline levels and repeatable landscape print titles are preserved',()=>{
  const a=archive(fixture()),s=xml(a,'xl/worksheets/sheet1.xml'),w=xml(a,'xl/workbook.xml');
  assert.match(s,/xSplit="2" ySplit="9" topLeftCell="C10"/);assert.match(s,/showGridLines="0"/);assert.match(s,/outlineLevel="2"/);
  assert.match(s,/orientation="landscape" fitToWidth="1" fitToHeight="0"/);
  assert.match(w,/_xlnm.Print_Titles/);assert.match(w,/\$1:\$9/);assert.match(w,/\$A:\$B/);assert.match(w,/_xlnm.Print_Area/);
});

test('optional columns and baseline tracks are omitted rather than hidden, without mutating the input',async()=>{
  const model=fixture({columns:{includeOwner:false,includeStatus:false,includeProgress:false},includeActual:false,includeBaseline:false}),before=structuredClone(model);
  const a=archive(model),s=xml(a,'xl/worksheets/sheet1.xml');
  const headers=(await readExcelFile(Buffer.from(buildGanttXlsx(model))))[0].data[7];
  for(const field of ['负责人','状态','完成进度','进度口径','实际开始','实际完成','基线开始','基线完成'])assert.ok(!headers.includes(field),field);
  assert.equal((s.match(/<conditionalFormatting\b/g)||[]).length,1);assert.deepEqual(model,before);
});

test('the actual legend is omitted when actual execution is disabled in either language',async()=>{
  for(const language of ['zh','en']){
    const model=fixture({language,includeActual:false,includeBaseline:true}),t=exportText(language);
    const rows=(await readExcelFile(Buffer.from(buildGanttXlsx(model))))[0].data;
    assert.equal(rows[4][0],t.planned);assert.equal(rows[4][1],null);assert.equal(rows[4][2],t.baseline);
    assert.ok(!rows[7].includes(t.actualStart));assert.ok(!rows[7].includes(t.actualFinish));
    assert.ok(!rows.slice(9).some(row=>row[10]===t.actual),'no actual track appears');
  }
});

test('unknown progress is an empty numeric cell and explicit review state stays visible',async()=>{
  const model=fixture();model.rows[1].progress=null;model.rows[1].progressLabel='完成待复核';model.rows[1].status='待复核';
  const rows=(await readExcelFile(Buffer.from(buildGanttXlsx(model))))[0].data;
  assert.equal(rows[10][10],null);assert.equal(rows[10][9],'待复核');assert.equal(rows[10][11],'完成待复核');
});

test('weekly intervals remain typed ranges and share date-driven overlap rules',()=>{
  const model=fixture({granularity:'week',buckets:[{start:'2026-09-21',end:'2026-09-27',label:'09/21–09/27'},{start:'2026-09-28',end:'2026-10-04',label:'09/28–10/04'}]});
  const s=xml(archive(model),'xl/worksheets/sheet1.xml');
  assert.match(s,new RegExp(`<c r="N8"[^>]*><v>${excelDate('2026-09-21')}</v>`));
  assert.match(s,new RegExp(`<c r="N9"[^>]*><v>${excelDate('2026-09-27')}</v>`));
});

test('unsupported ranges, malformed dates, oversized cells and invalid progress fail before download',()=>{
  assert.throws(()=>buildGanttXlsx(fixture({rows:[]})),/选择/);
  assert.throws(()=>buildGanttXlsx(fixture({buckets:[]})),/时间轴/);
  assert.throws(()=>buildGanttXlsx(fixture({buckets:Array(121).fill({start:'2026-09-01',end:'2026-09-02'})})),/120/);
  const m=fixture();m.rows[1].progress=2;assert.throws(()=>buildGanttXlsx(m),/比例/);
  m.rows[1].progress=0.5;m.rows[1].plannedFinish='2026-02-30';assert.throws(()=>buildGanttXlsx(m),/日期/);
  assert.throws(()=>buildGanttXlsx(fixture({title:'x'.repeat(32768)})),/长度/);
});

test('download filenames preserve useful range labels and remove unsupported filename characters',()=>{
  assert.equal(filenameGanttXlsx(fixture({title:'客户/项目:计划?'})),'客户_项目_计划__2026-09-24_2026-09-30.xlsx');
});

test('English Excel localizes worksheet, fixed headings, metadata, legends, track labels and print references',async()=>{
  const model=fixture({language:'en',title:'Customer schedule',projectName:'Warehouse implementation',planVersion:null,notes:['Selected records are a schedule snapshot.']});
  model.rows[0].name='On-site implementation';
  Object.assign(model.rows[1],{name:'Network checks',owner:'Implementation team',status:'In progress',progressLabel:'50/100 units'});
  const t=exportText('en'),a=archive(model),s=xml(a,'xl/worksheets/sheet1.xml'),w=xml(a,'xl/workbook.xml');
  const sheets=await readExcelFile(Buffer.from(buildGanttXlsx(model))),rows=sheets[0].data;
  assert.equal(sheets[0].sheet,'Project Gantt');
  for(const value of [t.taskName,t.owner,t.plannedStart,t.plannedFinish,t.actualStart,t.actualFinish,t.baselineStart,t.baselineFinish,t.status,t.progress,t.progressBasis,t.track])assert.ok(rows[7].includes(value),value);
  assert.equal(rows[2][0],t.asOf);assert.equal(rows[2][2],t.planVersion);assert.equal(rows[2][3],t.unavailable);assert.equal(rows[2][4],t.exportedAt);
  assert.equal(rows[4][0],t.planned);assert.equal(rows[4][1],t.actual);assert.equal(rows[4][2],t.baseline);
  assert.equal(rows[9][12],t.hierarchy);assert.equal(rows[10][12],t.planned);assert.equal(rows[11][12],t.actual);assert.equal(rows[12][12],t.baseline);
  assert.ok(!rows.flat().filter(v=>typeof v==='string').some(v=>/[\u3400-\u9fff]/.test(v)),'fixed output labels must be English');
  assert.match(w,/name="Project Gantt"/);assert.match(w,/Project Gantt&apos;!\$A\$1/);assert.match(w,/Project Gantt&apos;!\$1:\$9/);assert.doesNotMatch(w,/项目甘特图/);
  assert.match(s,/Page &amp;P \/ &amp;N/);assert.ok(s.includes(t.footerNote));
  assert.match(xml(a,'xl/styles.xml'),/\[\$-409\]ddd/,'weekday labels stay English in non-English Excel locales');
});

test('English export preserves already supplied display names and does not translate or modify source task text',async()=>{
  const model=fixture({language:'en',title:'Customer schedule',projectName:'Warehouse project',notes:[]}),original='用户自定义任务名称';
  model.rows[1].name=original;const before=structuredClone(model);
  const rows=(await readExcelFile(Buffer.from(buildGanttXlsx(model))))[0].data;
  assert.equal(rows[10][1],original);assert.deepEqual(model,before);
  assert.ok(filenameGanttXlsx({...model,title:'',projectName:''}).startsWith(exportText('en').ganttTitle));
});
