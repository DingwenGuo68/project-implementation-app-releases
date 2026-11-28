import React, { useState } from 'react';
import { useApp } from './store.jsx';
import { applyPlanHierarchy } from './plan-hierarchy.mjs';
import { Btn, Modal, Notice } from './ui.jsx';

export function PlanHierarchyReview({ preview, onClose, onApplied }) {
  const { commit, role } = useApp(), [error, setError] = useState('');
  return <Modal title="拆分分类与动作" subtitle="分类成为父节点，具体工作成为下级动作；同一父节点下的相同分类共用一个分组。" onClose={onClose}>
    <div className="form-body">
      {preview.groups.map(group => <section className="software-group-preview" key={group.parent_id + group.key}>
        <small>{group.parent_name}</small><h3>{group.name}</h3>
        <p>{group.active_count} 项有效动作{group.removed_count ? `，${group.removed_count} 项已移除或取消的历史动作保持原状态` : ''}</p>
        <p className="muted">计划窗口：{group.planned_start} — {group.planned_finish}</p>
        <small>{group.rename_only ? '沿用现有分类节点，只调整动作显示名称' : group.reused ? '归入现有分类节点' : '新增分类节点'}</small>
        {!!group.samples?.length && <ul className="hierarchy-title-preview">{group.samples.slice(0, 3).map(sample => <li key={sample.task_id}><span>{sample.original_name}</span><span>→ {sample.name}</span></li>)}</ul>}
      </section>)}
      <Notice>共处理 {preview.actionCount} 项动作，新增 {preview.newGroupCount} 个分类节点，调整 {preview.renameCount} 个动作名称。原名称留在任务来源备注中；任务 ID、负责人、日期、完成记录及问题关联保留。“亮/灭灯”等完整业务名称保持原样。</Notice>
      {error && <Notice tone="red">{error}</Notice>}
    </div>
    <footer><Btn onClick={onClose}>取消</Btn><Btn primary disabled={role !== '项目经理'} onClick={() => {
      try {
        let tasks, summary;
        commit(d => { summary = applyPlanHierarchy(d, { role }); tasks = d.tasks; }, '已拆分计划中的分类与动作层级');
        onApplied({ tasks, summary });
      } catch (err) { setError(err.message); }
    }}>确认拆分层级</Btn></footer>
  </Modal>;
}
