import { validDate } from '../data-model/engineering/rules.mjs';
import { exportText } from './gantt-export-locale.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const chunks = (rows, size) => Array.from({length:Math.ceil(rows.length / size)}, (_,i) => rows.slice(i*size,(i+1)*size));
const settings = paper => {
  if (!['A3','A4'].includes(paper)) throw Error('打印纸张请选择 A3 或 A4');
  return paper === 'A3' ? {width:400, columns:40, rows:18} : {width:277, columns:16, rows:11};
};

export function getGanttPrintPageCount(model, paper = 'A3') {
  const cfg = settings(paper);
  return Math.ceil(model.rows.length/cfg.rows) * Math.ceil(model.buckets.length/cfg.columns);
}

function interval(start, finish, fallback) {
  if (start && !validDate(start) || finish && !validDate(finish)) throw Error('甘特图包含无效日期，请先核对排期');
  if (!start && !finish) return null;
  return {start:start || finish, finish:finish || fallback || start};
}
const intersects = (span, bucket) => span && span.start <= bucket.end && span.finish >= bucket.start;
const dateText = (start, finish, text) => start || finish ? `${start || text.noStart} → ${finish || text.unfinished}` : '—';
const progressText = row => row.progressLabel || (Number.isFinite(row.progress) ? `${Math.round(row.progress*100)}%` : '—');

