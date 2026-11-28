import React, { useMemo, useRef, useState } from 'react';
import { isDirectRoot, isPlanActionNode } from '../data-model/engineering/rules.mjs';
import { Check, ClipboardList } from 'lucide-react';
import { useApp } from './store.jsx';
import { Btn, Empty, Field, Modal, Notice, Tag } from './ui.jsx';
import { comparePlanWbs, planRoots } from './project-config.mjs';
import { isConstructionScope, isHardwareScope, scopeDevices } from './hardware.mjs';
import { deploymentDeviceType, deploymentDeviceTypes, deviceName, filterDeploymentDevices, mergeDeviceSelection } from './deployment.mjs';
import { deploymentBatchEligibility, previewDeploymentBatch, applyDeploymentBatch, suggestDeploymentSettings } from './deployment-batch.mjs';
import { PERCENT_MODE_LABELS } from './percent-progress.mjs';
import { DeploymentNumberPaste } from './DeploymentNumberPaste.jsx';
import { WORK_CONTENT_OPTIONS } from './work-content.mjs';
import './deployment-batch.css';

const METHODS = { devices: '逐台设备确认', quantity: '按数量填报', overall: '整体任务确认', ...PERCENT_MODE_LABELS };
const METHOD_HINTS = {
  devices: '开箱、入网按台账设备逐台登记，目标台数来自勾选的设备。',
  quantity: '仅填本次新增完成量。需要追溯单台设备时选逐台设备确认。',
  overall: '填写实际执行结果后确认整项完成。',
  percent_overall: '填写整项工作的累计百分比，达 100% 后人工确认。',
  percent_regions: '现场可自定区域名称和累计百分比，每区达 100% 后人工确认。',
};
const DEFAULTS = { scope_id: '', mode: 'devices', device_ids: [], target: '', unit: '台', owner_id: '' };
const STEPS = ['选择计划动作', '设置登记方式', '核对待登记清单'];
const REFERENCE_CONTENT = {
  'LIB-X030': '检查与质量记录',
  'LIB-X031': '检查与质量记录',
  'LIB-X032': '检查与质量记录',
  'LIB-X034': '网络信息',
  'LIB-X035': '检查与质量记录',
};
const dateRange = t => [t.planned_start, t.planned_finish].filter(Boolean).join(' 至 ') || '未排期';
const isUnassigned = t => !t.owner_id && !String(t.owner_name || '').trim();

