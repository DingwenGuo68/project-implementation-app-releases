import { isExecutablePlanTask, localBusinessDate, quantityState, validDate } from '../data-model/engineering/rules.mjs';
import { uid } from './data.mjs';
import { snapshot as numericSnapshot } from './domain.mjs';
import { dailyPlanProgress } from './daily-plan-progress.mjs';
import { dailyNextWork } from './daily-next-work.mjs';
import { currentTaskFinish, currentTaskStatus, progressHolds, PROGRESS_HOLD } from './progress-impact.mjs';
import { projectBusinessDay, projectTimezone } from './project-time.mjs';

export const DAILY_OPERATIONS_VERSION = 'daily-operations.v1';
export const RECTIFICATION_FIELD_KEY = 'daily_rectification_group';
const text = value => typeof value === 'string' ? value.trim() : '';
const dateOrNull = value => validDate(value) ? value : null;
const unique = values => [...new Set(values)];
const ids = values => unique(values.filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()));
const metricDefinitions = [
  ['planned', '截至当日计划应完成', '项任务'], ['completed', '实际已完成', '项任务'],
  ['late', '到期未完成', '项任务'], ['open', '未解决问题', '个问题'],
];
const activityKinds = ['updated', 'started', 'solved', 'closed', 'reopened'];
const fieldRow = row => row?.entity_type === 'tasks' && row.field_key === RECTIFICATION_FIELD_KEY;
const fail = message => { throw Error(message); };
const excerpt = (value, maximum) => {
  const result = text(value);
  return result.length > maximum ? result.slice(0, maximum) + '…' : result;
};
function eventDay(value, timezone) {
  if (validDate(value)) return value;
  if (typeof value !== 'string' || !/(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) return '';
  try { return localBusinessDate(value, timezone); } catch { return ''; }
}
function previousDate(day) {
  const value = new Date(day + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

// A task assignment is explicit metadata. No names, ordinary issue links or
// workflow categories are interpreted as a remediation designation.
export function readRectificationGroups(data) {
  const groups = new Map(), errors = [], taskGroups = new Map();
  const tasks = new Map((data.tasks || []).map(task => [task.task_id, task]));
  for (const row of (data.custom_fields || []).filter(fieldRow)) {
    let value;
    try { value = JSON.parse(row.value); } catch { /* Report damaged configuration without repairing it. */ }
    const taskId = text(row.entity_id), id = text(value?.id), name = text(value?.name);
    if (!taskId || !id || !name) {
      errors.push(`整改配置 ${text(row.custom_value_id) || taskId || '未编号'} 的任务、专项编号或名称无效`);
      continue;
    }
    if (!groups.has(id)) groups.set(id, { id, name, taskIds: [] });
    const group = groups.get(id);
    if (group.name !== name) errors.push(`整改专项 ${id} 存在不同名称，请核对配置`);
    if (!group.taskIds.includes(taskId)) group.taskIds.push(taskId);
    if (taskGroups.has(taskId) && taskGroups.get(taskId) !== id)
      errors.push(`任务 ${taskId} 同时属于多个整改专项`);
    taskGroups.set(taskId, id);
    if (!isExecutablePlanTask(tasks.get(taskId), data.tasks || []))
      errors.push(`整改任务 ${taskId} 不存在或已不是有效的可执行任务；原选择保留待核对`);
  }
  return { groups: [...groups.values()], errors: unique(errors) };
}

// Validate the complete replacement before mutating anything. Other extension
// fields, execution facts and archived reports are never changed.
export function saveRectificationGroups(data, groups) {
  if (!Array.isArray(groups)) fail('整改专项配置无效');
  const groupIds = new Set(), taskIds = new Set(), assignments = [];
  const tasks = new Map((data.tasks || []).map(task => [task.task_id, task]));
  for (const group of groups) {
    const id = text(group?.id), name = text(group?.name);
    if (!id || !name) fail('请填写整改专项编号和名称');
    if (groupIds.has(id)) fail('整改专项编号不能重复');
    groupIds.add(id);
    if (!Array.isArray(group.taskIds) || group.taskIds.some(value => !text(value))) fail('请选择有效的整改任务');
    const selected = ids(group.taskIds);
    if (!selected.length) fail('每个整改专项至少选择一项任务，或移除此专项');
    for (const taskId of selected) {
      if (taskIds.has(taskId)) fail('同一任务只能属于一个整改专项');
      if (!isExecutablePlanTask(tasks.get(taskId), data.tasks || [])) fail('整改专项只能选择有效的可执行叶子任务');
      taskIds.add(taskId);
      assignments.push({ taskId, id, name });
    }
  }
  const old = new Map((data.custom_fields || []).filter(fieldRow).map(row => [row.entity_id, row]));
  const next = assignments.map(({ taskId, id, name }) => {
    const prior = old.get(taskId), value = JSON.stringify({ id, name });
    if (prior?.value === value) return prior;
    return { ...prior, custom_value_id: prior?.custom_value_id || uid('CUSTOM'), entity_type: 'tasks', entity_id: taskId,
      field_key: RECTIFICATION_FIELD_KEY, label: '日报整改专项', value, value_type: '文本',
      updated_at: projectBusinessDay(data), revision: (Number(prior?.revision) || 0) + 1 };
  });
  data.custom_fields = [...(data.custom_fields || []).filter(row => !fieldRow(row)), ...next];
  return readRectificationGroups(data);
}

function makeBaseline(data, day, current) {
  const date = previousDate(day), timezone = projectTimezone(data);
  const validMetric = value => Number.isSafeInteger(value) && value >= 0;
  const candidates = (data.reports || []).filter(report => report && report.date === date && text(report.id) &&
    (!report.archive_status || report.archive_status === '已归档') &&
    Number.isSafeInteger(report.revision) && report.revision > 0 && report.payload?.date === date &&
    report.payload.version === current.version && report.payload.timezone === timezone &&
    metricDefinitions.every(([key]) => validMetric(report.payload.metrics?.[key])));
  const report = candidates.sort((a, b) => b.revision - a.revision)[0];
  const previous = report?.payload;
  const versionChanged = key => previous?.[key] == null || current[key] == null ? null : previous[key] !== current[key];
  return { status: report ? 'available' : 'missing', date, reportId: report?.id || null,
    revision: report?.revision || null, planVersionChanged: versionChanged('planVersion'),
    calendarVersionChanged: versionChanged('calendarVersion'),
    metrics: metricDefinitions.map(([key, label, unit]) => {
      const before = previous ? previous.metrics[key] : null;
      const after = validMetric(current.metrics?.[key]) ? current.metrics[key] : null;
      return { key, label, unit, previous: before, current: after,
        delta: before === null || after === null ? null : after - before };
    }) };
}

function latestUpdate(data, issueId, day, timezone) {
  return (data.issue_updates || []).map((row, index) => ({ row, index, day: eventDay(row.date, timezone) }))
    .filter(item => item.row.issue_id === issueId && item.day && item.day <= day)
    .sort((a, b) => a.day.localeCompare(b.day) || a.index - b.index).at(-1)?.row;
}
function issueRow(data, issue, day, timezone, events = []) {
  const update = latestUpdate(data, issue.issue_id, day, timezone);
  const memberName = id => text((data.members || []).find(member => member.member_id === id)?.name);
  const ownerId = text(issue.owner_id), actionSource = update ? 'update' : text(issue.next_action) ? 'issue' : 'none';
  // Action ownership and dates remain from one record. A new note with empty
  // action fields does not silently revive an earlier action or promise date.
  return { issueId: text(issue.issue_id), title: excerpt(issue.title || issue.description, 180) || '未命名问题',
    status: text(issue.status) || '未标注状态', severity: text(issue.severity) || '未标注等级',
    ownerId, ownerName: memberName(ownerId) || text(issue.owner_name) || '待分配',
    latestProgress: excerpt(update?.note, 1600), progressDate: dateOrNull(update?.date), progressAuthor: text(update?.author),
    nextAction: excerpt(update ? update.next_action : issue.next_action, 800),
    nextOwnerId: update ? text(update.owner_id) : actionSource === 'issue' ? ownerId : '',
    nextOwnerName: update ? text(update.owner) || memberName(update.owner_id) || '待分配'
      : actionSource === 'issue' ? memberName(ownerId) || text(issue.owner_name) || '待分配' : '待分配',
    followUpDate: update ? dateOrNull(update.follow_up) : null,
    expectedReleaseDate: eventDay(issue.expected_release, timezone) || null, evidence: text(update?.evidence), actionSource,
    sourceUpdateId: text(update?.id) || null, events };
}

function makeIssueActivity(data, day, timezone) {
  const issues = new Map((data.issues || []).map(issue => [issue.issue_id, issue]));
  const events = new Map(), sets = Object.fromEntries(activityKinds.map(kind => [kind, new Set()]));
  const order = new Map();
  let sequence = 0;
  const updates = new Set(), transitions = new Set();
  const push = (issueId, event) => {
    if (!events.has(issueId)) events.set(issueId, []);
    events.get(issueId).push(event);
    order.set(issueId, sequence++);
    sets[event.kind]?.add(issueId);
  };
  for (const row of data.issue_updates || []) {
    if (!issues.has(row.issue_id) || !text(row.id) || updates.has(row.id) || eventDay(row.date, timezone) !== day) continue;
    updates.add(row.id);
    const event = { source: 'update', sourceId: row.id, at: row.date, before: '', after: text(row.status_after) };
    push(row.issue_id, { ...event, kind: 'updated' });
    if (row.status_after === '处理中') push(row.issue_id, { ...event, kind: 'started' });
  }
  for (const row of data.journal || []) {
    if (!issues.has(row.issue_id) || !text(row.id) || transitions.has(row.id) ||
        typeof row.before !== 'string' || typeof row.after !== 'string' || !row.before || !row.after ||
        row.before === row.after || eventDay(row.time, timezone) !== day) continue;
    transitions.add(row.id);
    let kind = 'changed';
    if (row.before === '待处理' && row.after === '处理中') kind = 'started';
    else if (row.after === '已解决') kind = 'solved';
    else if (row.after === '已关闭') kind = 'closed';
    else if (['已解决', '已关闭'].includes(row.before) && !['已解决', '已关闭', '已作废'].includes(row.after)) kind = 'reopened';
    push(row.issue_id, { kind, source: 'journal', sourceId: row.id, at: row.time, before: row.before, after: row.after });
  }
  // Exact event times order timed records. Most existing entries contain only
  // a business date; preserve a stable registration order within that cohort
  // instead of borrowing an older progress note's date or inventing a time.
  const rows = [...events].map(([issueId, changes]) => ({
    row: issueRow(data, issues.get(issueId), day, timezone, changes), order: order.get(issueId),
    instant: Math.max(-Infinity, ...changes.filter(event => !validDate(event.at)).map(event => Date.parse(event.at)).filter(Number.isFinite)),
  })).sort((a, b) => b.instant - a.instant || b.order - a.order).map(item => item.row);
  return { basis: 'registered-business-day', counts: {
    ...Object.fromEntries(activityKinds.map(kind => [kind, sets[kind].size])),
    updates: updates.size, transitions: transitions.size, issues: events.size,
  }, ...Object.fromEntries(activityKinds.map(kind => [kind + 'IssueIds', [...sets[kind]]])),
  rows };
}

function taskLabel(data, task, day) {
  return { taskId: task.task_id, wbs: String(task.wbs || ''), name: text(task.name) || task.task_id,
    ownerName: text((data.members || []).find(member => member.member_id === task.owner_id)?.name) || text(task.owner_name) || '待分配',
    status: currentTaskStatus(task, data, day) || '未标注状态',
    plannedFinish: dateOrNull(task.planned_finish), forecastFinish: dateOrNull(task.forecast_finish) };
}

function activeImpacts(data, day) {
  const executable = new Set((data.tasks || []).filter(task => isExecutablePlanTask(task, data.tasks)).map(task => task.task_id));
  const issues = new Map((data.issues || []).map(issue => [issue.issue_id, issue]));
  const holds = new Set(progressHolds(data, undefined, day).map(link => link.link_id));
  return (data.links || []).filter(link => text(link.link_id) && link.source_type === 'issues' && link.target_type === 'tasks' &&
    executable.has(link.target_id) && issues.has(link.source_id) &&
    (link.relation === PROGRESS_HOLD ? holds.has(link.link_id)
      : link.relation === '阻隔' && link.status === '有效' && (!link.effective_date || link.effective_date <= day) &&
        issues.get(link.source_id).status !== '已作废'));
}

function makeBlockers(data, day, timezone, impacts) {
  const grouped = new Map();
  for (const link of impacts) {
    if (!grouped.has(link.source_id)) grouped.set(link.source_id, []);
    grouped.get(link.source_id).push(link);
  }
  return {
    blockedTaskIds: unique(impacts.filter(link => link.relation === '阻隔').map(link => link.target_id)),
    reviewTaskIds: unique(impacts.filter(link => link.relation === PROGRESS_HOLD).map(link => link.target_id)),
    issueIds: [...grouped.keys()],
    rows: [...grouped].map(([issueId, links]) => {
      const taskIds = unique(links.map(link => link.target_id));
      const issue = data.issues.find(row => row.issue_id === issueId);
      const hasBlocker = links.some(link => link.relation === '阻隔'), hasHold = links.some(link => link.relation === PROGRESS_HOLD);
      const rules = [];
      if (hasBlocker) rules.push('核对阻隔已消除，单独登记解除日期和实际依据');
      if (hasHold) rules.push('问题关闭或作废后，由实施人员或项目经理登记复核日期与依据，确认恢复进度');
      return { ...issueRow(data, issue, day, timezone), taskIds,
        tasks: taskIds.map(taskId => taskLabel(data, data.tasks.find(task => task.task_id === taskId), day)),
        links: links.map(link => ({ linkId: link.link_id, taskId: link.target_id, relation: link.relation,
          description: excerpt(link.description, 800), effectiveDate: dateOrNull(link.effective_date) })),
        releaseCriteria: rules.join('；') };
    }),
  };
}

function makeRectification(data, day, comparison, impacts) {
  const config = readRectificationGroups(data), byTask = new Map(comparison.rows.map(row => [row.taskId, row]));
  const groups = config.groups.map(group => {
    const rows = group.taskIds.map(taskId => {
      const task = (data.tasks || []).find(row => row.task_id === taskId), applicable = isExecutablePlanTask(task, data.tasks);
      const source = byTask.get(taskId), links = impacts.filter(link => link.target_id === taskId);
      const label = task ? taskLabel(data, task, day) : { taskId, wbs: '', name: taskId, ownerName: '待分配', status: '任务不存在', plannedFinish: null, forecastFinish: null };
      const quantityTask = task?.measure === '数量';
      let actual = null, target = quantityTask && Number.isFinite(task.planned_quantity) && task.planned_quantity > 0 ? task.planned_quantity : null;
      let quantityError = applicable ? null : '原选择不是有效的可执行任务，需核对专项配置';
      if (quantityTask && applicable) {
        try {
          const events = (data.quantities || []).filter(event => event.task_id === taskId && event.record_kind === '实际执行' && validDate(event.business_date) && event.business_date <= day);
          if (events.some(event => event.quantity != null && event.unit !== task.unit)) fail('执行记录与任务单位不一致');
          actual = quantityState(task, events, data.tests || []).completed;
          if (!Number.isFinite(actual)) fail('执行数量无效');
        } catch (error) { actual = null; quantityError = error.message; }
      }
      const held = links.some(link => link.relation === PROGRESS_HOLD);
      return { ...label, status: applicable ? label.status : '配置待核对', completed: !!(applicable && currentTaskFinish(task, data, day)),
        plannedDue: !!(applicable && validDate(task.planned_finish) && task.planned_finish <= day),
        quantityTask, unit: String(task?.unit || ''), actual, target,
        todayActual: source && !source.readOnly ? source.actual : null,
        todayPlanned: source && !source.readOnly ? source.planned : null, quantityError,
        blocked: links.some(link => link.relation === '阻隔'), review: held,
        issueIds: unique(links.map(link => link.source_id)) };
    });
    const completed = rows.filter(row => row.completed).length;
    return { ...group, total: rows.length, completed, plannedDue: rows.filter(row => row.plannedDue).length,
      blocked: rows.filter(row => row.blocked).length, review: rows.filter(row => row.review).length,
      ratio: config.errors.length || !rows.length ? null : completed / rows.length, rows };
  });
  return { configured: (data.custom_fields || []).some(fieldRow), errors: config.errors, groups };
}

/** Current-record summary. Persist the returned section when archiving; never
 * invoke this function to refill a missing section in a historical report. */
export function dailyOperations(data, day = projectBusinessDay(data), { snapshot } = {}) {
  if (!validDate(day)) fail('日报业务日期无效');
  const current = snapshot || numericSnapshot(data);
  if (current?.date !== day) fail('日报快照日期与业务日期不一致');
  const timezone = projectTimezone(data), comparison = dailyPlanProgress(data, day);
  const next = new Map(dailyNextWork(data, day).rows.map(row => [row.taskId, row]));
  const impacts = activeImpacts(data, day);
  const confirmedTasks = (data.tasks || []).filter(task => isExecutablePlanTask(task, data.tasks) &&
    task.status === '已完成' && task.actual_finish === day).map(task => {
    const { taskId, wbs, name, ownerName } = taskLabel(data, task, day);
    return { taskId, wbs, name, ownerName };
  });
  const shortfalls = comparison.rows.filter(row => !row.readOnly && row.planned > 0 && row.actual !== null && row.actual < row.planned)
    .map(row => {
      const links = impacts.filter(link => link.target_id === row.taskId), following = next.get(row.taskId);
      const blockers = links.filter(link => link.relation === '阻隔'), reviews = links.filter(link => link.relation === PROGRESS_HOLD);
      const reasons = [];
      if (blockers.length) reasons.push('存在已登记的有效阻隔');
      if (reviews.length) reasons.push('完成条件待复核');
      return { taskId: row.taskId, wbs: String(row.wbs || ''), name: row.name, ownerName: row.ownerName, unit: row.unit,
        planned: row.planned, actual: row.actual, gap: Number((row.planned - row.actual).toFixed(8)),
        hasActivity: row.hasActivity, status: row.status, reasons, issueIds: unique(links.map(link => link.source_id)),
        blockerLinkIds: blockers.map(link => link.link_id), reviewLinkIds: reviews.map(link => link.link_id),
        nextDate: following?.nextDate || null, nextQuantity: following?.nextQuantity ?? null };
    });
  return { version: DAILY_OPERATIONS_VERSION, date: day, timezone, baseline: makeBaseline(data, day, current),
    today: { isFuture: comparison.isFuture, summary: { ...comparison.summary }, confirmedCount: confirmedTasks.length, confirmedTasks, shortfalls },
    issueActivity: makeIssueActivity(data, day, timezone), rectification: makeRectification(data, day, comparison, impacts),
    blockers: makeBlockers(data, day, timezone, impacts) };
}

const strings = (row, keys) => !!row && keys.every(key => typeof row[key] === 'string');
const stringList = value => Array.isArray(value) && value.every(item => typeof item === 'string');
const idList = value => stringList(value) && value.every(value => value.trim()) && new Set(value).size === value.length;
const amount = value => value === null || Number.isFinite(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const nullableDate = value => value === null || validDate(value);
const nullableString = value => value === null || typeof value === 'string';
const sameIds = (left, right) => idList(left) && idList(right) && left.length === right.length && left.every(id => right.includes(id));
const validTaskLabel = row => strings(row, ['taskId', 'wbs', 'name', 'ownerName', 'status']) && text(row.taskId) &&
  nullableDate(row.plannedFinish) && nullableDate(row.forecastFinish);
function validIssueRow(row) {
  return strings(row, ['issueId', 'title', 'status', 'severity', 'ownerId', 'ownerName', 'latestProgress', 'progressAuthor',
    'nextAction', 'nextOwnerId', 'nextOwnerName', 'evidence']) && text(row.issueId) &&
    ['progressDate', 'followUpDate', 'expectedReleaseDate'].every(key => nullableDate(row[key])) && nullableString(row.sourceUpdateId) &&
    ['update', 'issue', 'none'].includes(row.actionSource) && Array.isArray(row.events) && row.events.every(event =>
      strings(event, ['sourceId', 'at', 'before', 'after']) && text(event.sourceId) &&
      ['update', 'journal'].includes(event.source) && [...activityKinds, 'changed'].includes(event.kind));
}

// Strictly read frozen data only. Validate nested UI data before exposing it;
// missing or damaged legacy sections stay unavailable instead of being rebuilt.
export function readArchivedDailyOperations(report) {
  const saved = report?.dailyOperations;
  if (!saved || saved.version !== DAILY_OPERATIONS_VERSION || !validDate(saved.date) ||
      (report.date || report.payload?.date) !== saved.date || !text(saved.timezone)) return null;
  const { baseline, today, issueActivity: activity, rectification, blockers } = saved;
  if (!baseline || !['available', 'missing'].includes(baseline.status) || baseline.date !== previousDate(saved.date) ||
      !nullableString(baseline.reportId) || !(baseline.revision === null || count(baseline.revision) && baseline.revision > 0) ||
      !['planVersionChanged', 'calendarVersionChanged'].every(key => baseline[key] === null || typeof baseline[key] === 'boolean') ||
      !Array.isArray(baseline.metrics) || baseline.metrics.length !== metricDefinitions.length ||
      !baseline.metrics.every((row, index) => strings(row, ['key', 'label', 'unit']) && row.key === metricDefinitions[index][0] &&
        ['previous', 'current'].every(key => row[key] === null || count(row[key])) && amount(row.delta) &&
        row.delta === (row.previous === null || row.current === null ? null : row.current - row.previous))) return null;
  if (baseline.status === 'missing' && (baseline.reportId !== null || baseline.revision !== null ||
      baseline.metrics.some(row => row.previous !== null))) return null;
  if (baseline.status === 'available' && (!text(baseline.reportId) || !baseline.revision)) return null;
  if (!today || typeof today.isFuture !== 'boolean' || !today.summary || !['planned', 'achieved', 'pending', 'unplanned'].every(key => count(today.summary[key])) ||
      (today.isFuture ? today.summary.achieved !== 0 || today.summary.pending !== 0
        : today.summary.planned !== today.summary.achieved + today.summary.pending) ||
      !Array.isArray(today.confirmedTasks) || today.confirmedCount !== today.confirmedTasks.length ||
      !today.confirmedTasks.every(row => strings(row, ['taskId', 'wbs', 'name', 'ownerName']) && text(row.taskId)) ||
      !idList(today.confirmedTasks.map(row => row.taskId)) ||
      !Array.isArray(today.shortfalls) || !today.shortfalls.every(row => strings(row, ['taskId', 'wbs', 'name', 'ownerName', 'unit', 'status']) &&
        text(row.taskId) && Number.isFinite(row.planned) && row.planned > 0 && Number.isFinite(row.actual) && row.actual < row.planned &&
        Number.isFinite(row.gap) && row.gap > 0 && row.gap === Number((row.planned - row.actual).toFixed(8)) &&
        typeof row.hasActivity === 'boolean' && stringList(row.reasons) &&
        ['issueIds', 'blockerLinkIds', 'reviewLinkIds'].every(key => idList(row[key])) && nullableDate(row.nextDate) && amount(row.nextQuantity))) return null;
  if (today.summary.pending !== today.shortfalls.length || !idList(today.shortfalls.map(row => row.taskId))) return null;
  if (!activity || activity.basis !== 'registered-business-day' || !activity.counts ||
      !['updated', 'started', 'solved', 'closed', 'reopened', 'updates', 'transitions', 'issues'].every(key => count(activity.counts[key])) ||
      !activityKinds.every(kind => idList(activity[kind + 'IssueIds']) && activity.counts[kind] === activity[kind + 'IssueIds'].length) ||
      !Array.isArray(activity.rows) || activity.counts.issues !== activity.rows.length || !activity.rows.every(validIssueRow) ||
      !idList(activity.rows.map(row => row.issueId)) ||
      !activityKinds.every(kind => sameIds(activity[kind + 'IssueIds'], activity.rows.filter(row => row.events.some(event => event.kind === kind)).map(row => row.issueId)))) return null;
  const activityEvents = activity.rows.flatMap(row => row.events);
  if (activity.counts.updates !== unique(activityEvents.filter(event => event.source === 'update').map(event => event.sourceId)).length ||
      activity.counts.transitions !== unique(activityEvents.filter(event => event.source === 'journal').map(event => event.sourceId)).length) return null;
  if (!rectification || typeof rectification.configured !== 'boolean' || !stringList(rectification.errors) || !Array.isArray(rectification.groups) ||
      !rectification.groups.every(group => strings(group, ['id', 'name']) && text(group.id) && text(group.name) && idList(group.taskIds) &&
        ['total', 'completed', 'plannedDue', 'blocked', 'review'].every(key => count(group[key])) &&
        Array.isArray(group.rows) && group.rows.length === group.total && group.taskIds.length === group.total &&
        (group.ratio === null || Number.isFinite(group.ratio) && group.ratio >= 0 && group.ratio <= 1) &&
        sameIds(group.taskIds, group.rows.map(row => row?.taskId)) &&
        group.rows.every(row => validTaskLabel(row) && group.taskIds.includes(row.taskId) &&
          ['completed', 'plannedDue', 'quantityTask', 'blocked', 'review'].every(key => typeof row[key] === 'boolean') &&
          typeof row.unit === 'string' && ['actual', 'target', 'todayActual', 'todayPlanned'].every(key => amount(row[key])) &&
          nullableString(row.quantityError) && idList(row.issueIds)))) return null;
  if (!idList(rectification.groups.map(group => group.id)) ||
      rectification.groups.some(group => ['completed', 'plannedDue', 'blocked', 'review'].some(key =>
        group[key] !== group.rows.filter(row => row[key]).length) ||
        group.ratio !== (rectification.errors.length || !group.total ? null : group.completed / group.total))) return null;
  if (!blockers || !['blockedTaskIds', 'reviewTaskIds', 'issueIds'].every(key => idList(blockers[key])) ||
      !Array.isArray(blockers.rows) || !blockers.rows.every(row => validIssueRow(row) && idList(row.taskIds) &&
        Array.isArray(row.tasks) && row.tasks.every(validTaskLabel) && sameIds(row.taskIds, row.tasks.map(task => task.taskId)) &&
        typeof row.releaseCriteria === 'string' &&
        Array.isArray(row.links) && row.links.length > 0 && row.links.every(link => strings(link, ['linkId', 'taskId', 'description']) &&
          text(link.linkId) && row.taskIds.includes(link.taskId) && ['阻隔', PROGRESS_HOLD].includes(link.relation) && nullableDate(link.effectiveDate)))) return null;
  const frozenLinks = blockers.rows.flatMap(row => row.links);
  if (!sameIds(blockers.issueIds, blockers.rows.map(row => row.issueId)) ||
      !idList(frozenLinks.map(link => link.linkId)) ||
      !sameIds(blockers.blockedTaskIds, unique(frozenLinks.filter(link => link.relation === '阻隔').map(link => link.taskId))) ||
      !sameIds(blockers.reviewTaskIds, unique(frozenLinks.filter(link => link.relation === PROGRESS_HOLD).map(link => link.taskId)))) return null;
  return saved;
}

export function operationIssueSelection(summary, label, issueIds, { archived = false } = {}) {
  return { dailyIssueDrilldown: { date: summary.date, range: 'all', dimension: '', key: '', label: text(label),
    issueIds: ids(issueIds || []), archived: Boolean(archived) } };
}
export function operationTaskSelection(summary, label, taskIds, { archived = false } = {}) {
  return { dailyNextFilter: { date: summary.date, label: text(label), taskIds: ids(taskIds || []), archived: Boolean(archived) } };
}
