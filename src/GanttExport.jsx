import React, { useMemo, useState } from 'react';
import { Download, FileText, Search } from 'lucide-react';
import { useApp } from './store.jsx';
import { nodeTypeLabel } from './node-type.mjs';
import { Btn, Field, Modal, Notice } from './ui.jsx';
import { activeExportTasks, selectExportBranch, buildGanttExport } from './gantt-export.mjs';
import { buildGanttXlsx } from './gantt-xlsx.mjs';
import { openGanttPrint } from './gantt-print.mjs';
import { exportText, exportMessage } from './gantt-export-locale.mjs';
import { filterGanttExportTasks } from './plan-ui-state.mjs';
import './gantt-export.css';

const PAGE_SIZE = 30;
const PREVIEW_SIZE = 12;
const DAY = 86400000;
const dayNumber = value => Date.parse(`${value}T00:00:00Z`) / DAY;
const shortDate = value => value ? value.slice(5).replace('-', '/') : '—';
const showDate = value => value || '—';
const safeFilename = value => String(value || '项目甘特图').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(0, 80) || '项目甘特图';

function taskIndex(tasks) {
  const byId = new Map(tasks.map(task => [task.task_id, task]));
  const children = new Map();
  for (const task of tasks) {
    if (!children.has(task.parent_id)) children.set(task.parent_id, []);
    children.get(task.parent_id).push(task.task_id);
  }
  const depth = new Map();
  for (const task of tasks) {
    let value = 0, parent = task.parent_id;
    const seen = new Set([task.task_id]);
    while (parent && byId.has(parent) && !seen.has(parent)) {
      seen.add(parent); value++; parent = byId.get(parent).parent_id;
    }
    depth.set(task.task_id, value);
  }
  const branches = new Map();
  for (const id of children.keys()) {
    if (!id) continue;
    const ids = [], pending = [id], visited = new Set();
    while (pending.length) {
      const current = pending.pop();
      if (visited.has(current)) continue;
      visited.add(current); ids.push(current);
      pending.push(...(children.get(current) || []));
    }
    branches.set(id, ids);
  }
  return { byId, children, depth, branches };
}

// Each calendar bucket gets equal width; dates within it retain their position.
function positionInTimeline(value, buckets) {
  const date = dayNumber(value);
  for (let index = 0; index < buckets.length; index++) {
    const begin = dayNumber(buckets[index].start), end = dayNumber(buckets[index].end) + 1;
    if (date < end) return index + Math.max(0, (date - begin) / (end - begin));
  }
  return buckets.length;
}

function PreviewBar({ start, end, kind, model, ongoing = false }) {
  if (!start && !end) return null;
  const finish = end || (ongoing ? model.asOf : start);
  const begin = start || finish;
  if (!begin || !finish || finish < model.range.start || begin > model.range.end) return null;
  const count = model.buckets.length;
  const t = exportText(model.language);
  if (!start) {
    const bucket = model.buckets.findIndex(item => finish >= item.start && finish <= item.end);
    if (bucket < 0) return null;
    const left = (positionInTimeline(finish, model.buckets) + 0.18) / count * 100;
    return <span className={`gantt-export-mark ${kind} point`} style={{ left: `${Math.min(99.5, left)}%` }} title={`${kind === 'actual' ? t.actualFinish : kind === 'baseline' ? t.baseline : t.plannedFinish}: ${finish}`} />;
  }
  const clippedStart = begin < model.range.start ? model.range.start : begin;
  const clippedEnd = finish > model.range.end ? model.range.end : finish;
  const left = positionInTimeline(clippedStart, model.buckets);
  // Include the complete finishing day without moving into a different bucket.
  const lastBucket = model.buckets.find(item => clippedEnd >= item.start && clippedEnd <= item.end);
  const right = positionInTimeline(clippedEnd, model.buckets) + (lastBucket ? 1 / (dayNumber(lastBucket.end) - dayNumber(lastBucket.start) + 1) : 0);
  return <span className={`gantt-export-mark ${kind}`} style={{ left: `${left / count * 100}%`, width: `${Math.min(count - left, Math.max(right - left, 0.16)) / count * 100}%` }} title={`${kind === 'actual' ? t.actual : kind === 'baseline' ? t.baseline : t.planned}: ${begin} → ${finish}${ongoing && !end ? ` (${t.asOf}: ${model.asOf})` : ''}`} />;
}