export function DeploymentBatch({ hardwareRoute, initialMajor, onClose }) {
  const { data, commit, navigate, role } = useApp();
  const [step, setStep] = useState(0);
  const [major, setMajor] = useState(initialMajor || '');
  const [query, setQuery] = useState('');
  const [includeUnavailable, setIncludeUnavailable] = useState(false);
  const [picked, setPicked] = useState([]);
  const [shared, setShared] = useState(DEFAULTS);
  const [overrides, setOverrides] = useState({});
  const [contents, setContents] = useState({});
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [prefillMessage, setPrefillMessage] = useState('');
  const [discarding, setDiscarding] = useState(false);
  const body = useRef(null);
  const hasDraft = step < 3 && (picked.length > 0 || shared !== DEFAULTS ||
    Object.keys(overrides).length > 0 || Object.keys(contents).length > 0);
  const requestClose = () => hasDraft ? setDiscarding(true) : onClose();
  const parentById = useMemo(() => new Map(data.tasks.map(t => [t.task_id, t])), [data.tasks]);
  const candidates = useMemo(() => data.tasks
    .filter(t => isPlanActionNode(t, data.tasks))
    .sort(comparePlanWbs)
    .map(task => ({ task, ...deploymentBatchEligibility(data, task) })), [data]);
  const scopes = useMemo(() => data.scopes.filter(s => s.active !== false && isHardwareScope(s)), [data.scopes]);
  const deviceById = useMemo(() => new Map(data.devices.map(v => [v.device_id, v])), [data.devices]);
  const selectedSet = new Set(picked);
  const selected = candidates.filter(({task}) => selectedSet.has(task.task_id)).map(({task}) => task);
  const suggestions = selected.flatMap(task => {
    if (overrides[task.task_id]) return [];
    const suggestion = suggestDeploymentSettings(data, task);
    return suggestion ? [[task.task_id, suggestion]] : [];
  });
  const single = selected.length === 1;
  const needle = query.trim().toLocaleLowerCase();
  const shown = candidates.filter(({task, eligible}) =>
    (includeUnavailable || eligible) && (!major || String(task.major_no) === major) &&
    (!needle || [task.wbs, task.name, task.owner_name, parentById.get(task.parent_id)?.name]
      .some(v => String(v || '').toLocaleLowerCase().includes(needle))));
  const visibleIds = shown.filter(row => row.eligible).map(({task}) => task.task_id);
  const remaining = visibleIds.filter(id => !selectedSet.has(id));
  const entries = () => selected.map(task => {
    const settings = overrides[task.task_id] || shared;
    const construction = isConstructionScope(scopes.find(s => s.scope_id === settings.scope_id));
    const suggested = task.work_content || REFERENCE_CONTENT[task.library_id] || '无';
    return {
      ...settings,
      task_id: task.task_id,
      owner_id: isUnassigned(task) ? shared.owner_id : undefined,
      work_content: contents[task.task_id] ?? (construction && suggested === '网络信息' ? '无' : suggested),
    };
  });
  const go = next => {
    setError('');
    setStep(next);
    body.current?.scrollTo({ top: 0 });
    requestAnimationFrame(() => body.current?.querySelector('[data-batch-step-title]')?.focus());
  };
  const ownerPicker = selected.some(isUnassigned) && <Field label={single ? '负责人' : '未分配动作的负责人'}
    hint={single ? undefined : '只给原计划中尚未分配负责人的动作设置。'}>
    <select value={shared.owner_id} onChange={e => setShared(value => ({ ...value, owner_id: e.target.value }))}>
      <option value="">请选择项目成员</option>{data.members.filter(m => m.active !== '否' && m.name?.trim()).map(m =>
        <option key={m.member_id} value={m.member_id}>{m.name}</option>)}
    </select>
  </Field>;
  const setActionSettings = (id, values) => setOverrides(current => ({ ...current, [id]: values }));
  function applySuggestions() {
    setOverrides(current => ({ ...current, ...Object.fromEntries(suggestions) }));
    setPrefillMessage(`已按原计划的关联范围或参考动作预填 ${suggestions.length} 项，可逐项核对。`);
  }
  const preview = () => {
    try {
      setReport(previewDeploymentBatch(data, entries()));
      go(2);
    } catch (err) { setError(err.message); }
  };
  const confirm = () => {
    try {
      if (role !== '项目经理') throw Error('生成实施登记由项目经理操作');
      let saved;
      commit(d => {
        saved = applyDeploymentBatch(d, entries());
        if (!saved.readyCount) throw Error('所选动作均已配置或不适用，无需重新生成。');
      }, '已生成实施待登记清单');
      setReport(saved);
      go(3);
    } catch (err) { setError(err.message); }
  };
  const ready = report?.rows.filter(row => row.status === 'ready') || [];
  const pendingDevices = ready.reduce((n, row) => n + (row.mode === 'devices' ? row.device_ids.length : 0), 0);
  const pendingTasks = ready.filter(row => row.mode !== 'devices').length;
  return (<>
    <Modal wide title="生成实施登记" subtitle="从本项目已有计划动作建立现场待登记清单" onClose={requestClose}>
      <ol className="batch-steps" aria-label="生成登记步骤">
        {STEPS.map((label, index) => <li key={label} aria-current={step === index ? 'step' : undefined}
          className={step >= index ? 'active' : ''}><span>{step > index ? <Check size={13} /> : index + 1}</span>{label}</li>)}
      </ol>
      <div className="form-body deployment-batch-body" ref={body}>
        {step === 0 && <>
          <h3 data-batch-step-title tabIndex={-1}>选择要交给现场登记的动作</h3>
          <p className="batch-description">可多选已有任务。清单使用原任务的计划归属、日期和负责人。已配置或已有执行记录的动作保留原样。</p>
          <div className="batch-filter">
            <Field label="搜索计划动作"><input type="search" placeholder="搜索动作名称、编号或负责人" value={query} onChange={e => setQuery(e.target.value)}/></Field>
            <Field label="主节点"><select value={major} onChange={e => setMajor(e.target.value)}>
              <option value="">全部主节点</option>
              {planRoots(data).map(t => <option key={t.task_id} value={t.major_no}>{t.wbs} {t.name}</option>)}
            </select></Field>
          </div>
          <div className="batch-list-tools">
            <label className="check"><input type="checkbox" checked={includeUnavailable} onChange={e => setIncludeUnavailable(e.target.checked)}/>显示不可生成的动作</label>
            <Btn small disabled={!remaining.length} onClick={() => setPicked(ids => [...ids, ...remaining])}>选择当前筛选动作</Btn>
            <Btn small disabled={!picked.length} onClick={() => setPicked([])}>清空已选</Btn>
          </div>
          <div className="batch-choice-list" role="group" aria-label="已有计划动作">
            {shown.map(({ task, eligible, reason }) =>
              <label className="batch-choice" key={task.task_id}>
                <input type="checkbox" disabled={!eligible} checked={selectedSet.has(task.task_id)} aria-label={`${task.wbs} ${task.name}`}
                  onChange={e => setPicked(ids => e.target.checked ? [...ids, task.task_id] : ids.filter(id => id !== task.task_id))}/>
                <span><strong>{task.wbs}　{task.name}</strong><small>{isDirectRoot(task) ? '直接执行' : parentById.get(task.parent_id)?.name || '—'} · {task.owner_name || '未分配负责人'} · {dateRange(task)}</small>
                  {!eligible && <small className="batch-unavailable">{reason}</small>}
                </span>
              </label>)}
            {!shown.length && <Empty title="没有可选动作" text="可调整搜索或主节点；打开“显示不可生成的动作”可查看原因。"/>}
          </div>
        </>}
        {step === 1 && <>
          <h3 data-batch-step-title tabIndex={-1}>为 {selected.length} 项动作设置登记方式</h3>
          {!single && <p className="batch-description">相同的设备和登记方式只设一次。其他动作可在下方逐项调整。</p>}
          {(suggestions.length > 0 || prefillMessage) && <div className="batch-list-tools">
            {suggestions.length > 0 && <Btn small onClick={applySuggestions}>按计划预填 {suggestions.length} 项</Btn>}
            {prefillMessage && <span role="status">{prefillMessage}</span>}
          </div>}
          {!single && <section className="batch-shared" aria-label="共用登记设置">
            <h4>共用设置</h4>
            <Settings value={shared} onChange={setShared} scopes={scopes} data={data} />
            {ownerPicker}
          </section>}
          {!single && <h4 className="batch-section-title">所选动作</h4>}
          {selected.map(task => {
            const id = task.task_id, override = overrides[id];
            const values = override || shared;
            const construction = isConstructionScope(scopes.find(s => s.scope_id === values.scope_id));
            const suggested = task.work_content || REFERENCE_CONTENT[task.library_id] || '无';
            const choices = [...WORK_CONTENT_OPTIONS.filter(v => !construction || v !== '网络信息'),
              ...(task.work_content && !WORK_CONTENT_OPTIONS.includes(task.work_content) ? [task.work_content] : [])];
            const workContent = contents[id] ?? (construction && suggested === '网络信息' ? '无' : suggested);
            return (
              <section className="batch-action-settings" key={id}>
                <div className="batch-action-title"><div><strong>{task.wbs}　{task.name}</strong><small>{task.owner_name || '未分配负责人'} · {dateRange(task)} · {METHODS[values.mode]}</small></div>
                  {!single && <Btn small aria-label={`逐项调整 ${task.wbs} ${task.name}`} aria-expanded={!!override} onClick={() => setOverrides(current => {
                    const next = { ...current };
                    if (override) delete next[id];
                    else next[id] = { ...shared };
                    return next;
                  })}>{override ? '恢复共用设置' : '逐项调整'}</Btn>}
                </div>
                {(single || override) && <Settings value={values} scopes={scopes} data={data} onChange={next => setActionSettings(id, next)} />}
                {single && ownerPicker}
                <Field label="附加记录类型（选填）" hint={suggested !== '无' && !contents[id] && workContent === suggested ? '参考动作建议，可按项目调整。' : undefined}>
                  <select aria-label={`附加记录类型 ${task.wbs} ${task.name}`} value={workContent} onChange={e => setContents(current => ({ ...current, [id]: e.target.value }))}>
                    {!choices.includes(workContent) && <option value={workContent}>{workContent}（请核对）</option>}
                    {choices.map(v => <option key={v} value={v}>{v === '无' ? '无需附加记录' : v}</option>)}
                  </select>
                </Field>
              </section>
            );
          })}
        </>}
        {step === 2 && <>
          <h3 data-batch-step-title tabIndex={-1}>核对待登记清单</h3>
          <p className="batch-description">将更新 {report.readyCount} 个原计划动作，生成 {pendingDevices} 条逐台待登记明细{pendingTasks ? `，另有 ${pendingTasks} 项按数量或整体登记` : ''}。实际完成量、结果和完成日期由现场人员另行登记。</p>
          {!!report.errorCount && <Notice tone="red">{report.errorCount} 项设置需修改；调整后再确认生成。</Notice>}
          {!!report.skippedCount && <Notice>{report.skippedCount} 项已有配置或记录，将保留原样。</Notice>}
          <div className="batch-review-list">
            {report.rows.map(row => {
              const task = parentById.get(row.task_id);
              return <section className="batch-review-row" key={row.task_id}>
                <div className="batch-action-title"><strong>{task?.wbs}　{task?.name || row.name}</strong>
                  <Tag tone={row.status === 'ready' ? 'teal' : row.status === 'error' ? 'red' : 'gray'}>{row.status === 'ready' ? '可生成' : row.status === 'skipped' ? '保留原记录' : '需调整'}</Tag></div>
                {row.status === 'ready' ? <>
                  <small>{METHODS[row.mode]}{['devices', 'quantity'].includes(row.mode) && ` · 目标 ${row.target} ${row.unit}`} · {scopes.find(s => s.scope_id === row.scope_id)?.name || '未关联分组或施工范围'}</small>
                  <small>{row.owner_name || task?.owner_name || '—'} · {dateRange(task || row)}{row.work_content && row.work_content !== '无' ? ` · ${row.work_content}` : ''}</small>
                  {row.mode === 'devices' && <details><summary>核对设备（{row.device_ids.length}）</summary>
                    <p>{row.device_ids.map(id => deviceName(deviceById.get(id))).join('、')}</p>
                  </details>}
                </> : <small className={row.status === 'error' ? 'red-text' : ''}>{row.reason}</small>}
              </section>;
            })}
          </div>
        </>}
        {step === 3 && <div className="batch-success">
          <span><ClipboardList size={27} /></span>
          <h3 data-batch-step-title tabIndex={-1}>实施待登记清单已生成</h3>
          <p>{ready.length} 个原计划动作已关联到硬件实施{pendingDevices ? `，其中有 ${pendingDevices} 条逐台待登记明细` : ''}。</p>
          <p>现场人员在「硬件实施 → 实施任务」填报实际结果，再确认完成。</p>
        </div>}
        {error && <div role="alert"><Notice tone="red">{error}</Notice></div>}
      </div>
      <footer className="deployment-batch-footer">
        <span aria-live="polite">{step === 3 ? '清单已保存到本项目' : `已选 ${picked.length} 项动作`}</span>
        <Btn onClick={step === 0 || step === 3 ? requestClose : () => go(step - 1)}>{step === 0 ? '取消' : step === 3 ? '返回计划' : '上一步'}</Btn>
        {step === 0 && <Btn primary disabled={!picked.length} onClick={() => go(1)}>设置登记方式</Btn>}
        {step === 1 && <Btn primary onClick={preview}>预览待登记清单</Btn>}
        {step === 2 && <Btn primary disabled={!report.readyCount || !!report.errorCount || role !== '项目经理'} onClick={confirm}>确认生成</Btn>}
        {step === 3 && <Btn primary onClick={() => navigate(hardwareRoute, { tab: 'deployment', batchTaskIds: ready.map(row => row.task_id) })}>查看待登记任务</Btn>}
      </footer>
    </Modal>
    {discarding && <Modal title="放弃本批草稿？" onClose={() => setDiscarding(false)}>
      <div className="form-body">本批动作、设备和登记设置尚未保存。</div>
      <footer>
        <Btn primary onClick={() => setDiscarding(false)}>继续编辑</Btn>
        <Btn onClick={onClose}>放弃草稿</Btn>
      </footer>
    </Modal>}
  </>);
}

