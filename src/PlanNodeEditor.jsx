import { projectBusinessDay } from "./project-time.mjs";
import React, { useRef, useState } from 'react';
import { useApp } from './store.jsx';
import { isDirectRoot } from '../data-model/engineering/rules.mjs';
import { comparePlanWbs, descendants, previewDirectRootSplit, savePlanNode, setPlanBranchActive, splitDirectRoot } from './project-config.mjs';
import { Btn, Field, Modal, Notice } from './ui.jsx';
import { PlanDateNotice } from './PlanDateNotice.jsx';
import { selectDraftPlanParent } from './plan-ui-state.mjs';
import { nodeTypeLabel } from './node-type.mjs';

// Both the plan list and structure manager edit the same stable task record.
export function planNodeDraft(data, parent = null, nodeType) {
  return {
    node_type: nodeType || (parent ? (parent.node_type === '大节点' ? '小节点' : '实施动作') : '大节点'),
    parent_id: parent?.task_id || null,
    name: '', owner_name: parent?.owner_name || '',
    planned_start: parent?.planned_start || data.project.planned_start || projectBusinessDay(data),
    planned_finish: parent?.planned_finish || data.project.planned_finish || '',
  };
}

export function PlanNodeFields({ initial, onCancel, onSaved, cancelLabel = '取消' }) {
  const { data, commit, role } = useApp();
  const [draft, setDraft] = useState({ ...initial }), [error, setError] = useState('');
  const editedDates = useRef({});
  const set = (key, value) => {
    if (key === 'planned_start' || key === 'planned_finish') editedDates.current[key] = true;
    setDraft(d => ({ ...d, [key]: value }));
  };
  const excludedParents = draft.task_id ? descendants(data, draft.task_id) : new Set();
  const parents = data.tasks.filter(t => t.applicability === '适用' && t.status !== '已取消' &&
    !isDirectRoot(t) && t.node_type !== '实施动作' && t.measure !== '数量' &&
    !excludedParents.has(t.task_id)).sort(comparePlanWbs);
  const owners = [...new Set([...data.members.map(m => m.name), draft.owner_name].filter(Boolean))];
  const hasChildren = !!draft.task_id && data.tasks.some(t => t.parent_id === draft.task_id);
  return <form onSubmit={e => {
    e.preventDefault();
    try {
      if (role !== '项目经理') throw Error('项目计划结构由 PM 维护');
      let saved;
      commit(d => { saved = savePlanNode(d, draft); }, draft.task_id ? '已更新计划节点' : '已添加计划节点');
      onSaved(saved);
    } catch (err) { setError(err.message); }
  }}>
    <div className="form-body form-grid">
      <Field label="节点名称" required><input required value={draft.name || ''} onChange={e => set('name', e.target.value)} /></Field>
      <Field label="层级类型" hint={hasChildren ? '已有下级，应保留为工作节点。' : undefined}><select value={draft.node_type} onChange={e => setDraft({ ...draft, node_type: e.target.value, parent_id: e.target.value === '大节点' ? null : draft.parent_id })}>
        <option>大节点</option><option>小节点</option><option value="实施动作" disabled={hasChildren}>任务</option>
      </select></Field>
      {draft.node_type === '大节点' && <Field label="大节点用途"
        hint={hasChildren ? '当前已有下级，执行进度由下级汇总。' : draft.execution_role === '直接执行' ? '在节点详情登记进度、确认完成和关联问题。' : '添加下级节点或任务后，由下级汇总进度。'}>
        <select value={draft.execution_role || '汇总阶段'} onChange={e => set('execution_role', e.target.value)}>
          <option>汇总阶段</option><option disabled={hasChildren}>直接执行</option>
        </select>
      </Field>}
      {draft.node_type !== '大节点' && <Field label="主归属父节点" required><select required value={draft.parent_id || ''} onChange={e => {
        const p = parents.find(t => t.task_id === e.target.value);
        setDraft(current => selectDraftPlanParent(current, p, editedDates.current));
      }}><option value="">请选择</option>{parents.map(p => <option value={p.task_id} key={p.task_id}>{p.wbs} {p.name}</option>)}</select></Field>}
      <Field label="负责人"><select value={draft.owner_name || ''} onChange={e => set('owner_name', e.target.value)}><option value="">待分配</option>{owners.map(name => <option key={name}>{name}</option>)}</select></Field>
      {[['planned_start', '计划开始'], ['planned_finish', '计划完成']].map(([key, label]) => <Field label={label} key={key} required={key === 'planned_finish'}>
        <input type="date" required={key === 'planned_finish'} value={draft[key] || ''} onInput={e => set(key, e.currentTarget.value)} onChange={e => set(key, e.target.value)} />
      </Field>)}
      <PlanDateNotice task={draft} />
      <Field label="内容 / 完成标准" wide><textarea value={draft.detail || ''} onChange={e => set('detail', e.target.value)} /></Field>
      {error && <Notice tone="red">{error}</Notice>}
    </div>
    <footer><Btn type="button" onClick={onCancel}>{cancelLabel}</Btn><Btn primary type="submit" disabled={role !== '项目经理'}>保存节点</Btn></footer>
  </form>;
}

