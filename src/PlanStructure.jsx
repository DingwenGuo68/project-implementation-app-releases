import React, { useState } from 'react';
import { useApp } from './store.jsx';
import { applyPlanTemplate, reorderPlanNode, setPlanBranchActive } from './project-config.mjs';
import { PlanTemplateOptions } from './PlanInitialization.jsx';
import { PlanNodeFields, planNodeDraft } from './PlanNodeEditor.jsx';
import { Btn, Field, Modal, Notice, Table } from './ui.jsx';
import { activeTask } from '../data-model/engineering/rules.mjs';
import { nodeTypeLabel } from './node-type.mjs';

export function PlanStructure({ onClose, initialize = false }) {
  const { today, data, commit, role, navigate } = useApp();
  const [draft, setDraft] = useState(null), [error, setError] = useState(''), [confirm, setConfirm] = useState(null),
    [template, setTemplate] = useState(initialize && !data.tasks.length), [templateMode, setTemplateMode] = useState('full'),
    [start, setStart] = useState(data.project.planned_start || today), [finish, setFinish] = useState(data.project.planned_finish || ''),
    [history, setHistory] = useState(false), [query, setQuery] = useState(''), [nodeFilter, setNodeFilter] = useState('');
  const perform = (fn, label) => {
    if (role !== '项目经理') throw Error('项目计划结构由 PM 维护');
    commit(fn, label);
  };
  const attempt = (fn, label) => { try { perform(fn, label); setError(''); } catch (err) { setError(err.message); } };
  const rows = data.tasks.filter(t => (history || t.applicability === '适用') && (!nodeFilter || t.node_type === nodeFilter) &&
    (!query || `${t.wbs} ${t.name}`.toLowerCase().includes(query.trim().toLowerCase())))
    .sort((a, b) => a.wbs.localeCompare(b.wbs, 'en', { numeric: true }));
  return <Modal title="管理项目计划结构" subtitle="完整参考计划可作为起点；大节点、小节点和动作均可增删调整。" onClose={onClose} wide>
    {draft ? <PlanNodeFields initial={draft} onCancel={() => setDraft(null)} cancelLabel="返回列表" onSaved={() => { setDraft(null); setError(''); }} /> : <>
      <div className="form-body">
        <div className="actions">
          <Btn primary disabled={role !== '项目经理'} onClick={() => { setError(''); setDraft(planNodeDraft(data)); }}>添加节点 / 任务</Btn>
          {!data.tasks.length && <Btn onClick={() => setTemplate(!template)}>{template ? '收起初始化选项' : '初始化参考计划'}</Btn>}
          <label className="inline-check"><input type="checkbox" checked={history} onChange={e => setHistory(e.target.checked)} />查看已移除节点</label>
        </div>
        {template && !data.tasks.length && <form className="template-choice" onSubmit={e => {
          e.preventDefault();
          try { perform(d => applyPlanTemplate(d, start, finish, templateMode), '采用参考计划：' + (templateMode === 'full' ? '节点与动作' : '节点骨架')); setTemplate(false); setError(''); }
          catch (err) { setError(err.message); }
        }}>
          <h3>初始化本项目计划</h3>
          <PlanTemplateOptions mode={templateMode} onMode={setTemplateMode} start={start} onStart={setStart} finish={finish} onFinish={setFinish} allowBlank={false} />
          <Btn primary type="submit">确认采用{templateMode === 'full' ? '完整参考计划' : '节点骨架'}</Btn>
        </form>}
        {!!data.tasks.length && <div className="plan-structure-filters">
          <Field label="搜索节点或任务"><input value={query} onChange={e => setQuery(e.target.value)} placeholder="名称或 WBS" /></Field>
          <Field label="筛选层级"><select value={nodeFilter} onChange={e => setNodeFilter(e.target.value)}><option value="">全部层级</option><option>大节点</option><option>小节点</option><option value="实施动作">任务</option></select></Field>
          <span className="muted">显示 {rows.length} / {data.tasks.length} 项</span>
        </div>}
        <Table rows={rows} columns={[
          { key: 'wbs', label: '顺序' }, { key: 'name', label: '节点 / 任务' }, { key: 'node_type', label: '层级', render: t => nodeTypeLabel(t.node_type) }, { key: 'planned_finish', label: '计划完成' },
          { label: '操作', render: t => <div className="actions">
            {activeTask(t)
              ? <Btn small onClick={() => { setError(''); setDraft({ ...t }); }}>编辑 / 调整归属</Btn>
              : <Btn small onClick={() => { onClose(); navigate('plan', { taskId: t.task_id, major: t.major_no }); }}>查看历史</Btn>}
            <Btn small disabled={t.applicability !== '适用' || t.status === '已取消'} onClick={() => attempt(d => reorderPlanNode(d, t.task_id, -1), '上移计划节点')}>上移</Btn>
            <Btn small disabled={t.applicability !== '适用' || t.status === '已取消'} onClick={() => attempt(d => reorderPlanNode(d, t.task_id, 1), '下移计划节点')}>下移</Btn>
            <Btn small onClick={() => setConfirm(t)}>{t.applicability === '适用' ? '移除' : '恢复'}</Btn>
          </div> },
        ]} />
        {error && <Notice tone="red">{error}</Notice>}
        {confirm && <div className="plan-remove-confirm" role="group" aria-label="确认计划范围调整">
          <p>{confirm.applicability === '适用' ? '移除' : '恢复'}“{confirm.name}”及全部下级节点？{confirm.applicability !== '适用' && '包括此前单独移除的下级。'}执行、问题和归档日报保留；当前有效计划范围会变化。</p>
          <div className="actions"><Btn onClick={() => setConfirm(null)}>取消</Btn><Btn primary onClick={() => {
            try { perform(d => setPlanBranchActive(d, confirm.task_id, confirm.applicability !== '适用'), '调整有效计划范围'); setConfirm(null); setError(''); }
            catch (err) { setError(err.message); }
          }}>确认{confirm.applicability === '适用' ? '移除' : '恢复'}</Btn></div>
        </div>}
      </div><footer><Btn onClick={onClose}>完成</Btn></footer>
    </>}
  </Modal>;
}
