import test from 'node:test';
import assert from 'node:assert/strict';
import { TODAY, makeDemo } from '../src/data.mjs';
import { archiveDailyPlanComparison, readArchivedDailyPlanComparison } from '../src/daily-plan-archive.mjs';
import { snapshot, assertDailyArchiveSize } from '../src/domain.mjs';

function fixture() {
  return {
    workspace_kind: 'demo', project: { timezone: 'Europe/Amsterdam' }, tests: [], scopes: [],
    tasks: [{ task_id: 'TASK', name: '设备调试', wbs: '7.6.1', measure: '数量', unit: '台',
      quantity_source: '手工数量', planned_quantity: 20, applicability: '适用', status: '进行中', node_type: '实施动作' }],
    quantities: [
      { record_id: 'PLAN', task_id: 'TASK', record_kind: '日计划', business_date: TODAY, quantity: 8, unit: '台' },
      { record_id: 'ACTUAL', task_id: 'TASK', record_kind: '实际执行', execution_kind: '数量确认',
        business_date: TODAY, quantity: 5, unit: '台' },
    ],
  };
}

test('the archived comparison retains recorded quantities and labels after live data changes', () => {
  const data = fixture(), before = structuredClone(data);
  const saved = archiveDailyPlanComparison(data, TODAY);
  const report = { date: TODAY, dailyPlanComparison: saved };
  assert.deepEqual(data, before);
  assert.deepEqual(saved.rows[0], {
    taskId: 'TASK', name: '设备调试', wbs: '7.6.1', unit: '台', planned: 8, actual: 5,
    status: '未达成', readOnly: false,
    taskTypeKey: 'unknown', taskTypeLabel: '未分类任务', taskTypePath: '', taskTypeSource: 'unknown',
  });
  assert.equal(saved.version, 'daily-plan-comparison.v2');
  data.tasks[0].name = '后来改名';
  data.tasks[0].unit = '套';
  data.tasks[0].applicability = '不适用';
  data.quantities[0].quantity = 10;
  data.quantities[1].quantity = 9;
  data.tasks = [];
  assert.deepEqual(readArchivedDailyPlanComparison(JSON.parse(JSON.stringify(report))), saved);
  assert.equal(saved.rows[0].actual, 5);
  assert.equal(saved.rows[0].name, '设备调试');
  assert.equal(saved.timezone, 'Europe/Amsterdam');
  assert.ok(!('task' in saved.rows[0]) && !('plan' in saved.rows[0]));
});

test('old and invalid archives are unavailable while a genuine empty snapshot remains readable', () => {
  assert.equal(readArchivedDailyPlanComparison({ date: TODAY, payload: { tests: [{ planned_today: 8, confirmed: 5 }] } }), null);
  const data = fixture();
  data.quantities = [];
  const saved = archiveDailyPlanComparison(data, TODAY);
  assert.deepEqual(readArchivedDailyPlanComparison({ date: TODAY, dailyPlanComparison: saved }).rows, []);
  assert.equal(readArchivedDailyPlanComparison({ date: '2026-09-27', dailyPlanComparison: saved }), null);
  assert.equal(readArchivedDailyPlanComparison({ date: TODAY, dailyPlanComparison: { ...saved, version: 'future-format' } }), null);
  assert.equal(readArchivedDailyPlanComparison({ date: TODAY, dailyPlanComparison: { ...saved, rows: [{ actual: 'five' }] } }), null);
});

test('unknown, zero and negative comparison values preserve their meanings after serialization', () => {
  const data = fixture();
  data.quantities[0].quantity = 0;
  data.quantities[1].business_date = '2026-09-27';
  data.quantities.push({ record_id: 'CORRECT', task_id: 'TASK', record_kind: '实际执行',
    execution_kind: '数量更正', reverses_id: 'ACTUAL', business_date: TODAY, quantity: -2, unit: '台' });
  let saved = archiveDailyPlanComparison(data, TODAY);
  assert.equal(saved.rows[0].planned, 0);
  assert.equal(saved.rows[0].actual, -2);
  assert.deepEqual(readArchivedDailyPlanComparison({ date: TODAY, dailyPlanComparison: JSON.parse(JSON.stringify(saved)) }), saved);
  data.quantities[0].unit = '套';
  saved = archiveDailyPlanComparison(data, TODAY);
  assert.equal(saved.rows[0].planned, null);
  assert.equal(saved.rows[0].actual, null);
  assert.equal(saved.rows[0].readOnly, true);
  assert.match(saved.rows[0].actualError, /单位/);
  assert.ok(readArchivedDailyPlanComparison({ date: TODAY, dailyPlanComparison: saved }));
});

