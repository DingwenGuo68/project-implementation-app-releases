import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyPlanProgress } from '../src/daily-plan-progress.mjs';
import { TODAY } from '../src/data.mjs';

const day = TODAY;
const previousDay = new Date(Date.parse(day + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
const futureDay = new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
function fixture() {
  return { workspace_kind: 'demo', project: { timezone: 'Europe/Amsterdam' }, tasks: [], quantities: [], tests: [], scopes: [] };
}
function task(data, id, extra = {}) {
  const row = { task_id: id, name: id, wbs: id, applicability: '适用', status: '进行中', node_type: '实施动作',
    measure: '数量', planned_quantity: 100, quantity_source: '手工数量', unit: '台', ...extra };
  data.tasks.push(row);
  return row;
}
function event(data, taskId, id, extra = {}) {
  const row = { record_id: id, task_id: taskId, record_kind: '实际执行', execution_kind: '数量确认',
    business_date: day, quantity: 1, unit: '台', ...extra };
  data.quantities.push(row);
  return row;
}
function plan(data, taskId, quantity, extra = {}) {
  return event(data, taskId, 'P-' + taskId, { record_kind: '日计划', execution_kind: undefined, quantity, ...extra });
}

test('day plans compare net same-day quantities within each task and unit', () => {
  const data = fixture();
  task(data, '1', { category: '设备部署', owner_name: '张工', work_area: 'A区' });
  task(data, '2', { unit: '套' });
  plan(data, '1', 4);
  plan(data, '2', 3, { unit: '套' });
  event(data, '1', 'OLD', { quantity: 20, business_date: previousDay });
  event(data, '1', 'NEW', { quantity: 6 });
  event(data, '1', 'CORRECTION', { execution_kind: '数量更正', quantity: -1, reverses_id: 'OLD' });
  event(data, '2', 'RACK', { quantity: 2, unit: '套' });
  const result = dailyPlanProgress(data, day);
  assert.deepEqual(result.summary, { planned: 2, achieved: 1, pending: 1, unplanned: 0 });
  assert.deepEqual(result.rows.map(({ planned, actual, unit, ratio }) => ({ planned, actual, unit, ratio })), [
    { planned: 4, actual: 5, unit: '台', ratio: 1.25 },
    { planned: 3, actual: 2, unit: '套', ratio: 2 / 3 },
  ]);
  assert.equal(result.rows[0].scope, 'A区');
  assert.equal(result.rows[0].isDeployment, true);
  assert.equal(result.rows[0].ownerName, '张工');
});

test('decimal quantities use the task precision and a correction can produce negative daily net completion', () => {
  const data = fixture();
  task(data, 'T', { unit: '米', quantity_precision: 1 });
  plan(data, 'T', 0.1, { unit: '米' });
  event(data, 'T', 'BEFORE', { quantity: 0.3, unit: '米', business_date: previousDay });
  event(data, 'T', 'CORRECT', { execution_kind: '数量更正', quantity: -0.2, unit: '米', reverses_id: 'BEFORE' });
  const row = dailyPlanProgress(data, day).rows[0];
  assert.equal(row.actual, -0.2);
  assert.equal(row.ratio, -2);
  assert.equal(row.status, '未达成');
});

test('case retries do not increase confirmed completion and later revocation belongs to its own day', () => {
  const data = fixture();
  task(data, 'T', { quantity_source: '逐项用例', unit: '项', planned_quantity: 2 });
  data.tests.push({ record_id: 'C1', task_id: 'T', active: '是' }, { record_id: 'C2', task_id: 'T', active: '是' });
  plan(data, 'T', 1, { unit: '项' });
  event(data, 'T', 'CONFIRM', { execution_kind: '完成确认', quantity: undefined, test_case_id: 'C1', business_date: previousDay });
  event(data, 'T', 'FAIL', { execution_kind: '用例执行', quantity: undefined, test_case_id: 'C2', test_result: '失败' });
  event(data, 'T', 'PASS', { execution_kind: '用例执行', quantity: undefined, test_case_id: 'C2', test_result: '通过' });
  let row = dailyPlanProgress(data, day).rows[0];
  assert.equal(row.actual, 0);
  assert.equal(row.hasActivity, true);
  event(data, 'T', 'REVOKE', { execution_kind: '撤销确认', quantity: undefined, test_case_id: 'C1', reverses_id: 'CONFIRM' });
  row = dailyPlanProgress(data, day).rows[0];
  assert.equal(row.actual, -1);
  event(data, 'T', 'CONFIRM2', { execution_kind: '完成确认', quantity: undefined, test_case_id: 'C2' });
  row = dailyPlanProgress(data, day).rows[0];
  assert.equal(row.actual, 0);
  assert.equal(row.status, '未达成');
});

test('missing and zero plans keep their identity and stay outside the achievement denominator', () => {
  const data = fixture();
  task(data, 'NO-PLAN');
  task(data, 'ZERO');
  task(data, 'NO-ACTUAL');
  plan(data, 'ZERO', 0);
  plan(data, 'NO-ACTUAL', 2);
  event(data, 'NO-PLAN', 'N');
  event(data, 'ZERO', 'Z');
  const result = dailyPlanProgress(data, day);
  const absent = result.rows.find(row => row.taskId === 'NO-PLAN'), zero = result.rows.find(row => row.taskId === 'ZERO');
  assert.equal(absent.planned, null);
  assert.equal(absent.ratio, null);
  assert.equal(absent.status, '无日计划');
  assert.equal(zero.planned, 0);
  assert.equal(zero.ratio, null);
  assert.equal(zero.status, '未设目标');
  assert.deepEqual(result.summary, { planned: 1, achieved: 0, pending: 1, unplanned: 2 });
});

test('future planning has unknown actual and no failed plan assessment', () => {
  const data = fixture();
  task(data, 'T');
  plan(data, 'T', 4, { business_date: futureDay });
  const result = dailyPlanProgress(data, futureDay);
  assert.equal(result.isFuture, true);
  assert.equal(result.rows[0].actual, null);
  assert.equal(result.rows[0].ratio, null);
  assert.equal(result.rows[0].status, '未到执行日');
  assert.deepEqual(result.summary, { planned: 1, achieved: 0, pending: 0, unplanned: 0 });
});

test('inactive and summary-task records remain traceable without entering the current plan assessment', () => {
  const data = fixture();
  task(data, 'INACTIVE', { applicability: '不适用' });
  task(data, 'SUMMARY', { node_type: '大节点' });
  task(data, 'CHILD', { parent_id: 'SUMMARY' });
  plan(data, 'INACTIVE', 1);
  plan(data, 'SUMMARY', 1);
  event(data, 'INACTIVE', 'I');
  const result = dailyPlanProgress(data, day);
  assert.equal(result.rows.length, 2);
  assert.ok(result.rows.every(row => row.readOnly && row.status === '历史记录'));
  assert.deepEqual(result.summary, { planned: 0, achieved: 0, pending: 0, unplanned: 0 });
});

test('missing tasks, duplicate plans and mixed units show an error with no invented achievement', () => {
  const data = fixture();
  task(data, 'DUP');
  task(data, 'UNIT');
  task(data, 'PLAN-UNIT');
  plan(data, 'MISSING', 1);
  plan(data, 'DUP', 1);
  plan(data, 'DUP', 2, { record_id: 'DUP-SECOND' });
  plan(data, 'UNIT', 1);
  plan(data, 'PLAN-UNIT', 1, { unit: '套' });
  event(data, 'UNIT', 'U', { quantity: 1, unit: '套' });
  const result = dailyPlanProgress(data, day);
  assert.equal(result.rows.length, 4);
  assert.ok(result.rows.every(row => row.readOnly && row.status === '待核对' && row.actualError && row.ratio === null));
  assert.deepEqual(result.summary, { planned: 0, achieved: 0, pending: 0, unplanned: 0 });
});

test('the summary is pure and an invalid date produces no attributed work', () => {
  const data = fixture();
  task(data, 'T');
  plan(data, 'T', 1);
  const saved = structuredClone(data);
  dailyPlanProgress(data, day);
  assert.deepEqual(data, saved);
  assert.deepEqual(dailyPlanProgress(data, 'undated'), {
    date: 'undated', isFuture: false, rows: [], summary: { planned: 0, achieved: 0, pending: 0, unplanned: 0 },
  });
});
