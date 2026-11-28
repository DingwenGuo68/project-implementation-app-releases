import { isExecutablePlanTask, quantityState, validDate } from '../data-model/engineering/rules.mjs';
import { projectBusinessDay } from './project-time.mjs';
import { isDeployment } from './deployment.mjs';
import { taskAreaLabel } from './hardware.mjs';
import { comparePlanWbs } from './project-config.mjs';
import { dailyTaskType } from './daily-task-type.mjs';

function netCompleted(task, events, cases, day) {
  const throughDay = events.filter(event => event.record_kind === '实际执行' &&
    validDate(event.business_date) && event.business_date <= day);
  if (throughDay.some(event => event.quantity != null && event.unit !== task.unit)) {
    throw Error('执行记录与任务的数量单位不一致');
  }
  const beforeDay = throughDay.filter(event => event.business_date < day);
  const before = quantityState(task, beforeDay, cases).completed;
  const after = quantityState(task, throughDay, cases).completed;
  const scale = 10 ** (task.quantity_precision ?? 0);
  const actual = Math.round((after - before) * scale) / scale;
  if (!Number.isFinite(actual)) throw Error('执行数量无效，请核对原始记录');
  return actual;
}

function planRow(data, taskId, task, events, day, isFuture) {
  const dayEvents = events.filter(event => event.business_date === day);
  const plans = dayEvents.filter(event => event.record_kind === '日计划');
  const plan = plans.length === 1 ? plans[0] : null;
  const hasActivity = dayEvents.some(event => event.record_kind === '实际执行');
  const executable = task?.measure === '数量' && isExecutablePlanTask(task, data.tasks);
  const unit = task?.unit || plan?.unit || '';
  const row = {
    taskId, task: task || null, plan, wbs: task?.wbs || '', name: task?.name || '任务已不存在',
    ownerName: task?.owner_name || '待分配', scope: task ? taskAreaLabel(data, task) : '',
    unit, isDeployment: isDeployment(task), planned: null, actual: null, ratio: null,
    hasActivity, readOnly: !executable, status: '',
    ...dailyTaskType(data, task),
  };
  if (plan && Number.isFinite(plan.quantity) && plan.quantity >= 0 && plan.unit === unit) {
    row.planned = plan.quantity;
  }
  try {
    if (!task) throw Error('原任务已不存在，请核对原始记录');
    if (task.measure !== '数量') throw Error('原任务已非数量任务，请核对原始日计划');
    if (plans.length > 1) throw Error('同一任务当天存在多条日计划，请核对原始记录');
    if (plan && row.planned === null) throw Error('日计划数量或单位无效，请核对原始记录');
    if (!isFuture) row.actual = netCompleted(task, events, data.tests, day);
  } catch (error) {
    row.actualError = error.message;
    row.status = '待核对';
    row.readOnly = true;
    return row;
  }
  if (row.planned > 0 && row.actual !== null) row.ratio = row.actual / row.planned;
  if (!executable) row.status = '历史记录';
  else if (isFuture) row.status = '未到执行日';
  else if (row.planned === null) row.status = '无日计划';
  else if (row.planned === 0) row.status = '未设目标';
  else row.status = row.actual >= row.planned ? '已达成' : '未达成';
  return row;
}

export function dailyPlanProgress(data, day) {
  const summary = { planned: 0, achieved: 0, pending: 0, unplanned: 0 };
  const result = { date: day, isFuture: false, rows: [], summary };
  if (!validDate(day)) return result;
  result.isFuture = day > projectBusinessDay(data);
  const tasks = new Map(data.tasks.map(task => [task.task_id, task]));
  const eventsByTask = new Map();
  const selectedTaskIds = new Set();
  for (const event of data.quantities) {
    if (!['日计划', '实际执行'].includes(event.record_kind)) continue;
    if (!eventsByTask.has(event.task_id)) eventsByTask.set(event.task_id, []);
    eventsByTask.get(event.task_id).push(event);
    if (event.business_date === day) selectedTaskIds.add(event.task_id);
  }
  for (const taskId of selectedTaskIds) {
    const task = tasks.get(taskId), events = eventsByTask.get(taskId);
    if (task && task.measure !== '数量' && !events.some(event => event.record_kind === '日计划' && event.business_date === day)) continue;
    result.rows.push(planRow(data, taskId, task, events, day, result.isFuture));
  }
  result.rows.sort(comparePlanWbs);
  for (const row of result.rows) {
    if (row.readOnly) continue;
    if (row.planned > 0) summary.planned++;
    if (result.isFuture) continue;
    if (row.status === '已达成') summary.achieved++;
    if (row.status === '未达成') summary.pending++;
    if (row.hasActivity && (row.planned === null || row.planned === 0)) summary.unplanned++;
  }
  return result;
}