test('comparison metadata sits beside the bounded numeric payload without changing its archive limit', () => {
  const data = makeDemo();
  const planned = data.quantities.find(row => row.record_kind === '日计划' && row.business_date === TODAY);
  const task = data.tasks.find(task => task.task_id === planned.task_id);
  task.name = '任务名称'.repeat(2500);
  const payload = snapshot(data), numericSize = assertDailyArchiveSize(payload);
  const serializedPayload = JSON.stringify(payload);
  const report = { date: TODAY, payload, dailyPlanComparison: archiveDailyPlanComparison(data, TODAY) };
  assert.ok(JSON.stringify(report.dailyPlanComparison).length > 8000);
  assert.equal(assertDailyArchiveSize(report.payload), numericSize);
  assert.equal(JSON.stringify(report.payload), serializedPayload);
});

test('archived task types retain parent identity and paths after live renaming and moving', () => {
  const data = fixture();
  data.tasks.push(
    { task_id: 'RCS', name: 'RCS部署', node_type: '大节点', applicability: '适用', status: '进行中' },
    { task_id: 'WMS', name: 'WMS部署', node_type: '大节点', applicability: '适用', status: '进行中' },
    { task_id: 'GROUP', name: '参数配置', parent_id: 'RCS', node_type: '小节点', applicability: '适用', status: '进行中' },
  );
  data.tasks[0].parent_id = 'GROUP';
  const saved = archiveDailyPlanComparison(data, TODAY), report = JSON.parse(JSON.stringify({ date: TODAY, dailyPlanComparison: saved }));
  assert.equal(saved.rows[0].taskTypeKey, 'plan:GROUP');
  assert.equal(saved.rows[0].taskTypePath, 'RCS部署 / 参数配置');
  const group = data.tasks.find(row => row.task_id === 'GROUP');
  group.name = '基础参数'; group.parent_id = 'WMS';
  assert.equal(archiveDailyPlanComparison(data, TODAY).rows[0].taskTypePath, 'WMS部署 / 基础参数');
  assert.deepEqual(readArchivedDailyPlanComparison(report), saved);
  assert.equal(report.dailyPlanComparison.rows[0].taskTypeLabel, '参数配置');
});

test('v1 archives stay readable without inventing a task type from current data or frozen units', () => {
  const old = { version: 'daily-plan-comparison.v1', date: TODAY, timezone: 'Europe/Amsterdam', isFuture: false,
    rows: [{ taskId: 'TASK', name: '机器人测试', wbs: '7.6.1', unit: '台', planned: 8, actual: 5,
      status: '未达成', readOnly: false }] };
  const report = { date: TODAY, dailyPlanComparison: old }, before = structuredClone(report);
  const restored = readArchivedDailyPlanComparison(report);
  assert.strictEqual(restored, old);
  assert.equal('taskTypeKey' in restored.rows[0], false);
  assert.equal('taskTypeLabel' in restored.rows[0], false);
  assert.deepEqual(report, before);
});

test('v2 requires complete string classification metadata while retaining unknown-type rows', () => {
  const saved = archiveDailyPlanComparison(fixture(), TODAY);
  assert.ok(readArchivedDailyPlanComparison({ date: TODAY, dailyPlanComparison: saved }));
  for (const field of ['taskTypeKey', 'taskTypeLabel', 'taskTypePath', 'taskTypeSource']) {
    const invalid = structuredClone(saved); delete invalid.rows[0][field];
    assert.equal(readArchivedDailyPlanComparison({ date: TODAY, dailyPlanComparison: invalid }), null, field);
  }
  const invalid = structuredClone(saved); invalid.rows[0].taskTypeKey = ' ';
  assert.equal(readArchivedDailyPlanComparison({ date: TODAY, dailyPlanComparison: invalid }), null);
});
