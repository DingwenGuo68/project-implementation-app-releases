import { localBusinessDate, validDate } from '../data-model/engineering/rules.mjs';
import { overdue } from './domain.mjs';
import { normalizeIssueCategory } from './issue-categories.mjs';
import { projectBusinessDay, projectTimezone } from './project-time.mjs';

const VERSION = 'daily-issue-focus.v1';
const text = value => String(value ?? '').trim();
export const DAILY_ISSUE_DIMENSIONS = { status: '状态', category: '故障类别', severity: '故障等级', owner: '责任人' };
export const DAILY_ISSUE_RANGES = { all: '全部相关', activity: '当天活动', open: '未关闭' };
const legacyDimensions = ['status', 'category', 'owner'];
const terminalStatuses = new Set(['已关闭', '已作废']);
const statusOrder = { '待处理': 0, '处理中': 1, '待关闭': 2, '已关闭': 3, '已作废': 4 };
const dateEvents = [
  ['occurred_at', 'occurred', '发生'],
  ['reported_at', 'reported', '报障'],
  ['discovered_at', 'discovered', '发现'],
  ['registered_at', 'registered', '登记'],
  ['resolved_at', 'resolved', '解决'],
  ['closed_at', 'closed', '关闭'],
];

function eventDay(value, timezone) {
  if (validDate(value)) return value;
  if (typeof value !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) return '';
  return localBusinessDate(value, timezone);
}

function stateGroup(status) {
  if (status === '已解决') return '待关闭';
  if (terminalStatuses.has(status) || status === '待处理') return status;
  return status === '未标注状态' ? '待处理' : '处理中';
}

