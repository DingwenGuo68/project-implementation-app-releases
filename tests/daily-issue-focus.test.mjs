import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dailyIssueFocus, filterDailyIssueFocus, readArchivedDailyIssueFocus,
  dailyIssueDrilldown, readDailyIssueDrilldown, resolveDailyIssueDrilldown, dailyIssueDistributionPage,
} from '../src/daily-issue-focus.mjs';
import { overdue } from '../src/domain.mjs';

const day = '2026-09-28';
function fixture() {
  return {
    workspace_kind: 'demo', project: { timezone: 'Europe/Amsterdam', p1_days: 2, p2_days: 5 },
    calendar: [], members: [{ member_id: 'M1', name: '李工' }], issues: [], issue_updates: [],
  };
}
function issue(data, id, extra = {}) {
  const row = { issue_id: id, title: `问题 ${id}`, status: '处理中', severity: 'P1',
    issue_type: 'WMS', owner_id: 'M1', owner_name: '李工', occurred_at: '2026-09-21',
    registered_at: '2026-09-21', ...extra };
  data.issues.push(row);
  return row;
}
const ids = view => view.rows.map(row => row.issueId).sort();

test('related issues retain solved and waiting statuses until closure and include current-day terminal activity', () => {
  const data = fixture();
  issue(data, 'SOLVED', { status: '已解决', resolved_at: '2026-09-27' });
  issue(data, 'WAIT', { status: '待回复' });
  issue(data, 'PENDING', { status: '待处理' });
  issue(data, 'CLOSED-TODAY', { status: '已关闭', closed_at: day });
  issue(data, 'CLOSED-OLD', { status: '已关闭', closed_at: '2026-09-27' });
  issue(data, 'VOID-ACTIVE', { status: '已作废' });
  issue(data, 'VOID-OLD', { status: '已作废' });
  data.issue_updates.push({ issue_id: 'VOID-ACTIVE', date: day, note: '更正作废说明' });
  const result = dailyIssueFocus(data, day);
  assert.deepEqual(ids(result), ['CLOSED-TODAY', 'PENDING', 'SOLVED', 'VOID-ACTIVE', 'WAIT']);
  assert.equal(result.counts.open, 3);
  assert.equal(result.counts.activity, 2);
  assert.equal(result.rows[0].issueId, 'PENDING');
  const solved = result.rows.find(row => row.issueId === 'SOLVED');
  const waiting = result.rows.find(row => row.issueId === 'WAIT');
  assert.equal(solved.isOpen, true);
  assert.equal(solved.statusGroup, '待关闭');
  assert.equal(solved.overdue, false);
  assert.equal(waiting.status, '待回复');
  assert.equal(waiting.isOpen, true);
  assert.equal(waiting.overdue, overdue(data.issues[1], data, day));
  assert.equal(waiting.overdue, true);
});

test('business-day events use the project timezone and retain date-only legacy records', () => {
  const data = fixture();
  issue(data, 'BOUNDARY', { occurred_at: '2026-09-27T22:05:00Z', reported_at: '2026-09-27T22:10:00Z',
    discovered_at: '2026-09-28T23:10:00+02:00', registered_at: '2026-09-28T22:10:00Z' });
  issue(data, 'LEGACY', { occurred_at: day, registered_at: day });
  data.issue_updates.push(
    { issue_id: 'BOUNDARY', date: '2026-09-27', note: '昨日进展', next_action: '昨日下一步' },
    { issue_id: 'BOUNDARY', date: day, note: '今日进展一', next_action: '今天先复测' },
    { issue_id: 'BOUNDARY', date: day, note: '今日进展二', next_action: '等待确认', follow_up: '2026-09-29' },
    { issue_id: 'BOUNDARY', date: '2026-09-29', note: '未来进展', next_action: '不能提前展示' },
  );
  const result = dailyIssueFocus(data, day);
  const boundary = result.rows.find(row => row.issueId === 'BOUNDARY');
  assert.deepEqual(boundary.events.map(event => event.type), ['occurred', 'reported', 'discovered', 'progress']);
  assert.equal(boundary.events.at(-1).count, 2);
  assert.equal(boundary.nextAction, '等待确认');
  assert.equal(boundary.latestProgress, '今日进展二');
  assert.equal(boundary.expectedRelease, '2026-09-29');
  assert.deepEqual(result.rows.find(row => row.issueId === 'LEGACY').events.map(event => event.type), ['occurred', 'registered']);
  assert.equal(result.counts.activity, 2);
  assert.equal(result.timezone, 'Europe/Amsterdam');
});