function Settings({ value, onChange, scopes, data }) {
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const scope = scopes.find(s => s.scope_id === value.scope_id);
  const construction = isConstructionScope(scope);
  const devices = useMemo(() => value.scope_id ? scopeDevices(data, value.scope_id) : data.devices, [data, value.scope_id]);
  const filtered = filterDeploymentDevices(devices, type, query);
  const selected = new Set(value.device_ids);
  const set = (key, next) => onChange({ ...value, [key]: next });
  const chooseScope = id => {
    const group = scopes.find(s => s.scope_id === id);
    const memberIds = new Set((id ? scopeDevices(data, id) : data.devices).map(v => v.device_id));
    setType('');
    setQuery('');
    onChange({
      ...value, scope_id: id, device_ids: value.device_ids.filter(v => memberIds.has(v)),
      mode: isConstructionScope(group) && value.mode === 'devices' ? 'quantity' : value.mode,
      unit: group?.unit || '台', target: isConstructionScope(group) ? group.planned_quantity || '' : '',
    });
  };
  return (
    <div className="batch-setting-fields">
      <div className="form-grid">
        <Field label="硬件分组 / 施工范围（选填）">
          <select value={value.scope_id} onChange={e => chooseScope(e.target.value)}>
            <option value="">不关联范围</option>
            {scopes.map(s => <option key={s.scope_id} value={s.scope_id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="登记方式" hint={METHOD_HINTS[value.mode]}>
          <select value={value.mode} onChange={e => set('mode', e.target.value)}>
            {Object.entries(METHODS).filter(([key]) => !construction || key !== 'devices').map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </Field>
        {value.mode === 'quantity' && <Field label="计划总数量"><input type="number" min="1" step="1" value={value.target} onChange={e => set('target', e.target.value)}/></Field>}
        {['devices', 'quantity'].includes(value.mode) && <Field label="单位"><input value={value.unit} readOnly={value.mode === 'devices' && !!scope?.unit} onChange={e => set('unit', e.target.value)}/></Field>}
      </div>
      {value.mode === 'devices' && <>
        <DeploymentNumberPaste data={data} devices={devices} selected={value.device_ids}
          onChange={ids => set('device_ids', ids)} />
        <div className="batch-filter batch-devices-filter">
          <Field label="搜索实际设备"><input type="search" value={query} placeholder="设备编号、型号或批次" onChange={e => setQuery(e.target.value)}/></Field>
          <Field label="设备类型"><select value={type} onChange={e => setType(e.target.value)}>
            <option value="">全部类型</option>
            {deploymentDeviceTypes(devices).map(t => <option key={t} value={t}>{t === '__untyped__' ? '未分类' : t}</option>)}
          </select></Field>
        </div>
        <div className="batch-list-tools">
          <span aria-live="polite">已选 {selected.size} 台实际设备</span>
          <Btn small disabled={!filtered.some(v => !selected.has(v.device_id))} onClick={() => set('device_ids', mergeDeviceSelection(value.device_ids, filtered))}>选择当前筛选设备</Btn>
          <Btn small disabled={!selected.size} onClick={() => set('device_ids', [])}>清空设备</Btn>
        </div>
        <div className="batch-choice-list batch-devices" role="group" aria-label="实际设备">
          {filtered.map(v => <label className="batch-choice" key={v.device_id}>
            <input type="checkbox" checked={selected.has(v.device_id)} aria-label={deviceName(v)}
              onChange={e => set('device_ids', e.target.checked ? [...selected, v.device_id] : [...selected].filter(id => id !== v.device_id))}/>
            <span><strong>{deviceName(v)}</strong><small>{[v.equipment_no && v.equipment_no !== deviceName(v) ? '编号 ' + v.equipment_no : '', deploymentDeviceType(v) === '__untyped__' ? '未分类' : v.kind, v.nameplate, v.implementation_batch].filter(Boolean).join(' · ')}</small></span>
          </label>)}
          {!filtered.length && <Empty title={devices.length ? '没有匹配的设备' : '此范围内暂无实际设备'}
            text={devices.length ? '调整搜索或设备类型。' : '请先在硬件台账导入或添加设备，也可选择其他范围或登记方式。'} />}
        </div>
      </>}
    </div>
  );
}
