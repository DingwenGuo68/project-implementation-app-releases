import test from 'node:test';
import assert from 'node:assert/strict';
import { createDailyOperationsDemo, DAILY_OPERATIONS_DEMO_ID } from '../scripts/daily-operations-demo.mjs';
import { readArchivedDailyOperations, readRectificationGroups } from '../src/daily-operations.mjs';
import { currentTaskStatus, progressHolds } from '../src/progress-impact.mjs';
import { isExecutablePlanTask, validateExecutions } from '../data-model/engineering/rules.mjs';

const fixture = () => createDailyOperationsDemo('2026-11-20');
const todayReport = data => data.reports.find(report => report.date === '2026-11-20');

test('daily operations demo is a separate explicitly synthetic workspace with frozen sequential days', () => {
  const data = fixture(), previous = data.reports[0], today = todayReport(data);
  assert.equal(data.project.project_id, DAILY_OPERATIONS_DEMO_ID);
  assert.equal(data.workspace_kind, 'project');
  assert.match(data.project.name, /合成数据 · 2026-11-20/);
  assert.deepEqual(data.daily_operations_demo, { version: 1, day: '2026-11-20', archiveReportId: today.id });
  assert.equal(data.tasks.filter(task => isExecutablePlanTask(task, data.tasks)).length, 9);
  assert.equal(data.issues.length, 6);
  assert.equal(data.tests.length, 9);
  assert.ok(data.members.every(row => row.name.startsWith('演示')));
  assert.ok(data.tasks.every(row => row.name.includes('演示')));
  assert.ok(data.issues.every(row => row.issue_id.startsWith('DEMO-DAILY-ISSUE-') && row.description.includes('合成')));
  assert.deepEqual(data.reports.map(report => report.date), ['2026-11-19', '2026-11-20']);
  assert.equal(previous.payload.metrics.open, 5);
  assert.equal(previous.payload.metrics.completed, 2);
  assert.equal(previous.dailyOperations.baseline.status, 'missing');
  assert.equal(today.dailyOperations.baseline.reportId, previous.id);
  assert.equal(today.dailyOperations.baseline.status, 'available');
  assert.equal(today.payload.metrics.today, 2);
  assert.equal(today.dailyOperations.baseline.metrics.find(row => row.key === 'completed').delta, 1);
  assert.ok(data.reports.every(report => report.size <= 8000 && readArchivedDailyOperations(report) === report.dailyOperations));
});

test('synthetic day targets distinguish actual shortfalls and missing registrations without adding mixed units', () => {
  const data = fixture(), current = todayReport(data).dailyOperations;
  assert.deepEqual(current.today.summary, { planned: 5, achieved: 2, pending: 3, unplanned: 0 });
  const rack = current.today.shortfalls.find(row => row.name.includes('货架'));
  assert.deepEqual([rack.planned, rack.actual, rack.gap, rack.unit, rack.hasActivity], [8, 6, 2, '套', true]);
  const inbound = current.today.shortfalls.find(row => row.name.includes('入库'));
  assert.deepEqual([inbound.planned, inbound.actual, inbound.gap, inbound.unit], [2, 1, 1, '项']);
  const safety = current.today.shortfalls.find(row => row.name.includes('安全联锁'));
  assert.deepEqual([safety.planned, safety.actual, safety.gap, safety.hasActivity], [2, 0, 2, false]);
  const units = new Set(current.rectification.groups.flatMap(group => group.rows.map(row => row.unit)).filter(Boolean));
  assert.deepEqual(units, new Set(['套', '米', '项']));
  assert.deepEqual(readRectificationGroups(data).errors, []);
  assert.equal(current.rectification.groups.length, 3);
  assert.equal(current.rectification.groups.reduce((sum, group) => sum + group.total, 0), 9);
  assert.equal(current.rectification.groups.reduce((sum, group) => sum + group.completed, 0), 3);
});

test('same-day close then reopen stays visible as recorded flow independent from current closed count', () => {
  const data = fixture(), current = todayReport(data).dailyOperations;
  assert.deepEqual(current.issueActivity.counts, { updated: 6, started: 2, solved: 4, closed: 3, reopened: 1, updates: 6, transitions: 9, issues: 6 });
  const reopenedId = 'DEMO-DAILY-ISSUE-REOPENED';
  assert.ok(current.issueActivity.closedIssueIds.includes(reopenedId));
  assert.ok(current.issueActivity.reopenedIssueIds.includes(reopenedId));
  assert.equal(data.issues.find(row => row.issue_id === reopenedId).closed_at, null);
  assert.equal(todayReport(data).payload.metrics.closed, 2);
  const solved = data.issues.find(row => row.issue_id === 'DEMO-DAILY-ISSUE-SOLVED');
  assert.equal(solved.status, '已解决');
  assert.equal(solved.closed_at, null);
  const delivery = current.issueActivity.rows.find(row => row.issueId === 'DEMO-DAILY-ISSUE-DELIVERY');
  assert.equal(delivery.ownerName, '演示硬件工程师');
  assert.equal(delivery.nextOwnerName, '演示项目经理');
  assert.equal(delivery.followUpDate, '2026-11-21');
});