function ExportPreview({ model }) {
  const rows = model.rows.slice(0, PREVIEW_SIZE);
  const t = exportText(model.language), english = model.language === 'en';
  const timelineWidth = Math.max(240, model.buckets.length * (model.granularity === 'day' ? 38 : 72));
  return <div className="gantt-export-preview" lang={english ? 'en' : 'zh-CN'}>
    <div className="gantt-export-preview-heading">
      <div><strong>{model.title}</strong><p>{model.projectName} · {t.asOf}: {model.asOf} · {t.planVersion}: {model.planVersion}</p></div>
      <div className="gantt-export-key" aria-label={english ? 'Gantt legend' : '甘特图图例'}><span><i className="planned" />{t.planned}</span>{model.includeActual && <span><i className="actual" />{t.actual}</span>}{model.includeBaseline && <span><i className="baseline" />{t.baseline}</span>}</div>
    </div>
    <p className="gantt-export-preview-meta">{t.range}: {model.range.start} — {model.range.end} ({t[model.granularity]}) · {t.selected}: {model.selectedCount}{model.contextCount ? ` · ${t.context}: ${model.contextCount}` : ''}</p>
    <div className="gantt-export-preview-scroll" tabIndex={0} aria-label={english ? 'Customer Gantt preview, scroll horizontally' : '客户版甘特图预览，可横向滚动'}>
      <table style={{ minWidth: `${timelineWidth + 490 + (model.includeActual ? 200 : 0) + (model.columns.includeOwner ? 100 : 0) + (model.columns.includeStatus ? 95 : 0) + (model.columns.includeProgress ? 125 : 0)}px` }}>
        <thead><tr>
          <th className="gantt-export-name-col">{t.taskName}</th>
          {model.columns.includeOwner && <th>{t.owner}</th>}
          <th>{t.plannedStart}</th><th>{t.plannedFinish}</th>
          {model.includeActual && <><th>{t.actualStart}</th><th>{t.actualFinish}</th></>}
          {model.columns.includeStatus && <th>{t.status}</th>}
          {model.columns.includeProgress && <th>{t.progress}</th>}
          <th className="gantt-export-timeline-col" style={{ width: timelineWidth, minWidth: timelineWidth }}><div className="gantt-export-bucket-head">{model.buckets.map(item => <span key={item.start}>{item.label}</span>)}</div></th>
        </tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} className={`${row.group ? 'summary' : ''} ${row.contextOnly ? 'context' : ''}`}>
          <td><div className="gantt-export-preview-name" style={{ paddingLeft: Math.min(row.depth, 5) * 12 }}><span className="gantt-export-wbs">{row.wbs}</span><span>{row.name}</span>{row.contextOnly && <small>{t.hierarchy}</small>}</div></td>
          {model.columns.includeOwner && <td>{row.contextOnly ? '—' : row.owner || '—'}</td>}
          <td>{showDate(row.plannedStart)}</td><td>{showDate(row.plannedFinish)}</td>
          {model.includeActual && <><td>{showDate(row.actualStart)}</td><td>{showDate(row.actualFinish)}</td></>}
          {model.columns.includeStatus && <td>{row.contextOnly ? '—' : row.status || '—'}</td>}
          {model.columns.includeProgress && <td className="gantt-export-progress-cell">{row.contextOnly ? '—' : row.progressLabel || (Number.isFinite(row.progress) ? `${Math.round(row.progress * 100)}%` : '—')}</td>}
          <td className="gantt-export-timeline-col" style={{ width: timelineWidth, minWidth: timelineWidth }}><div className={`gantt-export-preview-lane ${model.includeActual ? 'with-actual' : ''} ${model.includeBaseline ? 'with-baseline' : ''}`} style={{ '--gantt-export-buckets': model.buckets.length }}>
            {!row.contextOnly && <>
              <PreviewBar start={row.plannedStart} end={row.plannedFinish} kind="planned" model={model} />
              {model.includeActual && <PreviewBar start={row.actualStart} end={row.actualFinish} kind="actual" model={model} ongoing />}
              {model.includeBaseline && <PreviewBar start={row.baselineStart} end={row.baselineFinish} kind="baseline" model={model} />}
            </>}
          </div></td>
        </tr>)}</tbody>
      </table>
    </div>
    {model.rows.length > PREVIEW_SIZE && <p className="gantt-export-truncation">{exportMessage(model.language, 'previewTruncated', { shown: PREVIEW_SIZE, total: model.rows.length })}</p>}
    <div className="gantt-export-notes">{model.notes.map((note, index) => <p key={index}>{note}</p>)}</div>
  </div>;
}

