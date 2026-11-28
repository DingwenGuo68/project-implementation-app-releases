import React, { useMemo, useState } from 'react';
import { useApp } from './store.jsx';
import { Btn, Field } from './ui.jsx';
import { taskDevices } from './linked-work.mjs';
import {
  buildDeviceIndex, searchDevices, devicePage, deviceIdentity, deviceIdentityDetails,
  matchDeviceIdentifiers, updateDeviceSelection,
} from './device-search.mjs';

const EMPTY = [];
export function DevicePagination({ page, onChange, label = '设备列表分页' }) {
  return <div className="device-pagination" role="group" aria-label={label}>
    <span>{page.total ? `${page.from}–${page.to} / ${page.total} 条` : '0 条'}</span>
    <Btn type="button" small disabled={!page.page} onClick={() => onChange(page.page - 1)}>上一页</Btn>
    <span>第 {page.page + 1} / {page.pages} 页</span>
    <Btn type="button" small disabled={page.page + 1 === page.pages} onClick={() => onChange(page.page + 1)}>下一页</Btn>
  </div>;
}
export function DevicePicker({ devices, selected = EMPTY, onChange, disabledIds = EMPTY,
  label = '关联设备（可选）', origin = false, contextTaskIds = EMPTY, showSelectAll = false }) {
  const { data } = useApp();
  const [filters, setFilters] = useState({ query: '', kind: '', model: '', batch: '', scope: '', task: '' });
  const [view, setView] = useState('candidates'), [reviewQuery, setReviewQuery] = useState('');
  const [paging, setPaging] = useState({ key: '', page: 0 }), [bulkOpen, setBulkOpen] = useState(false);
  const [paste, setPaste] = useState(''), [preview, setPreview] = useState(null), [pending, setPending] = useState(null);
  const [message, setMessage] = useState('');
  const index = useMemo(() => buildDeviceIndex(data.devices, data.scopes, data.links), [data.devices, data.scopes, data.links]);
  const allowed = useMemo(() => new Set(devices.map(d => d.device_id)), [devices]);
  const taskAllowed = useMemo(() => filters.task ? new Set(taskDevices(data, filters.task).map(d => d.device_id).filter(id => allowed.has(id))) : allowed,
    [data, allowed, filters.task]);
  const selectedSet = new Set([...selected, ...disabledIds]), locked = new Set(disabledIds);
  const matches = useMemo(() => searchDevices(index, { ...filters, allowedIds: taskAllowed }), [index, filters, taskAllowed]);
  const selectedRows = [...selectedSet].map(id => index.byId.get(id) || { id, device: { device_id: id }, text: String(id).toLowerCase() });
  const rows = view === 'selected' ? selectedRows.filter(e => e.text.includes(reviewQuery.trim().toLowerCase())) : matches;
  const pageKey = JSON.stringify([view, view === 'selected' ? reviewQuery : filters]);
  const page = devicePage(rows, paging.key === pageKey ? paging.page : 0);
  const taskIds = new Set(contextTaskIds), tasks = data.tasks.filter(t => taskIds.has(t.task_id));
  const batches = [...new Set(devices.map(d => d.implementation_batch).filter(Boolean))];
  const groups = [...index.scopes.values()].filter(s => devices.some(d => index.byId.get(d.device_id)?.scopeIds.has(s.scope_id)));
  const scopeSummary = [origin ? '当前动作的实际设备' : '项目设备', filters.query && `搜索“${filters.query}”`,
    filters.kind, filters.model, filters.batch, index.scopes.get(filters.scope)?.name,
    data.tasks.find(t => t.task_id === filters.task)?.name].filter(Boolean).join(' · ');
  function setFilter(key, value) {
    setFilters(f => ({ ...f, [key]: value, ...(key === 'kind' ? { model: '' } : {}) }));
    setPending(null);
  }
  function changeSelection(ids, mode = 'add') {
    onChange(updateDeviceSelection([...selectedSet], ids, mode, disabledIds));
  }
  function finishAdd(ids) {
    const fresh = ids.filter(id => !selectedSet.has(id));
    changeSelection(ids); setPending(null); setPreview(null); setMessage(`已加入 ${fresh.length} 台，请核对已选名单后保存。`);
  }
  function reviewMatches() {
    setView('candidates'); setBulkOpen(true); setPending({ ids: matches.map(e => e.id), summary: scopeSummary }); setMessage('');
  }
  return <section className="object-picker device-association-picker" aria-label={label}>
    <div className="device-picker-heading"><h3>{label} <small>已选 {selectedSet.size} 台</small></h3>
      <div className="actions"><Btn type="button" small aria-pressed={view === 'selected'} onClick={() => { setView(view === 'selected' ? 'candidates' : 'selected'); setBulkOpen(false); setPending(null); }}>
        {view === 'selected' ? '返回查找设备' : `核对已选（${selectedSet.size}）`}</Btn>
        <Btn type="button" small aria-expanded={bulkOpen} onClick={() => { setView('candidates'); setBulkOpen(!bulkOpen); }}>批量添加</Btn>
        {showSelectAll && view === 'candidates' && <Btn type="button" small disabled={!matches.some(e => !selectedSet.has(e.id))} onClick={reviewMatches}>全选匹配设备（{matches.length} 台）</Btn>}</div>
    </div>
    {view === 'candidates' ? <>
      <Field label="查找设备"><input value={filters.query} placeholder="车号、设备编号、SN，也可搜索型号或批次"
        onChange={e => setFilter('query', e.target.value)}/></Field>
      <details className="device-more-filters"><summary>按类型、型号、批次或范围筛选{Object.values(filters).filter(Boolean).length ? '（已设置条件）' : ''}</summary>
        <div className="device-picker-filters">
          <Field label="设备类型"><select value={filters.kind} onChange={e => setFilter('kind', e.target.value)}><option value="">全部类型</option>{[...new Set(devices.map(d => d.kind).filter(Boolean))].map(v => <option key={v}>{v}</option>)}</select></Field>
          <Field label="车型 / 型号"><select value={filters.model} onChange={e => setFilter('model', e.target.value)}><option value="">全部型号</option>{[...new Set(devices.filter(d => !filters.kind || d.kind === filters.kind).map(d => d.nameplate).filter(Boolean))].map(v => <option key={v}>{v}</option>)}</select></Field>
          <Field label="实施批次"><select value={filters.batch} onChange={e => setFilter('batch', e.target.value)}><option value="">全部批次</option>{batches.map(v => <option key={v}>{v}</option>)}</select></Field>
          <Field label="设备分组"><select value={filters.scope} onChange={e => setFilter('scope', e.target.value)}><option value="">全部分组</option>{groups.map(s => <option key={s.scope_id} value={s.scope_id}>{s.name}</option>)}</select></Field>
          {!origin && tasks.length > 0 && <Field label="关联任务范围"><select value={filters.task} onChange={e => setFilter('task', e.target.value)}><option value="">项目全部设备</option>{tasks.map(t => <option key={t.task_id} value={t.task_id}>{t.wbs} {t.name}</option>)}</select></Field>}
        </div>
      </details>
      <p className="device-range-summary">{scopeSummary} · 匹配 {matches.length} 台。筛选不会移除已选设备。</p>
    </> : <>
      <Field label="搜索已选名单"><input value={reviewQuery} onChange={e => setReviewQuery(e.target.value)} placeholder="按车号、编号或 SN 核对已选设备"/></Field>
      <p className="device-range-summary">完整已选名单，共 {selectedSet.size} 台{locked.size ? `；其中 ${locked.size} 台为已保存关联，需在原记录中解除或更正` : ''}。</p>
    </>}
    {bulkOpen && <div className="device-bulk-panel">
      <h4>按当前条件批量添加</h4><p>{scopeSummary} · 匹配 {matches.length} 台，尚未选择 {matches.filter(e => !selectedSet.has(e.id)).length} 台。</p>
      <Btn type="button" small disabled={!matches.some(e => !selectedSet.has(e.id))} onClick={reviewMatches}>选中匹配的 {matches.length} 台</Btn>
      {pending && <div className="device-bulk-confirm" role="group" aria-label="确认批量选择范围">
        <strong>将加入 {pending.ids.filter(id => !selectedSet.has(id)).length} 台设备</strong><p>{pending.summary}。已选设备保留；名单固定，后续新增设备不会自动加入。</p>
        <Btn type="button" small onClick={() => setPending(null)}>取消批量选择</Btn>
        <Btn type="button" small primary onClick={() => finishAdd(pending.ids)}>确认加入所列设备</Btn>
      </div>}
      <h4>粘贴指定设备编号</h4><Field label="设备编号名单"><textarea rows={3} value={paste} placeholder="从 Excel 复制一列车号、设备编号或 SN，可带表头"
        onChange={e => { setPaste(e.target.value); setPreview(null); }}/></Field>
      <p>在{origin ? '当前动作' : '项目'}的实际设备中精确匹配；上方搜索与筛选不限制编号名单。</p>
      <Btn type="button" small disabled={!paste.trim()} onClick={() => { setPreview(matchDeviceIdentifiers(index, paste, allowed)); setMessage(''); }}>检查编号</Btn>
      {preview && <div className="device-paste-preview" role="status">
        <strong>匹配 {preview.ids.length} 台 · 未找到 {preview.missing.length} 项 · 歧义 {preview.ambiguous.length} 项 · 范围外 {preview.outside.length} 项 · 重复 {preview.duplicates.length} 项</strong>
        {preview.headerSkipped && <p>已跳过表头。重复编号或同一设备的多个身份仅计一次。</p>}
        {preview.missing.length > 0 && <Field label="未找到的编号"><textarea readOnly rows={2} value={preview.missing.join('\n')}/></Field>}
        {preview.ambiguous.length > 0 && <Field label="身份有歧义，需核对后重新粘贴"><textarea readOnly rows={2} value={preview.ambiguous.map(v => `${v.token} → ${v.ids.map(id => deviceIdentity(index.byId.get(id)?.device)).join('、')}`).join('\n')}/></Field>}
        {preview.outside.length > 0 && <Field label="超出当前动作范围的编号"><textarea readOnly rows={2} value={preview.outside.join('\n')}/></Field>}
        {preview.duplicates.length > 0 && <Field label="已跳过的重复编号"><textarea readOnly rows={2} value={preview.duplicates.join('\n')}/></Field>}
        <p>仅加入明确匹配的设备，未找到、有歧义和范围外的编号不会加入。</p>
        <Btn type="button" small primary disabled={!preview.ids.length} onClick={() => finishAdd(preview.ids)}>加入已匹配的 {preview.ids.length} 台</Btn>
      </div>}
    </div>}
    <div className="device-candidate-list" aria-label={view === 'selected' ? '已选设备名单' : '设备搜索结果'}>
      {page.rows.map(({ id, device }) => <label key={id} className="device-result-row">
        <input type="checkbox" checked={selectedSet.has(id)} disabled={locked.has(id)} aria-label={`选择 ${deviceIdentity(device)}`}
          onChange={e => changeSelection([id], e.target.checked ? 'add' : 'remove')}/>
        <span><b>{deviceIdentity(device)}</b><small>{deviceIdentityDetails(device) || '设备已不在当前清单，请核对'}{device.nameplate ? ` · ${device.nameplate}` : ''}{device.implementation_batch ? ` · ${device.implementation_batch}` : ''}{locked.has(id) ? ' · 已保存关联' : ''}</small></span>
        {view === 'selected' && !allowed.has(id) && <small>其他范围的已有选择</small>}
      </label>)}
      {!page.total && <p className="muted">{view === 'selected' ? '没有匹配的已选设备。' : '没有匹配设备，试试完整车号、设备编号或 SN。'}</p>}
    </div>
    <DevicePagination page={page} onChange={p => setPaging({ key: pageKey, page: p })}/>
    {view === 'selected' && <Btn type="button" small disabled={selectedSet.size === locked.size} onClick={() => { onChange([...locked]); setMessage('已清除本次可移除选择，已保存关联保留。'); }}>清除本次可移除选择</Btn>}
    <p className="selection-summary" aria-live="polite">{message || (selectedSet.size ? `已选 ${selectedSet.size} 台，可打开“核对已选”逐页检查。` : '尚未选择设备。非设备问题可直接填写并保存。')}</p>
  </section>;
}
