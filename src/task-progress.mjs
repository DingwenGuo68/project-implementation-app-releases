import { activeTask, quantityState, validDate, workdays } from '../data-model/engineering/rules.mjs';
import { isDeployment } from './deployment.mjs';
import { planCalendar } from './plan-schedule.mjs';

const dayNum = value => Date.parse(value + 'T00:00:00Z') / 86400000;
// Percentage-point gap from which a task counts as behind plan.
export const BEHIND_POINTS = 5;

function stateOn(task, data, day, before = false) {
  const events = (data.quantities || []).filter(e => e.task_id === task.task_id && (before ? e.business_date < day : e.business_date <= day));
  try { return quantityState(task, events, data.tests || []).completed; } catch { return null; }
}

// Expected completion by the business day:
// - if the task has daily targets, the sum of targets up to the day ("日计划");
// - otherwise a linear share of working days in the planned window ("按时间").
function expectedOn(task, data, day) {
  const total = task.planned_quantity;
  const plans = (data.quantities || []).filter(q => q.task_id === task.task_id && q.record_kind === '日计划');
  if (plans.length) {
    const sum = plans.filter(q => q.business_date <= day).reduce((s, q) => s + (Number(q.quantity) || 0), 0);
    return { value: Math.min(total, sum), basis: '日计划' };
  }
  const start = validDate(task.planned_start) ? task.planned_start : task.planned_finish;
  const finish = task.planned_finish;
  if (!validDate(start) || !validDate(finish)) return { value: null, basis: '未排期' };
  if (day < start) return { value: 0, basis: '按时间' };
  if (day >= finish) return { value: total, basis: '按时间' };
  const { exceptions } = planCalendar(data);
  const all = Math.max(1, workdays(start, finish, exceptions));
  return { value: total * workdays(start, day, exceptions) / all, basis: '按时间' };
}

// One row per quantity task (device deployment and tests), with progress, today's increment and delay.
export function taskProgressRows(data, day) {
  const rows = [];
  for (const task of data.tasks || []) {
    if (!activeTask(task) || task.measure !== '数量' || !(task.planned_quantity > 0)) continue;
    if ((data.tasks || []).some(child => child.parent_id === task.task_id && activeTask(child))) continue;
    const done = stateOn(task, data, day);
    if (done === null) continue;
    const startedOrDue = (validDate(task.planned_start) && task.planned_start <= day) || done > 0;
    if (!startedOrDue) continue;
    const before = stateOn(task, data, day, true) ?? done;
    const total = task.planned_quantity;
    const expected = expectedOn(task, data, day);
    const donePct = Math.min(100, done / total * 100);
    const expectedPct = expected.value === null ? null : Math.min(100, expected.value / total * 100);
    const finished = done >= total || task.status === '已完成';
    const overdueDays = !finished && validDate(task.planned_finish) && task.planned_finish < day ? dayNum(day) - dayNum(task.planned_finish) : 0;
    const lag = expectedPct === null ? 0 : expectedPct - donePct;
    const status = finished ? 'done' : overdueDays > 0 ? 'overdue' : lag >= BEHIND_POINTS ? 'behind' : 'ok';
    rows.push({
      taskId: task.task_id, wbs: task.wbs, name: task.name, owner: task.owner_name || '',
      kind: isDeployment(task) ? '设备部署' : '测试', unit: task.unit || '',
      total, done, today: done - before, donePct, todayPct: Math.max(0, Math.min(donePct, (done - before) / total * 100)),
      expected: expected.value, expectedPct, basis: expected.basis, lag: Math.max(0, lag), overdueDays, status,
      plannedFinish: task.planned_finish || '',
    });
  }
  const rank = { overdue: 0, behind: 1, ok: 2, done: 3 };
  return rows.sort((a, b) => rank[a.status] - rank[b.status] || b.overdueDays - a.overdueDays || b.lag - a.lag || a.donePct - b.donePct);
}

export const delayedTaskIds = rows => rows.filter(r => r.status === 'overdue' || r.status === 'behind').map(r => r.taskId);
