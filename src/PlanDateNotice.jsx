import React, { useMemo } from 'react';
import { useApp } from './store.jsx';
import { expandPlanDates } from './plan-dates.mjs';

const date = value => value || '未设置';

// A preview only: the save path still checks dependencies and milestone limits.
export function PlanDateNotice({ task, dateChanges }) {
  const { data } = useApp();
  const preview = useMemo(() => {
    if (dateChanges) return dateChanges;
    if (!task?.planned_finish) return [];
    const old = data.tasks.find(row => row.task_id === task.task_id);
    const candidate = { ...old, ...task };
    const parent = data.tasks.find(row => row.task_id === candidate.parent_id);
    if (candidate.parent_id && !parent) return [];
    const row = {
      ...candidate,
      task_id: candidate.task_id || '__plan_date_preview__',
      node_type: candidate.node_type || (parent ? '实施动作' : '大节点'),
      major_no: parent?.major_no ?? candidate.major_no ?? Math.max(0, ...data.tasks.map(item => item.major_no || 0)) + 1,
      applicability: candidate.applicability || '适用',
      status: candidate.status || '未开始',
    };
    const tasks = old ? data.tasks.map(item => item.task_id === old.task_id ? row : item) : [...data.tasks, row];
    try { return expandPlanDates(tasks).changes; }
    catch { return []; } // Keep incomplete and invalid input in the form, without a noisy preview.
  }, [data.tasks, dateChanges, task?.task_id, task?.parent_id, task?.name, task?.node_type,
    task?.major_no, task?.applicability, task?.status, task?.planned_start, task?.planned_finish]);

  if (!preview.length) return null;
  return <section className="plan-date-notice span2" role="status" aria-live="polite" aria-label="计划日期联动预览">
    <strong>保存时将同步调整 {preview.length} 个{preview.some(change => change.task_id === task?.task_id) ? '计划节点' : '上级计划节点'}</strong>
    <ul>{preview.map(change => {
      const node = data.tasks.find(row => row.task_id === change.task_id);
      return <li key={change.task_id}>
        <span>{node?.wbs ? `${node.wbs} ` : ''}{change.name || node?.name || '计划节点'}</span>
        <div>
          {change.before.planned_start !== change.after.planned_start && <small>开始：{date(change.before.planned_start)} → <b>{date(change.after.planned_start)}</b></small>}
          {change.before.planned_finish !== change.after.planned_finish && <small>完成：{date(change.before.planned_finish)} → <b>{date(change.after.planned_finish)}</b></small>}
        </div>
      </li>;
    })}</ul>
    <p>上级日期逐级扩展以包含有效下级；下级缩回时，不自动缩短上级。实际完成记录和基线不变，前后置依赖及里程碑约束仍需通过校验。</p>
  </section>;
}
