import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject } from '../src/project-config.mjs';
import { TODAY } from '../src/data.mjs';
import { dailyOperations, readArchivedDailyOperations, readRectificationGroups, saveRectificationGroups,
  operationIssueSelection, operationTaskSelection, RECTIFICATION_FIELD_KEY } from '../src/daily-operations.mjs';
import { resolveDailyIssueDrilldown } from '../src/daily-issue-focus.mjs';
import { readDailyNextWorkFilter } from '../src/daily-next-work.mjs';

const day = TODAY;
const yesterday = new Date(Date.parse(day + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
const twoDaysAgo = new Date(Date.parse(day + 'T00:00:00Z') - 2 * 86400000).toISOString().slice(0, 10);
function fixture() {
  const data = blankProject('日报检查');
  data.workspace_kind = 'demo';
  data.members.push({ member_id: 'PM', name: '问题负责人', active: '是' }, { member_id: 'NEXT', name: '下一步负责人', active: '是' });
  return data;
}
function task(data, id, extra = {}) {
  const row = { task_id: id, wbs: id, name: `任务 ${id}`, node_type: '实施动作', applicability: '适用', status: '进行中',
    owner_name: '任务负责人', planned_start: yesterday, planned_finish: day, measure: '数量', planned_quantity: 10,
    quantity_source: '手工数量', quantity_precision: 0, unit: '台', ...extra };
  data.tasks.push(row);
  return row;
}
function issue(data, id, extra = {}) {
  const row = { issue_id: id, title: `问题 ${id}`, severity: 'P2', status: '处理中', owner_id: 'PM', owner_name: '旧主责任人',
    occurred_at: yesterday, registered_at: yesterday, ...extra };
  data.issues.push(row);
  return row;
}
function plan(data, taskId, quantity, unit = '台', date = day) {
  data.quantities.push({ record_id: `P-${taskId}-${date}`, record_kind: '日计划', task_id: taskId, quantity, unit, business_date: date });
}
function execution(data, taskId, id, quantity, extra = {}) {
  data.quantities.push({ record_id: id, record_kind: '实际执行', execution_kind: '数量确认', task_id: taskId,
    quantity, unit: '台', business_date: day, ...extra });
}
function update(data, issueId, id, extra = {}) {
  data.issue_updates.push({ id, issue_id: issueId, date: day, note: '现场已复核，等待回归', author: '记录人',
    next_action: '执行回归测试', owner_id: 'NEXT', owner: '下一步负责人', follow_up: day, evidence: 'https://example.com/evidence', ...extra });
}
function transition(data, issueId, id, before, after, time = day) {
  data.journal.push({ id, issue_id: issueId, time, before, after });
}
function impact(data, issueId, taskId, id, relation = '阻隔', extra = {}) {
  data.links.push({ link_id: id, source_type: 'issues', source_id: issueId, target_type: 'tasks', target_id: taskId,
    relation, status: '有效', effective_date: yesterday, description: '缺少客户返回报文', ...extra });
}
function report(id, date, revision, extra = {}) {
  return { id, date, revision, payload: { version: 'demo.metrics.v2', date, timezone: 'Europe/Amsterdam',
    planVersion: 1, calendarVersion: 1, metrics: { planned: 5, completed: 3, late: 2, open: 4 }, ...extra } };
}

test('only the previous local calendar date is a baseline; missing history is unknown, never zero or recalculated', () => {
  const data = fixture();
  task(data, 'A', { status: '已完成', actual_finish: yesterday });
  data.reports.push(report('OLDER', twoDaysAgo, 3));
  const saved = structuredClone(data), summary = dailyOperations(data);
  assert.equal(summary.baseline.status, 'missing');
  assert.equal(summary.baseline.date, yesterday);
  assert.ok(summary.baseline.metrics.every(row => row.previous === null && row.delta === null));
  assert.equal(summary.baseline.metrics.find(row => row.key === 'completed').current, 1);
  assert.deepEqual(data, saved);
});

test('baseline chooses latest valid yesterday revision and preserves changed plan/calendar versions', () => {
  const data = fixture();
  data.reports.push(report('REV-1', yesterday, 1), report('REV-2', yesterday, 2, { planVersion: 0, calendarVersion: 0 }),
    report('DAMAGED', yesterday, 9, { metrics: { planned: 'unknown' } }),
    report('OTHER-ZONE', yesterday, 10, { timezone: 'Asia/Shanghai' }), report('TODAY', day, 99),
    { ...report('VOID', yesterday, 20), archive_status: '作废' });
  const summary = dailyOperations(data);
  assert.equal(summary.baseline.reportId, 'REV-2');
  assert.equal(summary.baseline.planVersionChanged, true);
  assert.equal(summary.baseline.calendarVersionChanged, true);
  assert.equal(summary.baseline.metrics.find(row => row.key === 'completed').previous, 3);
  assert.equal(summary.baseline.metrics.find(row => row.key === 'completed').delta, -3);
  assert.throws(() => dailyOperations(data, 'bad-date'), /业务日期/);
  assert.throws(() => dailyOperations(data, yesterday), /日期不一致/);
});

test('state-change flow counts closing and reopening independently, without using mutable actual timestamps', () => {
  const data = fixture();
  issue(data, 'A', { resolved_at: null, closed_at: null });
  issue(data, 'BACKFILL', { status: '已关闭', resolved_at: yesterday, closed_at: yesterday });
  issue(data, 'TIMESTAMP-ONLY', { status: '已关闭', resolved_at: day, closed_at: day });
  transition(data, 'A', 'START', '待处理', '处理中');
  transition(data, 'A', 'SOLVE', '处理中', '已解决');
  transition(data, 'A', 'CLOSE', '已解决', '已关闭');
  transition(data, 'A', 'REOPEN', '已关闭', '处理中');
  transition(data, 'BACKFILL', 'BACKFILLED-CLOSE', '已解决', '已关闭');
  data.journal.push({ id: 'CORRECTION', issue_id: 'A', time: day, before: { status: '有效' }, after: { status: '已解除' } });
  const activity = dailyOperations(data).issueActivity;
  assert.deepEqual(activity.startedIssueIds, ['A']);
  assert.deepEqual(activity.solvedIssueIds, ['A']);
  assert.deepEqual(activity.closedIssueIds, ['A', 'BACKFILL']);
  assert.deepEqual(activity.reopenedIssueIds, ['A']);
  assert.equal(activity.counts.transitions, 5);
  assert.equal(activity.counts.issues, 2);
  assert.equal(activity.rows.find(row => row.issueId === 'A').status, '处理中');
  assert.ok(!activity.rows.some(row => row.issueId === 'TIMESTAMP-ONLY'));
});

test('issue progress preserves separate main and next-action owners and keeps the action tuple from one update', () => {
  const data = fixture();
  issue(data, 'A', { next_action: '主记录旧动作', expected_release: day });
  update(data, 'A', 'U1', { date: yesterday, next_action: '昨天动作' });
  update(data, 'A', 'U2', { status_after: '处理中' });
  update(data, 'A', 'U3', { note: '今天最终结果', next_action: '', owner_id: '', owner: '', follow_up: '', evidence: '' });
  const summary = dailyOperations(data);
  const row = summary.issueActivity.rows[0];
  assert.equal(summary.issueActivity.counts.updated, 1);
  assert.equal(summary.issueActivity.counts.updates, 2);
  assert.deepEqual(summary.issueActivity.startedIssueIds, ['A']);
  assert.equal(row.ownerName, '问题负责人');
  assert.equal(row.latestProgress, '今天最终结果');
  assert.equal(row.nextAction, '');
  assert.equal(row.nextOwnerName, '待分配');
  assert.equal(row.followUpDate, null);
  assert.equal(row.expectedReleaseDate, day);
  assert.equal(row.sourceUpdateId, 'U3');
  data.issue_updates.pop();
  const withAction = dailyOperations(data).issueActivity.rows[0];
  assert.equal(withAction.nextOwnerName, '下一步负责人');
  assert.notEqual(withAction.nextOwnerId, withAction.ownerId);
  assert.equal(withAction.evidence, 'https://example.com/evidence');
});

test('issue journal timestamps use the project timezone; ambiguous unzoned timestamps are not invented', () => {
  const data = fixture();
  issue(data, 'A', { expected_release: yesterday + 'T23:30:00Z' });
  transition(data, 'A', 'LOCAL-TODAY', '处理中', '已解决', yesterday + 'T23:30:00Z');
  transition(data, 'A', 'UNZONED', '已解决', '已关闭', day + ' 12:30');
  const result = dailyOperations(data).issueActivity;
  assert.deepEqual(result.solvedIssueIds, ['A']);
  assert.deepEqual(result.closedIssueIds, []);
  assert.equal(result.counts.transitions, 1);
  assert.equal(result.rows[0].expectedReleaseDate, day);
});

test('closed issues remain real blockers until explicit release, while ordinary links create no blocker', () => {
  const data = fixture();
  task(data, 'A'); task(data, 'B');
  issue(data, 'CLOSED', { status: '已关闭', resolved_at: day, closed_at: day });
  issue(data, 'ORDINARY');
  impact(data, 'CLOSED', 'A', 'BLOCK');
  impact(data, 'CLOSED', 'A', 'HOLD', '进度待复核');
  impact(data, 'ORDINARY', 'B', 'LINK', '关联');
  update(data, 'CLOSED', 'U');
  let summary = dailyOperations(data);
  assert.deepEqual(summary.blockers.blockedTaskIds, ['A']);
  assert.deepEqual(summary.blockers.reviewTaskIds, ['A']);
  assert.deepEqual(summary.blockers.issueIds, ['CLOSED']);
  assert.equal(summary.blockers.rows[0].status, '已关闭');
  assert.equal(summary.blockers.rows[0].nextOwnerName, '下一步负责人');
  assert.match(summary.blockers.rows[0].releaseCriteria, /单独登记解除/);
  assert.equal(summary.blockers.rows[0].links.length, 2);
  for (const link of data.links.filter(row => ['BLOCK', 'HOLD'].includes(row.link_id)))
    Object.assign(link, { status: '已解除', released_date: day, release_basis: '现场已确认', release_method: '误关联更正' });
  summary = dailyOperations(data);
  assert.deepEqual(summary.blockers.rows, []);
  assert.equal(summary.issueActivity.counts.solved, 0);
});

test('daily shortfalls retain negative net corrections and next plans, without inventing causes', () => {
  const data = fixture();
  task(data, 'A'); task(data, 'B');
  plan(data, 'A', 3); plan(data, 'B', 2);
  execution(data, 'A', 'OLD', 5, { business_date: yesterday });
  execution(data, 'A', 'UNDO', -1, { execution_kind: '数量更正', reverses_id: 'OLD' });
  plan(data, 'A', 4, '台', '2026-09-29');
  const result = dailyOperations(data).today;
  assert.deepEqual(result.summary, { planned: 2, achieved: 0, pending: 2, unplanned: 0 });
  const correction = result.shortfalls.find(row => row.taskId === 'A');
  assert.equal(correction.actual, -1);
  assert.equal(correction.gap, 4);
  assert.equal(correction.nextQuantity, 4);
  assert.deepEqual(correction.reasons, []);
  const noRecord = result.shortfalls.find(row => row.taskId === 'B');
  assert.equal(noRecord.actual, 0);
  assert.equal(noRecord.hasActivity, false);
});

test('future targets retain unknown actuals and are not classified as failed in a frozen summary', () => {
  const data = fixture(), future = new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  task(data, 'A'); plan(data, 'A', 3, '台', future);
  const snapshot = { version: 'demo.metrics.v2', date: future, timezone: 'Europe/Amsterdam', planVersion: 1, calendarVersion: 1,
    metrics: { planned: 1, completed: 0, late: 0, open: 0 } };
  const summary = dailyOperations(data, future, { snapshot });
  assert.equal(summary.today.isFuture, true);
  assert.deepEqual(summary.today.summary, { planned: 1, achieved: 0, pending: 0, unplanned: 0 });
  assert.deepEqual(summary.today.shortfalls, []);
  assert.equal(readArchivedDailyOperations({ date: future, dailyOperations: summary }), summary);
});

test('explicit remediation groups preserve distinct units and task confirmation does not manufacture equipment completion', () => {
  const data = fixture();
  task(data, 'METERS', { unit: '米', planned_quantity: 300, status: '已完成', actual_finish: day });
  task(data, 'DEVICES', { unit: '台', planned_quantity: 20 });
  task(data, 'NAME-ONLY', { name: '整改事项但未选择' });
  execution(data, 'METERS', 'M1', 80, { unit: '米' });
  execution(data, 'DEVICES', 'D1', 3);
  plan(data, 'METERS', 100, '米'); plan(data, 'DEVICES', 4);
  saveRectificationGroups(data, [{ id: 'R', name: '现场整改', taskIds: ['METERS', 'DEVICES'] }]);
  const result = dailyOperations(data);
  const group = result.rectification.groups[0];
  assert.equal(group.total, 2); assert.equal(group.completed, 1); assert.equal(group.ratio, 0.5);
  assert.equal(group.plannedDue, 2);
  assert.deepEqual(group.rows.map(({ taskId, actual, target, unit }) => ({ taskId, actual, target, unit })), [
    { taskId: 'METERS', actual: 80, target: 300, unit: '米' }, { taskId: 'DEVICES', actual: 3, target: 20, unit: '台' },
  ]);
  assert.ok(!group.taskIds.includes('NAME-ONLY'));
  assert.equal(result.today.confirmedCount, 1);
  assert.equal(data.devices.length, 0);
});

test('progress holds retain original quantity facts while removing a task from valid completed remediation', () => {
  const data = fixture();
  task(data, 'A', { status: '已完成', actual_finish: yesterday });
  issue(data, 'I'); impact(data, 'I', 'A', 'HOLD', '进度待复核');
  execution(data, 'A', 'E', 10, { business_date: yesterday });
  saveRectificationGroups(data, [{ id: 'R', name: '明确整改', taskIds: ['A'] }]);
  const group = dailyOperations(data).rectification.groups[0];
  assert.equal(group.completed, 0); assert.equal(group.review, 1);
  assert.equal(group.rows[0].status, '待复核');
  assert.equal(group.rows[0].actual, 10);
  assert.equal(data.tasks[0].status, '已完成');
});

test('remediation assignment save is atomic, deduplicates its own task selection and can be removed without touching other records', () => {
  const data = fixture(); task(data, 'A'); task(data, 'B');
  data.custom_fields.push({ custom_value_id: 'UNRELATED', entity_type: 'tasks', entity_id: 'A', field_key: 'parameter', value: 'unchanged' },
    { custom_value_id: 'PROJECT-FIELD', entity_type: 'project', entity_id: data.project.project_id, field_key: RECTIFICATION_FIELD_KEY, value: 'preserve' });
  data.reports.push(report('HISTORY', yesterday, 1));
  const facts = structuredClone({ tasks: data.tasks, quantities: data.quantities, reports: data.reports });
  assert.deepEqual(saveRectificationGroups(data, [{ id: 'R', name: '整改', taskIds: ['A', 'A'] }]).groups[0].taskIds, ['A']);
  const assigned = data.custom_fields.find(row => row.field_key === RECTIFICATION_FIELD_KEY && row.entity_type === 'tasks');
  assigned.notes = '配置说明保留';
  saveRectificationGroups(data, [{ id: 'R', name: '整改重新命名', taskIds: ['A'] }]);
  assert.equal(data.custom_fields.find(row => row.custom_value_id === assigned.custom_value_id).notes, '配置说明保留');
  const before = structuredClone(data);
  assert.throws(() => saveRectificationGroups(data, [
    { id: 'R', name: '整改', taskIds: ['A'] }, { id: 'S', name: '其他整改', taskIds: ['A'] },
  ]), /只能属于一个/);
  assert.deepEqual(data, before);
  assert.throws(() => saveRectificationGroups(data, [{ id: 'R', name: ' ', taskIds: ['B'] }]), /名称/);
  assert.throws(() => saveRectificationGroups(data, [{ id: 'R', name: '整改', taskIds: ['MISSING'] }]), /有效的可执行/);
  assert.deepEqual(data, before);
  saveRectificationGroups(data, []);
  assert.deepEqual(readRectificationGroups(data), { groups: [], errors: [] });
  assert.deepEqual(data.custom_fields.map(row => row.custom_value_id), ['UNRELATED', 'PROJECT-FIELD']);
  assert.deepEqual({ tasks: data.tasks, quantities: data.quantities, reports: data.reports }, facts);
});

test('missing or inactive selected remediation tasks retain their denominator and report broken configuration', () => {
  const data = fixture();
  task(data, 'A', { status: '已完成', actual_finish: yesterday }); task(data, 'B');
  saveRectificationGroups(data, [{ id: 'R', name: '整改', taskIds: ['A', 'B'] }]);
  data.tasks = data.tasks.filter(row => row.task_id !== 'B');
  const before = structuredClone(data), result = dailyOperations(data);
  assert.deepEqual(result.rectification.groups[0].taskIds, ['A', 'B']);
  assert.equal(result.rectification.groups[0].total, 2);
  assert.equal(result.rectification.groups[0].completed, 1);
  assert.equal(result.rectification.groups[0].ratio, null);
  assert.ok(result.rectification.errors.length);
  assert.deepEqual(data, before);
  data.custom_fields.push({ entity_type: 'tasks', entity_id: 'A', field_key: RECTIFICATION_FIELD_KEY, value: '{bad' });
  assert.ok(readRectificationGroups(data).errors.some(error => error.includes('无效')));
});

test('archives remain frozen after live labels, issue owners, actions and assignments change', () => {
  const data = fixture(); task(data, 'A'); issue(data, 'I'); update(data, 'I', 'U'); impact(data, 'I', 'A', 'L');
  plan(data, 'A', 2); saveRectificationGroups(data, [{ id: 'R', name: '原专项', taskIds: ['A'] }]);
  const archived = { date: day, dailyOperations: structuredClone(dailyOperations(data)) };
  const original = JSON.stringify(archived);
  data.tasks[0].name = '今天新名称'; data.members[0].name = '变更责任人'; data.issue_updates[0].next_action = '新行动';
  saveRectificationGroups(data, []);
  const read = readArchivedDailyOperations(archived);
  assert.equal(read, archived.dailyOperations);
  assert.equal(read.rectification.groups[0].name, '原专项');
  assert.equal(read.blockers.rows[0].ownerName, '问题负责人');
  assert.equal(read.blockers.rows[0].nextAction, '执行回归测试');
  assert.equal(JSON.stringify(archived), original);
  assert.equal(readArchivedDailyOperations({ date: day }), null);
  assert.equal(readArchivedDailyOperations({ date: yesterday, dailyOperations: read }), null);
});

test('damaged nested frozen sections are rejected rather than rebuilt from live records', () => {
  const data = fixture(); task(data, 'A'); issue(data, 'I'); update(data, 'I', 'U'); impact(data, 'I', 'A', 'L');
  plan(data, 'A', 2); saveRectificationGroups(data, [{ id: 'R', name: '专项', taskIds: ['A'] }]);
  const good = { date: day, dailyOperations: dailyOperations(data) };
  assert.ok(readArchivedDailyOperations(good));
  for (const damage of [
    value => { value.blockers.rows[0].tasks = [null]; },
    value => { value.issueActivity.rows[0].events = 'not-array'; },
    value => { value.rectification.groups[0].rows[0].unit = 42; },
    value => { value.today.shortfalls[0].actual = 'unknown'; },
    value => { value.today.shortfalls[0].gap += 1; },
    value => { value.today.summary.achieved += 1; },
    value => { value.baseline.metrics[0].previous = 0; },
    value => { value.issueActivity.closedIssueIds = ['invented']; },
    value => { value.issueActivity.counts.updates += 1; },
    value => { value.rectification.groups[0].completed = 1; value.rectification.groups[0].ratio = 1; },
    value => { value.rectification.groups[0].rows.push(value.rectification.groups[0].rows[0]); value.rectification.groups[0].total += 1; },
    value => { value.blockers.blockedTaskIds = []; },
    value => { value.blockers.issueIds = ['invented']; },
  ]) {
    const report = structuredClone(good); damage(report.dailyOperations);
    assert.equal(readArchivedDailyOperations(report), null);
  }
});

test('source drilldowns preserve exact cohorts, including empty selections and missing current issues', () => {
  const data = fixture(); issue(data, 'I');
  const summary = dailyOperations(data);
  const selection = operationIssueSelection(summary, '卡点', ['I', 'MISSING', 'I'], { archived: true });
  const resolved = resolveDailyIssueDrilldown(selection.dailyIssueDrilldown, data.issues);
  assert.deepEqual(resolved.rows.map(row => row.issue_id), ['I']);
  assert.deepEqual(resolved.missingIds, ['MISSING']);
  assert.equal(resolved.filter.archived, true);
  assert.deepEqual(readDailyNextWorkFilter(operationTaskSelection(summary, '空专项', []).dailyNextFilter).taskIds, []);
});
