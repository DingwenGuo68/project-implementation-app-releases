import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGanttPrintHtml, getGanttPrintPageCount, openGanttPrint } from '../src/gantt-print.mjs';

const model=()=>({title:'客户甘特图',projectName:'合成项目',planVersion:7,asOf:'2026-10-15',generatedAt:'2026-10-30T10:00:00.000Z',range:{start:'2026-10-01',end:'2026-10-31'},granularity:'day',columns:{includeOwner:false,includeStatus:true,includeProgress:true},includeActual:true,includeBaseline:true,selectedCount:1,contextCount:1,
  buckets:Array.from({length:31},(_,i)=>({start:`2026-10-${String(i+1).padStart(2,'0')}`,end:`2026-10-${String(i+1).padStart(2,'0')}`,label:String(i+1)})),
  rows:[{id:'P',wbs:'1',name:'上级名称',depth:0,contextOnly:true},{id:'T',wbs:'1.1',name:'参数调试',depth:1,plannedStart:'2026-10-05',plannedFinish:'2026-10-20',actualStart:'2026-10-06',actualFinish:null,baselineStart:'2026-10-04',baselineFinish:'2026-10-18',status:'进行中',progress:null,progressLabel:'进行中'}],notes:['进度是导出快照，不回写项目。']});

test('print view keeps original dates, explicit context and ongoing status without inventing an actual finish',()=>{
  const m=model(),before=structuredClone(m),html=buildGanttPrintHtml(m);
  assert.match(html,/2026-10-06 → 未完成/);
  assert.doesNotMatch(html,/2026-10-06 → 2026-10-15/);
  assert.match(html,/class="context"/);assert.match(html,/class="bar actual drawn"/);
  assert.match(html,/进行中/);assert.doesNotMatch(html,/>0%</);assert.deepEqual(m,before);
});
test('only selected columns reach output and user supplied text is escaped as text',()=>{
  const m=model();m.title='</title><script>alert(1)</script>';m.rows[1].name='<img src=x onerror="leak()">';m.rows[1].owner='DO-NOT-SHARE';m.notes=['<&>'];
  const html=buildGanttPrintHtml(m);assert.doesNotMatch(html,/<script>|<img |DO-NOT-SHARE/);assert.match(html,/&lt;script&gt;/);assert.match(html,/&lt;&amp;&gt;/);assert.doesNotMatch(html,/https?:\/\//);
});
test('long schedules paginate horizontally with repeated task dates and captions, not clipped rows',()=>{
  const m=model(),html=buildGanttPrintHtml(m,{paper:'A4'});assert.equal(getGanttPrintPageCount(m,'A4'),2);
  assert.equal((html.match(/<section class="sheet-page">/g)||[]).length,2);assert.equal((html.match(/>参数调试<\/span>/g)||[]).length,2);
  assert.match(html,/本页时间：2026-10-01 — 2026-10-16/);assert.match(html,/本页时间：2026-10-17 — 2026-10-31/);assert.match(html,/@page\{size:A4 landscape/);
});
test('a finish-only task draws one date point instead of an inferred span',()=>{
  const m=model();Object.assign(m.rows[1],{plannedStart:null,plannedFinish:'2026-10-20',actualStart:null,actualFinish:null,baselineStart:null,baselineFinish:null});
  const html=buildGanttPrintHtml(m);assert.equal((html.match(/bar plan drawn/g)||[]).length,1);assert.equal((html.match(/bar actual drawn/g)||[]).length,0);assert.match(html,/开始未填 → 2026-10-20/);
});
test('invalid print options and excessive page counts fail explicitly before opening a popup',()=>{
  assert.throws(()=>buildGanttPrintHtml(model(),{paper:'A0'}),/A3.*A4/);
  const m=model();m.rows=Array.from({length:1000},()=>({...m.rows[1]}));assert.throws(()=>buildGanttPrintHtml(m,{paper:'A4'}),/超过120页/);
  assert.throws(()=>buildGanttPrintHtml({...model(),rows:[]}),/选择/);
});
test('blocked print popup reports a recoverable error instead of pretending a PDF was downloaded',()=>{
  const old=globalThis.window;try{globalThis.window={open:()=>null};assert.throws(()=>openGanttPrint(model()),/拦截.*选择仍保留/);}finally{if(old===undefined)delete globalThis.window;else globalThis.window=old;}
});

test('English print uses English template labels, legends and missing-date text',()=>{
  const m=model();Object.assign(m,{language:'en',title:'Client Gantt',projectName:'Warehouse Alpha',notes:['Progress is an export snapshot.']});
  Object.assign(m.rows[0],{name:'Installation'});Object.assign(m.rows[1],{name:'Network check',status:'In progress',progressLabel:'In progress'});
  const html=buildGanttPrintHtml(m);assert.match(html,/<html lang="en">/);assert.match(html,/Planned/);assert.match(html,/Baseline/);assert.match(html,/In progress/);assert.doesNotMatch(html,/[\u4e00-\u9fff]/);
  assert.match(html,/2026-10-06 → /);assert.doesNotMatch(html,/2026-10-06 → 2026-10-15/);
});