export function PlanNodeEditor({ initial, onClose, onSaved, title }) {
  return <Modal title={title || (initial.task_id ? '编辑计划节点' : initial.parent_id ? '添加下级节点 / 任务' : '添加节点 / 任务')}
    subtitle="调整名称、归属和排期；沿用同一条计划记录。" onClose={onClose}>
    <PlanNodeFields initial={initial} onCancel={onClose} onSaved={onSaved || onClose} />
  </Modal>;
}

export function PlanRootSplit({ node, onClose, onSaved }) {
  const { data, role, commit } = useApp();
  const [name, setName] = useState(node.name + '阶段');
  const [error, setError] = useState('');
  let preview;
  let previewError;
  try { preview = previewDirectRootSplit(data, node.task_id, name); }
  catch (err) { previewError = err.message; }
  return <Modal title="拆分为汇总阶段" subtitle={node.wbs + ' ' + node.name} onClose={onClose}>
    <form onSubmit={event => {
      event.preventDefault();
      try {
        if (role !== '项目经理') throw Error('项目计划结构由 PM 维护');
        let result;
        commit(d => { result = splitDirectRoot(d, node.task_id, name); }, '拆分汇总阶段：' + name.trim());
        onSaved(result);
      } catch (err) { setError(err.message); }
    }}>
      <div className="form-body">
        <Field label="新阶段名称" required>
          <input required value={name} onChange={event => { setName(event.target.value); setError(''); }} />
        </Field>
        {preview && <>
          <h3>拆分预览</h3>
          <ul className="plan-branch-preview">
            <li><span>{preview.stage.wbs} {preview.stage.name}</span><small>新增汇总阶段</small></li>
            <li><span>↳ {preview.action.wbs} {preview.action.name}</span><small>原动作 · {preview.action.status}</small></li>
          </ul>
          <dl className="details">
            <dt>保留动作 ID</dt><dd>{preview.action.task_id}</dd>
            <dt>实际开始 / 完成</dt><dd>{preview.action.actual_start || '—'} / {preview.action.actual_finish || '—'}</dd>
            <dt>保留明细和关联</dt><dd>{preview.history.records} 条明细 · {preview.history.links} 条关联</dd>
          </dl>
          <Notice>原动作继续计入进度。保存后可在新阶段下添加其他动作。</Notice>
        </>}
        {(error || previewError) && <Notice tone="red">{error || previewError}</Notice>}
      </div>
      <footer><Btn type="button" onClick={onClose}>取消</Btn><Btn primary type="submit" disabled={!preview || role !== '项目经理'}>确认拆分</Btn></footer>
    </form>
  </Modal>;
}

export function PlanBranchRemoval({ node, onClose, onRemoved }) {
  const { data, commit, role } = useApp();
  const [error, setError] = useState('');
  const ids = descendants(data, node.task_id);
  const branch = data.tasks.filter(t => ids.has(t.task_id)).sort(comparePlanWbs);
  const active = branch.filter(t => t.applicability === '适用' && t.status !== '已取消');
  return <Modal title="移除计划节点" subtitle={`${node.wbs} ${node.name}`} onClose={onClose}>
    <div className="form-body">
      <p>将从当前有效计划中移除以下整枝内容，包括未在当前筛选中显示的下级。</p>
      <div className="plan-branch-counts">
        {['大节点', '小节点', '实施动作'].map(type => <div key={type}><strong>{active.filter(t => t.node_type === type).length}</strong><span>{nodeTypeLabel(type)}</span></div>)}
      </div>
      <ul className="plan-branch-preview">{branch.slice(0, 8).map(t => <li key={t.task_id}><span>{t.wbs} {t.name}</span><small>{nodeTypeLabel(t.node_type)}</small></li>)}
        {branch.length > 8 && <li className="muted">以及其他 {branch.length - 8} 项</li>}
      </ul>
      <Notice>原执行记录、关联问题和已归档日报保留；已移除任务退出当前计划与新日报统计。可在“管理计划结构”中恢复整枝内容。</Notice>
      {error && <Notice tone="red">{error}</Notice>}
    </div>
    <footer><Btn onClick={onClose}>取消</Btn><Btn primary disabled={role !== '项目经理'} onClick={() => {
      try {
        if (role !== '项目经理') throw Error('项目计划结构由 PM 维护');
        commit(d => setPlanBranchActive(d, node.task_id, false), `已移除计划节点及下级：${node.name}`);
        onRemoved();
      } catch (err) { setError(err.message); }
    }}>确认移除 {active.length} 项</Btn></footer>
  </Modal>;
}
