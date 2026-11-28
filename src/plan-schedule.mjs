import { activeTask, validDate, validatePlan } from '../data-model/engineering/rules.mjs';
import { expandPlanDates } from './plan-dates.mjs';

export const planCalendar = d => ({
  exceptions: Object.fromEntries((d.calendar || []).map(c => [c.date, c.is_workday === '是'])),
});

// Build and check the whole candidate before applying any propagated dates.
export function preparePlanSchedule(d, tasks = d.tasks) {
  const result = expandPlanDates(tasks);
  validatePlan(result.tasks, d.links, d.milestones, planCalendar(d));
  // A shorter task deadline must not strand its already scheduled cases or day
  // plans outside the task. Check affected tasks only: unrelated historical
  // records must not block repairing a different part of the plan.
  const before = new Map(d.tasks.map(t => [t.task_id, t]));
  const changed = new Map(result.tasks.filter(t => activeTask(t) &&
    (!before.has(t.task_id) || !activeTask(before.get(t.task_id)) ||
      before.get(t.task_id).planned_finish !== t.planned_finish)).map(t => [t.task_id, t]));
  const checkDate = (date, task, kind) => {
    if (!validDate(date)) throw Error(`“${task.name}”已有${kind}日期无效，请先核对`);
    if (date > task.planned_finish)
      throw Error(`“${task.name}”已有${kind}日期 ${date} 晚于任务期限 ${task.planned_finish}，请先调整安排或保留任务期限`);
  };
  for (const c of d.tests || []) {
    const task = changed.get(c.task_id);
    if (task && c.active === '是' && c.planned_date) checkDate(c.planned_date, task, '有效用例计划');
  }
  for (const e of d.quantities || []) {
    const task = changed.get(e.task_id);
    if (task && e.record_kind === '日计划') checkDate(e.business_date, task, '日计划');
  }
  return result;
}

export function applyPlanSchedule(d) {
  const result = preparePlanSchedule(d);
  d.tasks = result.tasks;
  return result.changes;
}

// Apply a successfully checked candidate while preserving existing record references.
export function acceptPlanTasks(d, tasks) {
  const existing = new Map(d.tasks.map(t => [t.task_id, t]));
  const accepted = tasks.map(t => {
    const old = existing.get(t.task_id);
    return old ? Object.assign(old, t) : t;
  });
  d.tasks.splice(0, d.tasks.length, ...accepted);
}

export function planDateChanges(before, after) {
  const previous = new Map(before.map(t => [t.task_id, t]));
  return after.flatMap(t => {
    const old = previous.get(t.task_id);
    if (!old || old.planned_start === t.planned_start && old.planned_finish === t.planned_finish) return [];
    return [{ task_id: t.task_id, name: t.name,
      before: { planned_start: old.planned_start, planned_finish: old.planned_finish },
      after: { planned_start: t.planned_start, planned_finish: t.planned_finish } }];
  });
}

export function preparePlanDateChange(d, change) {
  const { table, id, before, after } = change;
  const milestone = table === 'milestones';
  const idKey = milestone ? 'milestone_id' : 'task_id';
  const row = d[table].find(item => item[idKey] === id);
  if (!row || (milestone ? row.status === '已取消' : !activeTask(row)))
    throw Error('此计划记录已移除或取消，请重新选择');
  const keys = milestone ? ['planned_date'] : ['planned_start', 'planned_finish'];
  if (keys.some(key => (row[key] || '') !== (before[key] || '')))
    throw Error('计划日期已更新，请重新拖动当前横条或里程碑');
  if (milestone) {
    if (!validDate(after.planned_date)) throw Error('请选择有效的里程碑计划日期');
    const updated = { ...row, planned_date: after.planned_date };
    const milestones = d.milestones.map(item => item === row ? updated : item);
    validatePlan(d.tasks, d.links, milestones, planCalendar(d));
    return { row: updated, milestones, linked: [], changed: row.planned_date !== updated.planned_date };
  }
  const plannedStart = after.planned_start || (row.planned_start ? '' : row.planned_start);
  const updated = { ...row, planned_start: plannedStart, planned_finish: after.planned_finish };
  const { tasks } = preparePlanSchedule(d, d.tasks.map(item => item === row ? updated : item));
  const dateChanges = planDateChanges(d.tasks, tasks);
  return { row: tasks.find(item => item.task_id === id), tasks,
    linked: dateChanges.filter(item => item.task_id !== id), changed: dateChanges.length > 0 };
}

export function savePlanDateChange(d, change) {
  const result = preparePlanDateChange(d, change);
  if (!result.changed) throw Error('当前计划日期无需调整');
  if (result.tasks) acceptPlanTasks(d, result.tasks);
  else d.milestones = result.milestones;
  d.project.current_plan_version++;
}
