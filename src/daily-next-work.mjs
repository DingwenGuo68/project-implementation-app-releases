import { isExecutablePlanTask, validDate } from '../data-model/engineering/rules.mjs';
import { currentTaskFinish, currentTaskStatus } from './progress-impact.mjs';
import { dailyPlanProgress } from './daily-plan-progress.mjs';
import { comparePlanWbs } from './project-config.mjs';
import { addGanttDays } from './gantt-view.mjs';
import { taskAreaLabel } from './hardware.mjs';
import { isDeployment } from './deployment.mjs';
import { DAILY_TASK_TYPE_FIELDS, dailyTaskType } from './daily-task-type.mjs';

const VERSION = 'daily-next-work.v2';
const LEGACY_VERSION = 'daily-next-work.v1';
const PRIORITY = { followUp: 0, scheduled: 1, continuing: 2, upcoming: 3 };
export const DAILY_NEXT_WORK_KINDS = {
  followUp: '优先跟进', scheduled: '已排日计划', continuing: '继续执行', upcoming: '即将开始',
};

function nearestPlans(data, day) {
  const result = new Map();
  for (const plan of data.quantities) {
    if (plan.record_kind !== '日计划' || !validDate(plan.business_date) || plan.business_date <= day ||
        !Number.isFinite(plan.quantity) || plan.quantity <= 0) continue;
    const current = result.get(plan.task_id);
    if (!current || plan.business_date < current.date) {
      result.set(plan.task_id, { date: plan.business_date, plans: [plan] });
    } else if (plan.business_date === current.date) current.plans.push(plan);
  }
  return result;
}

export function dailyNextWork(data, day) {
  const counts = { total: 0, followUp: 0, scheduled: 0, continuing: 0, upcoming: 0 };
  const summary = { version: VERSION, date: day, rows: [], counts };
  if (!validDate(day)) return summary;
  const plans = nearestPlans(data, day);
  const today = dailyPlanProgress(data, day);
  const todayByTask = new Map(today.rows.map(row => [row.taskId, row]));
  const upcomingEnd = addGanttDays(day, 7);
  for (const task of data.tasks) {
    if (!isExecutablePlanTask(task, data.tasks) || currentTaskFinish(task, data, day)) continue;
    const currentStatus = currentTaskStatus(task, data, day);
    const todayRow = todayByTask.get(task.task_id);
    const next = plans.get(task.task_id);
    const pendingTarget = todayRow && !todayRow.readOnly && todayRow.status === '未达成';
    const overdue = validDate(task.planned_finish) && task.planned_finish <= day;
    const held = currentStatus === '待复核';
    const started = validDate(task.actual_start) && task.actual_start <= day;
    const inPlan = validDate(task.planned_start) && task.planned_start <= day &&
      (!validDate(task.planned_finish) || task.planned_finish >= day);
    const continuing = started || todayRow?.hasActivity || (currentStatus === '进行中' && inPlan);
    const upcoming = validDate(task.planned_start) && task.planned_start > day && task.planned_start <= upcomingEnd;
    let kind;
    if (pendingTarget || overdue || held) kind = 'followUp';
    else if (next) kind = 'scheduled';
    else if (continuing) kind = 'continuing';
    else if (upcoming) kind = 'upcoming';
    else continue;

    const reasons = [];
    if (pendingTarget) reasons.push('当日日目标未达成');
    if (overdue) reasons.push(task.planned_finish === day ? '当日到期，尚未确认完成' : '已逾期，尚未确认完成');
    if (held) reasons.push('完成条件待复核');
    if (kind === 'continuing') reasons.push(todayRow?.hasActivity ? '当日有执行记录，任务待继续' : '任务已开始，待继续');
    if (kind === 'upcoming') reasons.push('主计划将在未来 7 天内开始');
    let nextQuantity = next?.plans.length === 1 ? next.plans[0].quantity : null;
    if (next && (next.plans.length > 1 || next.plans[0].unit !== task.unit)) {
      nextQuantity = null;
      reasons.push('后续日计划数量或单位待核对');
    }
    const status = currentStatus === '已完成'
      ? validDate(task.actual_finish) ? started ? '进行中' : '未开始' : '完成日期待核对'
      : currentStatus || '未标注';
    const row = {
      taskId: task.task_id, wbs: String(task.wbs || ''), name: task.name || task.task_id,
      ownerName: task.owner_name || '待分配', scope: taskAreaLabel(data, task), status, kind,
      reason: reasons.join(' · '), nextDate: next?.date || null, nextQuantity: nextQuantity ?? null,
      unit: String(task.unit || ''), plannedStart: task.planned_start || null, plannedFinish: task.planned_finish || null,
      todayPlanned: pendingTarget ? todayRow.planned : null,
      todayActual: pendingTarget ? todayRow.actual : null,
      quantityTask: task.measure === '数量', isDeployment: isDeployment(task),
      ...dailyTaskType(data, task),
    };
    summary.rows.push(row);
    counts[kind]++;
  }
  summary.rows.sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind] ||
    String(a.kind === 'followUp' ? a.plannedFinish || a.nextDate || '9999' : a.nextDate || a.plannedStart || '9999')
      .localeCompare(String(b.kind === 'followUp' ? b.plannedFinish || b.nextDate || '9999' : b.nextDate || b.plannedStart || '9999')) ||
    comparePlanWbs(a, b));
  counts.total = summary.rows.length;
  return summary;
}