export function GanttExport({ onClose, currentIds = [] }) {
  const { data } = useApp();
  const [selectedIds, setSelectedIds] = useState([]);
  const [query, setQuery] = useState(''), [view, setView] = useState('all'), [page, setPage] = useState(0);
  const [editNames, setEditNames] = useState(false), [editingNameId, setEditingNameId] = useState(null);
  const [options, setOptions] = useState({ includeAncestors: true, includeActual: true, includeBaseline: false,
    includeOwner: false, includeStatus: true, includeProgress: true, granularity: 'auto', start: '', end: '', title: '', language: 'zh', nameOverrides: {} });
  const [paper, setPaper] = useState('A3'), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const source = useMemo(() => { try { return { tasks: activeExportTasks(data), error: '' }; } catch (err) { return { tasks: [], error: err.message }; } }, [data]);
  const index = useMemo(() => taskIndex(source.tasks), [source.tasks]);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const current = useMemo(() => [...new Set(currentIds)].filter(id => index.byId.has(id)), [currentIds, index]);
  const filtered = useMemo(() => filterGanttExportTasks(source.tasks, {
    view, selected, query, nameOverrides: options.nameOverrides,
    editingNameId: editNames ? editingNameId : null,
  }), [source.tasks, view, selected, query, options.nameOverrides, editNames, editingNameId]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)), visiblePage = Math.min(page, totalPages - 1);
  const pageRows = filtered.slice(visiblePage * PAGE_SIZE, (visiblePage + 1) * PAGE_SIZE);
  const preview = useMemo(() => {
    if (!selectedIds.length || source.error) return { model: null, error: '' };
    try { return { model: buildGanttExport(data, { ...options, selectedIds }), error: '' }; }
    catch (err) { return { model: null, error: err.message }; }
  }, [data, selectedIds, options, source.error]);
  const model = preview.model;
  const changeOption = (key, value) => { setOptions(old => ({ ...old, [key]: value })); setError(''); setMessage(''); };
  const changeName = (id, value) => { setOptions(old => ({ ...old, nameOverrides: { ...old.nameOverrides, [id]: value } })); setError(''); setMessage(''); };
  const renamedCount = Object.values(options.nameOverrides).filter(value => String(value).trim()).length;
  const choose = ids => { setSelectedIds(ids); setError(''); setMessage(''); };
  const toggle = (id, checked) => setSelectedIds(old => checked ? [...new Set([...old, id])] : old.filter(value => value !== id));

  async function downloadExcel() {
    if (!model || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const snapshot = buildGanttExport(data, { ...options, selectedIds });
      const bytes = await buildGanttXlsx(snapshot);
      const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = `${safeFilename(snapshot.title || snapshot.projectName)}_${snapshot.range.start}_${snapshot.range.end}.xlsx`;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setMessage(`已发起 Excel 下载：${snapshot.selectedCount} 项内容${snapshot.contextCount ? `，另含 ${snapshot.contextCount} 项上级层级` : ''}。当前选择保留。`);
    } catch (err) { setError(err.message || 'Excel 生成失败，请保留选择后重试。'); }
    finally { setBusy(false); }
  }
  function printPdf() {
    if (!model || busy) return;
    setError(''); setMessage('');
    try {
      const snapshot = buildGanttExport(data, { ...options, selectedIds });
      // Keep window creation in the original click gesture, before any await.
      const result = openGanttPrint(snapshot, { paper });
      if (result === false || result === null) throw Error('打印窗口未能打开，请允许此页面弹出窗口后重试。');
      setMessage('打印版已在新窗口打开；在打印窗口选择“另存为 PDF”即可保存。当前选择保留。');
    } catch (err) { setError(err.message || '打印版未能打开，请保留选择后重试。'); }
  }

  return <Modal title="导出客户版甘特图" subtitle="选择需要展示的节点与进度，预览后下载或打印。" wide onClose={onClose}>
    <div className="form-body gantt-export-body">
      <div className="gantt-export-top">
        <section className="gantt-export-selection" aria-labelledby="gantt-export-selection-title">
          <div className="gantt-export-section-title"><span>01</span><h3 id="gantt-export-selection-title">选择展示条目</h3><b aria-live="polite">已勾选 {selectedIds.length} 项</b></div>
          <p className="gantt-export-description">复选框只选本项；使用“选整枝”一起选择该节点和全部有效下级。当前筛选沿用主节点与负责人条件，不受列表折叠或甘特视窗限制。</p>
          <div className="gantt-export-quick">
            <Btn type="button" small disabled={busy || !source.tasks.length} onClick={() => choose(source.tasks.map(task => task.task_id))}>全选项目条目</Btn>
            <Btn type="button" small disabled={busy || !source.tasks.length} onClick={() => choose(source.tasks.filter(task => !task.parent_id).map(task => task.task_id))}>仅大节点</Btn>
            <Btn type="button" small disabled={busy || !current.length} onClick={() => choose([...new Set([...selectedIds, ...current])])}>选当前筛选（{current.length}）</Btn>
            <Btn type="button" small disabled={busy || !selectedIds.length} onClick={() => choose([])}>清空</Btn>
          </div>
          <div className="gantt-export-search">
            <label><Search size={15} aria-hidden="true" /><input aria-label="搜索导出条目" placeholder="搜索 WBS、节点名称或负责人" value={query} disabled={busy} onChange={e => { setQuery(e.target.value); setPage(0); }} /></label>
            <select aria-label="导出条目查看范围" value={view} disabled={busy} onChange={e => { setView(e.target.value); setPage(0); }}><option value="all">全部有效条目</option><option value="selected">核对已勾选</option></select>
          </div>
          <div className="gantt-export-name-controls">
            <label><input type="checkbox" checked={editNames} disabled={busy} onChange={e => setEditNames(e.target.checked)} /><span>编辑导出展示名称（不改原任务）</span></label>
            {renamedCount > 0 && <><small>已设置 {renamedCount} 项展示名</small><button type="button" disabled={busy} onClick={() => changeOption('nameOverrides', {})}>清空展示名</button></>}
          </div>
          {editNames && <p className="gantt-export-name-hint">可填写英文或客户展示名，空白保留原名。补充上级名称也可在“全部有效条目”中填写；未选条目不会因改名而被导出。</p>}
          <div className="gantt-export-task-list" aria-label="可导出项目条目">
            {pageRows.map(task => {
              const branch = index.branches.get(task.task_id), whole = branch?.every(id => selected.has(id));
              return <div className={`gantt-export-task ${selected.has(task.task_id) ? 'selected' : ''} ${editNames ? 'editing-names' : ''}`} key={task.task_id}
                onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setEditingNameId(old => old === task.task_id ? null : old); }}>
                <label style={{ paddingLeft: 10 + Math.min(index.depth.get(task.task_id), 5) * 12 }}>
                  <input type="checkbox" aria-label={`导出本项 ${task.wbs} ${task.name}`} disabled={busy} checked={selected.has(task.task_id)} onChange={e => { toggle(task.task_id, e.target.checked); setError(''); setMessage(''); }} />
                  <span><b><small>{task.wbs}</small>{task.name}</b><em>{nodeTypeLabel(task.node_type)} · {shortDate(task.planned_start)} — {shortDate(task.planned_finish)}</em></span>
                </label>
                {branch && <button type="button" disabled={busy} className="gantt-export-branch" aria-label={`${whole ? '取消整枝' : '选整枝'} ${task.wbs} ${task.name}`} onClick={() => {
                  try { choose(selectExportBranch(data, selectedIds, task.task_id, !whole)); }
                  catch (err) { setError(err.message); }
                }}>{whole ? '取消整枝' : '选整枝'}<small>{branch.length} 项</small></button>}
                {editNames && <div className="gantt-export-name-editor"><label><span>导出展示名</span><input aria-label={`${task.wbs} ${task.name} 的导出展示名`} value={options.nameOverrides[task.task_id] || ''} disabled={busy} placeholder="留空使用原名称 / Optional display name" onFocus={() => setEditingNameId(task.task_id)} onChange={e => changeName(task.task_id, e.target.value)} /></label></div>}
              </div>;
            })}
            {!pageRows.length && <p className="gantt-export-empty">{view === 'selected' ? '没有匹配的已勾选条目。' : '没有匹配条目，调整搜索条件后重试。'}</p>}
          </div>
          <div className="gantt-export-pagination"><small>{filtered.length ? `${visiblePage * PAGE_SIZE + 1}–${Math.min((visiblePage + 1) * PAGE_SIZE, filtered.length)} / ${filtered.length} 项` : '0 项'} · 搜索和翻页保留选择</small><div><Btn small type="button" disabled={busy || visiblePage === 0} onClick={() => setPage(visiblePage - 1)}>上一页</Btn><Btn small type="button" disabled={busy || visiblePage + 1 >= totalPages} onClick={() => setPage(visiblePage + 1)}>下一页</Btn></div></div>
        </section>
        <section className="gantt-export-options" aria-labelledby="gantt-export-options-title">
          <div className="gantt-export-section-title"><span>02</span><h3 id="gantt-export-options-title">展示与时间范围</h3></div>
          <div className="gantt-export-fields">
            <Field label="导出标题" wide><input aria-label="导出标题" value={options.title} disabled={busy} placeholder={`${data.project.name} · ${options.language === 'en' ? 'Project Gantt chart' : '项目甘特图'}`} onChange={e => changeOption('title', e.target.value)} /></Field>
            <Field label="导出语言"><select aria-label="导出语言" value={options.language} disabled={busy} onChange={e => changeOption('language', e.target.value)}><option value="zh">中文</option><option value="en">English</option></select></Field>
            <Field label="时间尺度"><select aria-label="时间尺度" value={options.granularity} disabled={busy} onChange={e => changeOption('granularity', e.target.value)}><option value="auto">自动适配</option><option value="day">按日</option><option value="week">按周</option><option value="month">按月</option></select></Field>
            <Field label="时间范围开始" hint="留空按所选内容确定"><input aria-label="时间范围开始" type="date" value={options.start} disabled={busy} onChange={e => changeOption('start', e.target.value)} /></Field>
            <Field label="时间范围结束" hint="范围外条目仍会保留"><input aria-label="时间范围结束" type="date" value={options.end} disabled={busy} onChange={e => changeOption('end', e.target.value)} /></Field>
            <Field label="PDF 纸张" wide><select aria-label="PDF 纸张" value={paper} disabled={busy} onChange={e => setPaper(e.target.value)}><option value="A3">A3 横向（推荐）</option><option value="A4">A4 横向</option></select></Field>
          </div>
          <div className="gantt-export-checkboxes">
            {[
              ['includeAncestors', '保留上级层级（仅补名称）'], ['includeOwner', '显示负责人'],
              ['includeStatus', '显示状态'], ['includeProgress', '显示进度'],
              ['includeActual', '显示实际执行'], ['includeBaseline', '显示原基线'],
            ].map(([key, label]) => <label key={key}><input type="checkbox" checked={options[key]} disabled={busy} onChange={e => changeOption(key, e.target.checked)} /><span>{label}</span></label>)}
          </div>
          <p className="gantt-export-options-note">Excel 保留可编辑日期与甘特时间轴；PDF 通过打印窗口保存。语言选项改变导出表头、状态及说明，业务名称保留原文或使用本次展示名。</p>
        </section>
      </div>
      <section className="gantt-export-review" aria-labelledby="gantt-export-review-title">
        <div className="gantt-export-section-title"><span>03</span><h3 id="gantt-export-review-title">导出预览</h3>{model && <b>{model.selectedCount} 项内容{model.contextCount ? ` + ${model.contextCount} 项层级` : ''}</b>}</div>
        {source.error || preview.error ? <Notice tone="red">{source.error || preview.error}</Notice> : model ? <ExportPreview model={model} /> : <div className="gantt-export-empty-preview"><FileText size={28} aria-hidden="true" /><strong>先选择需要给客户展示的条目</strong><p>预览会同时用于 Excel 和打印版，项目原有计划与进度保持原样。</p></div>}
      </section>
      {error && <div role="alert"><Notice tone="red">{error}</Notice></div>}
      {message && <div className="gantt-export-message" role="status">{message}</div>}
    </div>
    <footer className="gantt-export-footer"><span>导出为当前数据快照；Excel 中修改日期不回写 App。</span><Btn type="button" onClick={onClose}>关闭</Btn><Btn type="button" disabled={!model || busy} onClick={printPdf}><FileText size={15} />打印 / 保存 PDF</Btn><Btn primary type="button" disabled={!model || busy} onClick={downloadExcel}><Download size={15} />{busy ? '正在生成…' : '下载 Excel'}</Btn></footer>
  </Modal>;
}