test('only-future issues are excluded while undated open records are explicit and do not invent activity', () => {
  const data = fixture();
  issue(data, 'FUTURE', { occurred_at: '2026-09-28T22:10:00Z', registered_at: '2026-09-29' });
  issue(data, 'UNKNOWN', { occurred_at: '', registered_at: '', reported_at: 'invalid' });
  issue(data, 'KNOWN-BY-UPDATE', { occurred_at: '', registered_at: '' });
  data.issue_updates.push({ issue_id: 'KNOWN-BY-UPDATE', date: '2026-09-27', note: '已有记录' });
  const result = dailyIssueFocus(data, day);
  assert.deepEqual(ids(result), ['KNOWN-BY-UPDATE', 'UNKNOWN']);
  const unknown = result.rows.find(row => row.issueId === 'UNKNOWN');
  assert.equal(unknown.dateUnknown, true);
  assert.equal(unknown.hasActivity, false);
  assert.equal(unknown.overdue, null);
  assert.equal(unknown.overdueError, '发生时间或时限待核对');
  assert.equal(result.rows.find(row => row.issueId === 'KNOWN-BY-UPDATE').dateUnknown, false);
  assert.equal(result.rows.find(row => row.issueId === 'KNOWN-BY-UPDATE').overdue, null);
  assert.equal(result.rows.find(row => row.issueId === 'KNOWN-BY-UPDATE').overdueError, '发生时间或时限待核对');
});

test('every distribution uses the selected issue set with explicit missing category and owner buckets', () => {
  const data = fixture();
  issue(data, 'OPEN-TODAY', { registered_at: day, owner_id: '', owner_name: '', issue_type: '  ' });
  issue(data, 'OPEN-OLD', { status: '已解决' });
  issue(data, 'CLOSED-TODAY', { status: '已关闭', closed_at: day, issue_type: ' wms ' });
  issue(data, 'MISSING-MEMBER', { owner_id: 'REMOVED', owner_name: '' });
  const result = dailyIssueFocus(data, day);
  for (const [filter, expected] of [['all', 4], ['activity', 2], ['open', 3]]) {
    const view = filterDailyIssueFocus(result, filter);
    assert.equal(view.counts.total, expected);
    for (const distribution of Object.values(view.distributions)) {
      assert.equal(distribution.reduce((sum, group) => sum + group.count, 0), expected);
      assert.ok(Math.abs(distribution.reduce((sum, group) => sum + group.ratio, 0) - 1) < 1e-12);
    }
  }
  assert.equal(result.distributions.category.find(group => group.label === '未分类').count, 1);
  assert.equal(result.distributions.category.find(group => group.label === 'WMS').count, 3);
  assert.equal(result.distributions.owner.find(group => group.label === '待分配').count, 2);
  assert.equal(result.counts.unassigned, 2);
  assert.equal(result.counts.total, 4);
});

test('distinct members with the same name remain distinct and both labels are unambiguous', () => {
  const data = fixture();
  data.members.push({ member_id: 'M2', name: '李工' });
  issue(data, 'ONE');
  issue(data, 'TWO', { owner_id: 'M2' });
  const result = dailyIssueFocus(data, day);
  assert.deepEqual(result.distributions.owner.map(group => group.label).sort(), ['李工 · M1', '李工 · M2']);
  assert.equal(result.distributions.owner.length, 2);
  assert.equal(result.distributions.owner.every(group => group.count === 1), true);
});

test('archived rows freeze source fields and filtering never refreshes from live issues', () => {
  const data = fixture();
  issue(data, 'I1', { registered_at: day, next_action: '复测', expected_release: '2026-09-29' });
  data.issue_updates.push({ issue_id: 'I1', date: day, note: '确认根因', next_action: '更换线缆' });
  const before = structuredClone(data), result = dailyIssueFocus(data, day);
  assert.deepEqual(data, before);
  const saved = JSON.parse(JSON.stringify(result));
  data.issues[0].title = '后来名称';
  data.issues[0].status = '已关闭';
  data.issues[0].issue_type = 'CMS';
  data.members[0].name = '后来责任人';
  data.issue_updates[0].note = '后来进展';
  data.issue_updates[0].next_action = '后来行动';
  data.issues = [];
  assert.deepEqual(result, saved);
  const view = filterDailyIssueFocus(saved, 'open');
  assert.equal(view.rows[0].title, '问题 I1');
  assert.equal(view.rows[0].ownerName, '李工');
  assert.equal(view.rows[0].status, '处理中');
  assert.equal(view.rows[0].latestProgress, '确认根因');
  assert.equal(view.rows[0].nextAction, '更换线缆');
  assert.deepEqual(result, saved);
});