function summarize(rows) {
  const counts = {
    total: rows.length,
    open: rows.filter(row => row.isOpen).length,
    activity: rows.filter(row => row.hasActivity).length,
    overdue: rows.filter(row => row.overdue === true).length,
    unassigned: rows.filter(row => row.unassigned).length,
  };
  const distributions = {};
  for (const dimension of Object.keys(DAILY_ISSUE_DIMENSIONS)) {
    const groups = new Map();
    for (const row of rows) {
      const label = dimension === 'owner' ? row.ownerName : row[dimension];
      const key = dimension === 'owner' ? row.ownerKey : label;
      const group = groups.get(key) || { key, label, count: 0 };
      group.count++;
      groups.set(key, group);
    }
    const values = [...groups.values()];
    if (dimension === 'owner') {
      const labelCounts = new Map();
      for (const group of values) labelCounts.set(group.label, (labelCounts.get(group.label) || 0) + 1);
      for (const group of values) {
        if (labelCounts.get(group.label) > 1) {
          group.label = `${group.label} · ${group.key.replace(/^(member|name):/, '')}`;
        }
      }
    }
    distributions[dimension] = values.map(group => ({ ...group, ratio: group.count / counts.total }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'));
  }
  return { counts, distributions };
}

export function dailyIssueFocus(data, day = projectBusinessDay(data)) {
  const timezone = projectTimezone(data);
  const rows = [];
  if (!validDate(day)) return { version: VERSION, date: day, timezone, rows, ...summarize(rows) };
  const members = new Map((data.members || []).map(member => [member.member_id, member]));
  const updates = new Map();
  for (const update of data.issue_updates || []) {
    const list = updates.get(update.issue_id) || [];
    list.push(update);
    updates.set(update.issue_id, list);
  }
  for (const issue of data.issues || []) {
    const issueUpdates = updates.get(issue.issue_id) || [];
    const datedEvents = dateEvents.map(([field, type, label]) => ({
      type, label, at: issue[field], day: eventDay(issue[field], timezone),
    }));
    const datedUpdates = issueUpdates.map(update => ({ update, day: eventDay(update.date, timezone) }));
    const knownDates = [...datedEvents.map(event => event.day), ...datedUpdates.map(item => item.day)].filter(Boolean);
    if (knownDates.length && knownDates.every(date => date > day)) continue;
    const events = datedEvents.filter(event => event.day === day)
      .map(({ type, label, at }) => ({ type, label, at }));
    const todayUpdates = datedUpdates.filter(item => item.day === day);
    if (todayUpdates.length) events.push({ type: 'progress', label: '处理进展', at: day, count: todayUpdates.length });
    const status = text(issue.status) || '未标注状态';
    const isOpen = !terminalStatuses.has(status);
    if (!isOpen && !events.length) continue;
    const ownerId = text(issue.owner_id);
    const owner = text(members.get(ownerId)?.name) || text(issue.owner_name);
    const ownerName = owner || '待分配';
    let isOverdue = null, overdueError;
    try {
      if (eventDay(issue.occurred_at, timezone)) isOverdue = overdue(issue, data, day);
      else overdueError = '发生时间或时限待核对';
    }
    catch { overdueError = '发生时间或时限待核对'; }
    const latestUpdate = datedUpdates.filter(item => item.day && item.day <= day)
      .sort((a, b) => a.day.localeCompare(b.day)).at(-1)?.update;
    rows.push({
      issueId: text(issue.issue_id),
      title: text(issue.title) || text(issue.description) || '未命名问题',
      severity: text(issue.severity) || '未标注等级',
      status,
      statusGroup: stateGroup(status),
      ownerId,
      ownerName,
      ownerKey: !owner ? 'unassigned' : ownerId ? `member:${ownerId}` : `name:${owner}`,
      unassigned: !owner,
      category: normalizeIssueCategory(issue.issue_type) || '未分类',
      isOpen,
      hasActivity: events.length > 0,
      dateUnknown: knownDates.length === 0,
      events,
      overdue: isOverdue,
      ...(overdueError ? { overdueError } : {}),
      nextAction: text(latestUpdate?.next_action) || text(issue.next_action),
      latestProgress: text(latestUpdate?.note),
      expectedRelease: text(latestUpdate?.follow_up) || text(issue.expected_release),
    });
  }
  rows.sort((a, b) => statusOrder[a.statusGroup] - statusOrder[b.statusGroup] ||
    Number(b.overdue === true) - Number(a.overdue === true) ||
    a.severity.localeCompare(b.severity, 'zh-CN', { numeric: true }) ||
    a.issueId.localeCompare(b.issueId, 'zh-CN', { numeric: true }));
  return { version: VERSION, date: day, timezone, rows, ...summarize(rows) };
}

export function filterDailyIssueFocus(summary, filter = 'all') {
  if (!summary) return null;
  const rows = summary.rows.filter(row => filter === 'activity' ? row.hasActivity : filter === 'open' ? row.isOpen : true);
  return { ...summary, rows, ...summarize(rows) };
}

// Drilldowns retain the clicked cohort, so a later status/owner edit does not
// silently replace the issues represented by a live chart or a frozen report.
export function dailyIssueDrilldown(summary, range = 'all', dimension = '', key = '', { archived = false } = {}) {
  const scopedRange = Object.hasOwn(DAILY_ISSUE_RANGES, range) ? range : 'all';
  const view = filterDailyIssueFocus(summary, scopedRange);
  if (!view) return null;
  const hasDimension = Object.hasOwn(DAILY_ISSUE_DIMENSIONS, dimension);
  const group = hasDimension ? view.distributions[dimension].find(item => item.key === key) : null;
  const rows = dimension ? hasDimension && group
    ? view.rows.filter(row => (dimension === 'owner' ? row.ownerKey : row[dimension]) === key)
    : [] : view.rows;
  return {
    date: view.date, range: scopedRange, dimension: hasDimension ? dimension : '',
    key: dimension ? text(key) : '', label: dimension ? group?.label || '未匹配分组' : DAILY_ISSUE_RANGES[scopedRange],
    issueIds: [...new Set(rows.map(row => row.issueId))], archived: Boolean(archived),
  };
}

export function readDailyIssueDrilldown(value) {
  if (value == null) return null;
  return {
    date: validDate(value?.date) ? value.date : '',
    range: Object.hasOwn(DAILY_ISSUE_RANGES, value?.range) ? value.range : 'all',
    dimension: Object.hasOwn(DAILY_ISSUE_DIMENSIONS, value?.dimension) ? value.dimension : '',
    key: text(value?.key), label: text(value?.label) || '日报所选问题',
    issueIds: [...new Set((Array.isArray(value?.issueIds) ? value.issueIds : [])
      .filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()))],
    archived: value?.archived === true,
  };
}

export function resolveDailyIssueDrilldown(value, issues) {
  const filter = readDailyIssueDrilldown(value);
  if (!filter) return null;
  const ids = new Set(filter.issueIds), available = new Set(issues.map(issue => issue.issue_id));
  return {
    filter,
    rows: issues.filter(issue => ids.has(issue.issue_id)),
    missingIds: filter.issueIds.filter(id => !available.has(id)),
  };
}

export function dailyIssueDistributionPage(view, dimension = 'status', page = 0, pageSize = 6) {
  const groups = view?.distributions?.[dimension] || [];
  const size = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : 6;
  const pages = Math.max(1, Math.ceil(groups.length / size));
  const current = Math.min(pages - 1, Math.max(0, Number.isSafeInteger(page) ? page : 0));
  return { groups: groups.slice(current * size, (current + 1) * size), page: current, pages, total: groups.length };
}

export function readArchivedDailyIssueFocus(report) {
  const saved = report?.dailyIssues;
  const reportDate = report?.date || report?.payload?.date;
  if (!saved || saved.version !== VERSION || !validDate(saved.date) ||
      (reportDate && reportDate !== saved.date) || typeof saved.timezone !== 'string' ||
      !Array.isArray(saved.rows) || !saved.counts || !saved.distributions) return null;
  const validRows = saved.rows.every(row => row &&
    ['issueId', 'title', 'severity', 'status', 'statusGroup', 'ownerId', 'ownerName', 'ownerKey',
      'category', 'nextAction', 'latestProgress', 'expectedRelease'].every(key => typeof row[key] === 'string') &&
    row.issueId && Object.hasOwn(statusOrder, row.statusGroup) &&
    ['unassigned', 'isOpen', 'hasActivity', 'dateUnknown'].every(key => typeof row[key] === 'boolean') &&
    (row.overdue === null || typeof row.overdue === 'boolean') &&
    (row.overdueError === undefined || typeof row.overdueError === 'string') &&
    Array.isArray(row.events) && row.events.every(event => event &&
      ['type', 'label', 'at'].every(key => typeof event[key] === 'string') &&
      (event.count === undefined || Number.isSafeInteger(event.count) && event.count > 0)));
  if (!validRows || new Set(saved.rows.map(row => row.issueId)).size !== saved.rows.length) return null;
  const expected = summarize(saved.rows);
  const validCounts = Object.keys(expected.counts).every(key => saved.counts[key] === expected.counts[key]);
  // v1 originally stored three dimensions. Severity can be derived from its
  // frozen rows without rewriting the snapshot; when present, validate it too.
  const storedDimensions = [...legacyDimensions, ...(Object.hasOwn(saved.distributions, 'severity') ? ['severity'] : [])];
  const validDistributions = storedDimensions.every(key =>
    Array.isArray(saved.distributions[key]) && saved.distributions[key].length === expected.distributions[key].length &&
    expected.distributions[key].every(group => saved.distributions[key].some(item => item &&
      item.key === group.key && item.label === group.label && item.count === group.count && item.ratio === group.ratio)));
  return validCounts && validDistributions ? saved : null;
}