export function readArchivedDailyNextWork(report) {
  const saved = report?.dailyNextWork;
  const reportDate = report?.date || report?.payload?.date;
  if (!saved || ![VERSION, LEGACY_VERSION].includes(saved.version) || !validDate(saved.date) || (reportDate && saved.date !== reportDate) ||
      !Array.isArray(saved.rows) || !saved.counts) return null;
  const validAmount = value => value === null || Number.isFinite(value);
  const validRows = saved.rows.every(row => row &&
    ['taskId', 'wbs', 'name', 'ownerName', 'scope', 'status', 'reason', 'unit'].every(key => typeof row[key] === 'string') &&
    Object.hasOwn(PRIORITY, row.kind) &&
    ['nextDate', 'plannedStart', 'plannedFinish'].every(key => row[key] === null || validDate(row[key])) &&
    ['nextQuantity', 'todayPlanned', 'todayActual'].every(key => validAmount(row[key])) &&
    typeof row.quantityTask === 'boolean' && typeof row.isDeployment === 'boolean' &&
    (saved.version === LEGACY_VERSION || DAILY_TASK_TYPE_FIELDS.every(key => typeof row[key] === 'string') &&
      ['taskTypeKey', 'taskTypeLabel', 'taskTypeSource'].every(key => row[key].trim())));
  const validCounts = ['total', ...Object.keys(PRIORITY)].every(key => Number.isSafeInteger(saved.counts[key]) && saved.counts[key] >= 0) &&
    saved.counts.total === saved.rows.length &&
    Object.keys(PRIORITY).every(key => saved.counts[key] === saved.rows.filter(row => row?.kind === key).length);
  return validRows && validCounts && new Set(saved.rows.map(row => row.taskId)).size === saved.rows.length ? saved : null;
}

// Task counts share one scale. Quantities of different units are never added.
export function buildDailyNextWorkChart(summary) {
  const groups = new Map(), seen = new Set();
  for (const row of summary?.rows || []) {
    if (!row?.taskId || seen.has(row.taskId) || !Object.hasOwn(PRIORITY, row.kind)) continue;
    seen.add(row.taskId);
    const legacy = summary.version === LEGACY_VERSION;
    const key = legacy ? 'legacy:unrecorded' : row.taskTypeKey || 'unknown';
    const label = legacy ? '历史任务（未记录类型）' : row.taskTypeLabel || '未分类任务';
    const path = legacy ? '' : row.taskTypePath || '';
    if (!groups.has(key)) groups.set(key, { key, label, path, rows: [], count: 0,
      counts: Object.fromEntries(Object.keys(PRIORITY).map(kind => [kind, 0])) });
    const group = groups.get(key);
    group.rows.push(row);
    group.count++;
    group.counts[row.kind]++;
  }
  const result = [...groups.values()].sort((a, b) => b.counts.followUp - a.counts.followUp ||
    b.count - a.count || a.label.localeCompare(b.label, 'zh-CN') || a.key.localeCompare(b.key));
  const names = new Map();
  for (const group of result) names.set(group.label, (names.get(group.label) || 0) + 1);
  const displayNames = new Map();
  for (const group of result) {
    group.displayLabel = names.get(group.label) > 1 && group.path ? group.path : group.label;
    displayNames.set(group.displayLabel, (displayNames.get(group.displayLabel) || 0) + 1);
  }
  const ordinals = new Map();
  for (const group of result) if (displayNames.get(group.displayLabel) > 1) {
    const label = group.displayLabel, ordinal = (ordinals.get(label) || 0) + 1;
    ordinals.set(label, ordinal);
    group.displayLabel = `${label}（${ordinal}）`;
  }
  const largest = Math.max(1, ...result.map(group => group.count));
  const step = Math.max(1, Math.ceil(largest / 4));
  const max = Math.ceil(largest / step) * step;
  const ticks = Array.from({ length: max / step + 1 }, (_, index) => index * step);
  return { groups: result, total: seen.size, axis: { max, ticks } };
}

export function dailyNextWorkChartPage(chart, view, date, pageSize = 6) {
  const size = Number.isSafeInteger(pageSize) && pageSize > 0 ? Math.min(pageSize, 6) : 6;
  const pageCount = Math.max(1, Math.ceil(chart.groups.length / size));
  const requested = view?.date === date && Number.isSafeInteger(view?.page) ? view.page : 0;
  const page = Math.max(0, Math.min(requested, pageCount - 1));
  return { page, pageCount, groups: chart.groups.slice(page * size, (page + 1) * size), axis: chart.axis };
}

export function dailyNextWorkPlanSelection(summary, group, archived = false) {
  return { dailyNextFilter: { date: summary.date, label: `下一步工作 · ${group.displayLabel}`,
    taskIds: [...new Set(group.rows.map(row => row.taskId))], archived: Boolean(archived) } };
}

// An absent filter means the normal plan. A malformed or empty source filter
// keeps an empty result instead of accidentally revealing the entire plan.
export function readDailyNextWorkFilter(value) {
  if (value == null) return null;
  const valid = typeof value === 'object' && validDate(value.date) &&
    typeof value.label === 'string' && Array.isArray(value.taskIds);
  return { date: valid ? value.date : '', label: valid && value.label.trim() || '下一步工作',
    taskIds: valid ? [...new Set(value.taskIds.filter(id => typeof id === 'string' && id.trim()))] : [],
    archived: value?.archived === true, invalid: !valid };
}

export function matchesDailyNextWorkFilter(task, filter) {
  return !filter || filter.taskIds.includes(task.task_id);
}