test('empty and legacy summaries preserve zero and unavailable as separate states', () => {
  const result = dailyIssueFocus(fixture(), day);
  assert.deepEqual(result.counts, { total: 0, open: 0, activity: 0, overdue: 0, unassigned: 0 });
  assert.deepEqual(result.distributions, { status: [], category: [], severity: [], owner: [] });
  assert.deepEqual(filterDailyIssueFocus(result, 'activity').rows, []);
  assert.equal(filterDailyIssueFocus(null), null);
  assert.equal(filterDailyIssueFocus(undefined), null);
});

test('severity distribution preserves unknown grades and recalculates each selected scope', () => {
  const data = fixture();
  issue(data, 'P1', { registered_at: day });
  issue(data, 'P2', { severity: 'P2' });
  issue(data, 'UNKNOWN', { severity: '  ', registered_at: day });
  issue(data, 'CLOSED', { severity: 'P3', status: '已关闭', closed_at: day });
  const summary = dailyIssueFocus(data, day);
  assert.equal(summary.distributions.severity.find(group => group.key === '未标注等级').count, 1);
  const open = filterDailyIssueFocus(summary, 'open');
  assert.equal(open.distributions.severity.find(group => group.key === 'P2').ratio, 1 / 3);
  assert.equal(open.distributions.severity.some(group => group.key === 'P3'), false);
  const active = filterDailyIssueFocus(summary, 'activity');
  assert.equal(active.distributions.severity.some(group => group.key === 'P2'), false);
  assert.equal(active.distributions.severity.reduce((sum, group) => sum + group.count, 0), 3);
});

test('chart drilldowns match the exact dimension and scope, including distinct same-name members', () => {
  const data = fixture();
  data.members.push({ member_id: 'M2', name: '李工' });
  issue(data, 'ONE', { registered_at: day });
  issue(data, 'TWO', { owner_id: 'M2', severity: 'P2' });
  issue(data, 'CLOSED', { status: '已关闭', closed_at: day, owner_id: 'M2' });
  const summary = dailyIssueFocus(data, day);
  for (const range of ['all', 'open', 'activity']) {
    const view = filterDailyIssueFocus(summary, range);
    for (const [dimension, groups] of Object.entries(view.distributions)) {
      for (const group of groups) {
        const drilldown = dailyIssueDrilldown(summary, range, dimension, group.key);
        assert.equal(drilldown.issueIds.length, group.count);
        assert.equal(drilldown.label, group.label);
        assert.ok(view.rows.filter(row => drilldown.issueIds.includes(row.issueId)).every(row =>
          (dimension === 'owner' ? row.ownerKey : row[dimension]) === group.key));
      }
    }
  }
  assert.deepEqual(dailyIssueDrilldown(summary, 'open', 'owner', 'member:M2').issueIds, ['TWO']);
  assert.deepEqual(dailyIssueDrilldown(summary, 'activity', 'owner', 'member:M2').issueIds, ['CLOSED']);
  assert.deepEqual(new Set(dailyIssueDrilldown(summary, 'activity').issueIds), new Set(['ONE', 'CLOSED']));
  assert.deepEqual(dailyIssueDrilldown(summary, 'open', 'severity', 'P9').issueIds, []);
  assert.deepEqual(dailyIssueDrilldown(summary, 'all', 'invalid', '').issueIds, []);
});

test('archive drilldown uses frozen issue membership after current statuses, classes and owners change', () => {
  const data = fixture();
  issue(data, 'FIRST', { registered_at: day });
  const saved = JSON.parse(JSON.stringify(dailyIssueFocus(data, day)));
  const before = structuredClone(saved);
  data.issues[0].status = '已关闭';
  data.issues[0].severity = 'P2';
  data.issues[0].issue_type = 'CMS';
  data.issues[0].owner_id = 'M2';
  issue(data, 'LATER', { registered_at: day });
  const drilldown = dailyIssueDrilldown(saved, 'open', 'severity', 'P1', { archived: true });
  const resolved = resolveDailyIssueDrilldown(drilldown, data.issues);
  assert.equal(drilldown.archived, true);
  assert.deepEqual(resolved.rows.map(row => row.issue_id), ['FIRST']);
  assert.equal(resolved.rows[0].status, '已关闭');
  assert.deepEqual(saved, before);
});