export function buildGanttPrintHtml(model, {paper='A3'} = {}) {
  const cfg = settings(paper);
  const text=exportText(model.language),en=model.language==='en';
  if (!model.rows.length || !model.buckets.length) throw Error('请先选择需要导出的条目与有效日期范围');
  if (getGanttPrintPageCount(model,paper) > 120) throw Error('当前打印范围超过120页，请减少条目、缩短时间范围或改用按周/月展示');
  const rowPages = chunks(model.rows,cfg.rows), timePages = chunks(model.buckets,cfg.columns), columns=model.columns || {};
  const headers = [{key:'wbs',label:'WBS',width:13},{key:'name',label:text.taskName,width:57},
    ...(columns.includeOwner?[{key:'owner',label:text.owner,width:19}]:[]),
    {key:'planned',label:text.plannedDates,width:34},
    ...(model.includeActual?[{key:'actual',label:text.actualDates,width:34}]:[]),
    ...(columns.includeStatus?[{key:'status',label:text.status,width:19}]:[]),
    ...(columns.includeProgress?[{key:'progress',label:text.progress,width:27}]:[])];
  const leftWidth = headers.reduce((sum,h)=>sum+h.width,0), pages=[];
  const cellValue = (row,key) => {
    if(key==='name') return `<span style="padding-left:${Math.min(5,row.depth || 0)*2}mm">${escape(row.name)}</span>${row.contextOnly?`<small class="context-note">${escape(text.hierarchy)}</small>`:''}`;
    if(key==='wbs') return escape(row.wbs);
    if(row.contextOnly) return '—';
    if(key==='planned') return escape(dateText(row.plannedStart,row.plannedFinish,text));
    if(key==='actual') return escape(dateText(row.actualStart,row.actualFinish,text));
    if(key==='progress') return escape(progressText(row));
    return escape(row[key] || '—');
  };
  for(const rows of rowPages) for(const buckets of timePages) {
    const periodGroups=[];
    for(const bucket of buckets){
      const period=model.granularity==='month'?bucket.start.slice(0,4):bucket.start.slice(0,7);
      const last=periodGroups.at(-1);if(last?.period===period)last.count++;else periodGroups.push({period,count:1});
    }
    const body=rows.map(row=>{
      const plan=row.contextOnly?null:interval(row.plannedStart,row.plannedFinish);
      const actual=!model.includeActual||row.contextOnly?null:interval(row.actualStart,row.actualFinish,row.actualStart?model.asOf:null);
      const baseline=!model.includeBaseline||row.contextOnly?null:interval(row.baselineStart,row.baselineFinish);
      const timeCells=buckets.map(bucket=>{
        const bars=[['plan',plan],...(model.includeActual?[['actual',actual]]:[]),...(model.includeBaseline?[['baseline',baseline]]:[])];
        return `<td class="time-cell">${bars.map(([kind,span])=>`<i class="bar ${kind}${intersects(span,bucket)?' drawn':''}" aria-hidden="true"></i>`).join('')}</td>`;
      }).join('');
      return `<tr class="${row.contextOnly?'context':row.group?'summary':''}">${headers.map(h=>`<td class="${h.key}">${cellValue(row,h.key)}</td>`).join('')}${timeCells}</tr>`;
    }).join('');
    const bucketWidth=(cfg.width-leftWidth)/buckets.length;
    const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const timeHead=buckets.map(b=>`<th class="time-head${model.asOf>=b.start&&model.asOf<=b.end?' asof':''}">${model.granularity==='week'?`${escape(b.start.slice(5,7))}<br>${escape(b.start.slice(8))}`:escape(model.granularity==='day'?b.start.slice(8):en?months[Number(b.start.slice(5,7))-1]:b.start.slice(5,7)+'月')}</th>`).join('');
    const scaleNote=en?`Each cell = one ${model.granularity}${model.granularity==='week'?' (start date)':''}; date columns show the complete schedule`:`每格${model.granularity==='day'?'一天':model.granularity==='week'?'一周（标起始日）':'一月'} · 日期列为完整排期`;
    pages.push(`<section class="sheet-page"><header><div><h1>${escape(model.title || text.ganttTitle)}</h1><p>${escape(model.projectName)} · ${escape(text.planVersion)} ${escape(model.planVersion)} · ${escape(text.asOf)} ${escape(model.asOf)}</p></div><div class="page-meta">${escape(text.selected)} ${escape(model.selectedCount)} · ${escape(text.context)} ${escape(model.contextCount)}<br>${en?'This page':'本页时间'}：${escape(buckets[0].start)} — ${escape(buckets.at(-1).end)}</div></header>
      <div class="legend"><span><i class="plan"></i>${escape(text.planned)}</span>${model.includeActual?`<span><i class="actual"></i>${escape(text.actual)}</span>`:''}${model.includeBaseline?`<span><i class="baseline"></i>${escape(text.baseline)}</span>`:''}<span>${escape(scaleNote)}</span></div>
      <table><colgroup>${headers.map(h=>`<col style="width:${h.width}mm">`).join('')}${buckets.map(()=>`<col style="width:${bucketWidth.toFixed(3)}mm">`).join('')}</colgroup><thead><tr>${headers.map(h=>`<th rowspan="2">${escape(h.label)}</th>`).join('')}${periodGroups.map(g=>`<th colspan="${g.count}">${escape(g.period)}</th>`).join('')}</tr><tr>${timeHead}</tr></thead><tbody>${body}</tbody></table>
      <div class="notes">${(model.notes || []).map(note=>`<p>${escape(note)}</p>`).join('')}</div><footer><span>${escape(text.exportedAt)}：${escape(String(model.generatedAt || '').slice(0,19).replace('T',' '))} UTC · ${escape(text.snapshot)}</span><span>${en?'Page':'版面'} ${pages.length+1} / ${getGanttPrintPageCount(model,paper)}</span></footer></section>`);
  }
  return `<!doctype html><html lang="${en?'en':'zh-CN'}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(model.title || text.ganttTitle)}</title><style>
    @page{size:${paper} landscape;margin:10mm}*{box-sizing:border-box}body{margin:0;background:#edf0f5;color:#19334f;font:9pt 'Microsoft YaHei',Arial,sans-serif}button{font:inherit;cursor:pointer;padding:9px 16px;border:1px solid #d4dce8;background:white;border-radius:7px;color:#19334f}.print-tools{position:sticky;top:0;z-index:2;display:flex;gap:12px;align-items:center;padding:14px 20px;background:#fff;border-bottom:1px solid #dce2eb}.print-tools small{color:#64748b}.sheet-page{width:${cfg.width}mm;background:white;margin:16px auto;padding:0;break-after:page;page-break-after:always}.sheet-page:last-child{break-after:auto;page-break-after:auto}header{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;padding:5mm 0 2mm}h1{font-size:18pt;margin:0 0 2mm;font-weight:650}header p,.page-meta{font-size:8pt;color:#62748a;margin:0;line-height:1.6}.page-meta{text-align:right}.legend{display:flex;flex-wrap:wrap;gap:5mm;margin:2mm 0 3mm;font-size:8pt;color:#62748a}.legend span{display:flex;gap:2mm;align-items:center}.legend i{width:7mm;height:1.5mm;display:inline-block}.legend .plan{background:#b59cf5}.legend .actual{background:#37b7a7}.legend .baseline{background:#a5afbe}table{border-collapse:collapse;table-layout:fixed;width:${cfg.width}mm}thead{display:table-header-group}th{background:#f1f4f9;font-size:7.5pt;font-weight:600;text-align:left;height:5mm}td,th{border:0.2mm solid #e1e7f0;padding:1.4mm 1.2mm;vertical-align:middle;overflow-wrap:anywhere}td{font-size:8pt;min-height:8mm}td.name{font-weight:500}td.wbs{font-size:7pt;color:#65758b}.summary{font-weight:600;background:#f7f9fc}.context{background:#f5f6f9;color:#7c899b}.context-note{display:block;margin-top:1mm;font-size:6.5pt}.time-head{text-align:center;font-size:7pt;white-space:nowrap;padding:1mm 0}.asof{box-shadow:inset 0 -0.6mm #f47c73}.time-cell{padding:1mm 0;vertical-align:middle}.bar{display:block;background:transparent;height:1.6mm;margin:0.65mm 0;min-width:0}.bar.plan.drawn{background:#b59cf5}.bar.actual.drawn{background:#37b7a7}.bar.baseline.drawn{background:#a5afbe}.planned,.actual{font-size:7pt}.notes{font-size:7pt;color:#62748a;line-height:1.45;padding:3mm 0 1mm}.notes p{margin:0 0 1mm}footer{display:flex;justify-content:space-between;gap:5mm;color:#8290a2;font-size:7pt;padding:2mm 0 4mm}tr{break-inside:avoid;page-break-inside:avoid}@media print{body{background:white}.print-tools{display:none}.sheet-page{margin:0}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}@media screen and (max-width:700px){.print-tools{position:static;flex-wrap:wrap}.sheet-page{margin:12px}}
    </style></head><body><div class="print-tools"><button type="button" data-print>${escape(text.print)}</button><button type="button" data-close>${escape(text.close)}</button><small>${paper} ${en?'landscape · Choose Save as PDF in the print dialog. Enable background graphics if colors are missing. Long task names may add pages.':'横向 · 在打印窗口选择“另存为 PDF”；若颜色未显示，请开启“背景图形”。长任务名可能增加实际页数。'}</small></div>${pages.join('')}</body></html>`;
}

export function openGanttPrint(model, options = {}) {
  const html=buildGanttPrintHtml(model,options);
  const popup=window.open('','_blank');
  if(!popup)throw Error('打印预览被浏览器拦截，请允许此站点弹出窗口后重试；当前选择仍保留');
  popup.opener=null;
  popup.document.open();popup.document.write(html);popup.document.close();
  popup.document.querySelector('[data-print]')?.addEventListener('click',()=>popup.print());
  popup.document.querySelector('[data-close]')?.addEventListener('click',()=>popup.close());
  popup.focus();
  popup.setTimeout(()=>{if(!popup.closed)popup.print();},250);
  return popup;
}