test('closing a synthetic issue does not remove its blocker or another unresolved review condition', () => {
  const data = fixture(), current = todayReport(data).dailyOperations;
  const closed = current.blockers.rows.find(row => row.issueId === 'DEMO-DAILY-ISSUE-CLOSED-BLOCK');
  assert.equal(closed.status, '已关闭');
  assert.ok(closed.links.some(link => link.relation === '阻隔'));
  assert.match(closed.releaseCriteria, /单独登记解除/);
  const config = data.tasks.find(task => task.name.includes('系统参数复核'));
  assert.equal(config.status, '已完成');
  assert.equal(config.actual_finish, '2026-11-19');
  assert.equal(currentTaskStatus(config, data, '2026-11-20'), '待复核');
  const holds = progressHolds(data, config.task_id, '2026-11-20');
  assert.equal(holds.length, 1);
  assert.equal(holds[0].source_id, 'DEMO-DAILY-ISSUE-SECOND-HOLD');
  const restored = data.links.find(link => link.source_id === 'DEMO-DAILY-ISSUE-FIRST-HOLD' && link.relation === '进度待复核');
  assert.equal(restored.status, '已解除');
  assert.ok(current.blockers.reviewTaskIds.includes(config.task_id));
  assert.equal(new Set([...current.blockers.blockedTaskIds, ...current.blockers.reviewTaskIds]).size, 4);
  assert.equal(data.reports[0].dailyOperations.rectification.groups.find(group => group.id === 'DEMO-RECT-INTERFACE').review, 0);
});

test('synthetic test completion is backed by valid case execution and API response evidence', () => {
  const data = fixture();
  assert.doesNotThrow(() => validateExecutions(data.tasks, data.quantities, data.tests));
  const runs = data.quantities.filter(row => row.execution_kind === '用例执行');
  assert.equal(runs.length, 4);
  assert.ok(runs.every(row => row.test_result === '通过' && row.uat_steps.every(step =>
    step.actualEndpoint === 'https://example.test/api/demo/orders' && step.request.includes('synthetic') && step.response.includes('synthetic'))));
  const outbound = data.tasks.find(task => task.name.includes('出库接口回归'));
  assert.equal(outbound.status, '已完成');
  assert.equal(outbound.actual_finish, '2026-11-20');
  assert.equal(data.quantities.filter(row => row.task_id === outbound.task_id && row.execution_kind === '完成确认').length, 2);
  const safety = data.tasks.find(task => task.name.includes('安全联锁回归'));
  assert.equal(data.quantities.filter(row => row.task_id === safety.task_id && row.record_kind === '实际执行').length, 0);
});

test('demo archives retain names, owners and baseline after current project records change', () => {
  const data = fixture(), saved = JSON.stringify(data.reports);
  const report = todayReport(data);
  data.tasks.forEach(task => { task.name = '后续重命名'; task.status = '未开始'; });
  data.members.forEach(person => { person.name = '后续更名成员'; });
  data.issues.forEach(issue => { issue.title = '后续问题标题'; issue.status = '已关闭'; });
  data.custom_fields = [];
  assert.equal(JSON.stringify(data.reports), saved);
  const frozen = readArchivedDailyOperations(report);
  assert.match(frozen.rectification.groups[0].rows[0].name, /演示/);
  assert.equal(frozen.issueActivity.rows.find(row => row.issueId === 'DEMO-DAILY-ISSUE-DELIVERY').nextOwnerName, '演示项目经理');
  assert.equal(frozen.baseline.reportId, 'DEMO-DAILY-REPORT-2026-11-19');
});

test('synthetic examples reject invalid dates and honor an explicitly chosen historical demonstration day', () => {
  assert.throws(() => createDailyOperationsDemo('2026-02-30'), /日期无效/);
  const data = createDailyOperationsDemo('2026-11-18');
  assert.deepEqual(data.reports.map(report => report.date), ['2026-11-17', '2026-11-18']);
  assert.equal(data.reports[1].dailyOperations.issueActivity.counts.closed, 3);
  assert.equal(data.reports[1].dailyOperations.baseline.date, '2026-11-17');
});