test('legacy v1 archives remain unchanged and derive severity from their frozen rows', () => {
  const data = fixture();
  issue(data, 'LEGACY', { severity: 'P2' });
  const legacy = JSON.parse(JSON.stringify(dailyIssueFocus(data, day)));
  delete legacy.distributions.severity;
  const before = structuredClone(legacy);
  data.issues[0].severity = 'P1';
  assert.equal(readArchivedDailyIssueFocus({ date: day, dailyIssues: legacy }), legacy);
  const view = filterDailyIssueFocus(legacy);
  assert.deepEqual(view.distributions.severity, [{ key: 'P2', label: 'P2', count: 1, ratio: 1 }]);
  assert.deepEqual(legacy, before);
  const damaged = structuredClone(legacy);
  damaged.distributions.severity = [{ key: 'P1', label: 'P1', count: 1, ratio: 1 }];
  assert.equal(readArchivedDailyIssueFocus({ date: day, dailyIssues: damaged }), null);
});

test('empty or malformed drilldowns match no issues, missing IDs are reported, clearing removes the cohort', () => {
  const data = fixture();
  issue(data, 'ONE');
  issue(data, 'TWO');
  const selected = { date: day, range: 'open', dimension: 'severity', key: 'P1', label: 'P1',
    issueIds: ['ONE', 'REMOVED', 'ONE', null, ''], archived: true };
  const resolved = resolveDailyIssueDrilldown(selected, data.issues);
  assert.deepEqual(resolved.rows.map(row => row.issue_id), ['ONE']);
  assert.deepEqual(resolved.missingIds, ['REMOVED']);
  assert.deepEqual(resolved.filter.issueIds, ['ONE', 'REMOVED']);
  assert.deepEqual(resolveDailyIssueDrilldown({ ...selected, issueIds: [] }, data.issues).rows, []);
  assert.deepEqual(resolveDailyIssueDrilldown({ ...selected, issueIds: 'ONE' }, data.issues).rows, []);
  assert.deepEqual(resolveDailyIssueDrilldown({}, data.issues).rows, []);
  assert.equal(readDailyIssueDrilldown(undefined), null);
  assert.equal(resolveDailyIssueDrilldown(null, data.issues), null);
});

test('distribution pagination preserves global percentages and clamps stale pages', () => {
  const data = fixture();
  for (let n = 0; n < 9; n++) issue(data, `I${n}`, { issue_type: `类别${n}` });
  const view = filterDailyIssueFocus(dailyIssueFocus(data, day));
  const first = dailyIssueDistributionPage(view, 'category', 0);
  const second = dailyIssueDistributionPage(view, 'category', 1);
  assert.equal(first.groups.length, 6);
  assert.equal(second.groups.length, 3);
  assert.equal(first.pages, 2);
  assert.equal(first.total, 9);
  assert.ok([...first.groups, ...second.groups].every(group => group.ratio === 1 / 9));
  assert.equal(dailyIssueDistributionPage(view, 'category', 99).page, 1);
  assert.equal(dailyIssueDistributionPage(view, 'category', -1).page, 0);
  assert.deepEqual(dailyIssueDistributionPage(null).groups, []);
});

test('archive reader accepts a static empty snapshot and rejects missing, mismatched or damaged data', () => {
  const data = fixture();
  const empty = dailyIssueFocus(data, day);
  assert.equal(readArchivedDailyIssueFocus({ date: day, dailyIssues: empty }), empty);
  assert.equal(readArchivedDailyIssueFocus({ date: day }), null);
  assert.equal(readArchivedDailyIssueFocus({ payload: { date: day }, dailyIssues: empty }), empty);
  assert.equal(readArchivedDailyIssueFocus({ date: '2026-09-27', dailyIssues: empty }), null);
  assert.equal(readArchivedDailyIssueFocus({ date: day, dailyIssues: { ...empty, version: 'future-format' } }), null);
  issue(data, 'ARCHIVED', { registered_at: day });
  const saved = JSON.parse(JSON.stringify(dailyIssueFocus(data, day)));
  assert.equal(readArchivedDailyIssueFocus({ date: day, dailyIssues: saved }), saved);
  for (const damage of [
    value => { value.rows[0].events = null; },
    value => { value.rows[0].overdue = 'yes'; },
    value => { value.counts.total = 9; },
    value => { value.distributions.owner[0].count = 9; },
  ]) {
    const invalid = structuredClone(saved);
    damage(invalid);
    assert.equal(readArchivedDailyIssueFocus({ date: day, dailyIssues: invalid }), null);
  }
});
