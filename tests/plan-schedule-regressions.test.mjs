import test from 'node:test';
import assert from 'node:assert/strict';
import { TODAY } from '../src/data.mjs';
import { blankProject, savePlanNode, setPlanBranchActive, reorderPlanNode } from '../src/project-config.mjs';
import { validateExecutions } from '../data-model/engineering/rules.mjs';
import { preparePlanDateChange, savePlanDateChange } from '../src/plan-schedule.mjs';

const get = (d, id) => d.tasks.find(t => t.task_id === id);
function fixture(source = '逐项用例') {
  const d = blankProject('计划操作回归');
  const root = savePlanNode(d, { name: '联调', planned_start: '2026-09-01', planned_finish: '2026-10-20' });
  const task = savePlanNode(d, { name: '接口测试', parent_id: root.task_id, node_type: '实施动作',
    planned_start: '2026-09-01', planned_finish: '2026-10-10', measure: '数量',
    quantity_source: source, planned_quantity: 1, quantity_precision: 0, unit: '项' });
  const sibling = savePlanNode(d, { name: '现场检查', parent_id: root.task_id, node_type: '实施动作',
    planned_start: '2026-09-01', planned_finish: '2026-10-04' });
  d.baseline = structuredClone(d.tasks);
  d.reports.push({ id: 'ARCHIVED', payload: { completed: 0, planned: 2 } });
  return { d, root, task, sibling };
}
const addCase = (d, task, extra = {}) => d.tests.push({ record_id: 'CASE-1', task_id: task.task_id,
  active: '是', content: '接口检查', planned_date: '2026-10-09', ...extra });

test('Gantt date preview and confirmation use the existing task and preserve execution, version and baseline semantics', () => {
  const { d, task, root } = fixture();
  addCase(d, task);
  const change = { table: 'tasks', id: task.task_id, before: { planned_start: task.planned_start, planned_finish: task.planned_finish },
    after: { planned_start: '2026-09-02', planned_finish: '2026-10-25' } };
  const old = structuredClone(d);
  assert.equal(preparePlanDateChange(d, change).linked[0].task_id, root.task_id);
  assert.deepEqual(d, old);
  assert.throws(() => savePlanDateChange(d, { ...change, after: { ...change.after, planned_finish: '2026-10-05' } }), /有效用例计划/);
  assert.deepEqual(d, old);
  savePlanDateChange(d, change);
  assert.equal(root.planned_finish, '2026-10-25');
  assert.equal(task.planned_start, '2026-09-02');
  assert.equal(d.project.current_plan_version, old.project.current_plan_version + 1);
  assert.deepEqual(d.baseline, old.baseline);
  assert.deepEqual(d.tests, old.tests);
  assert.throws(() => savePlanDateChange(d, change), /日期已更新/);
});

test('milestone drag checks the existing hard deadline before replacing the planned date', () => {
  const { d, task } = fixture();
  d.milestones.push({ milestone_id: 'MS', name: '客户验收', planned_date: '2026-10-12', actual_date: '2026-10-11' });
  d.links.push({ source_type: 'tasks', source_id: task.task_id, target_type: 'milestones', target_id: 'MS',
    relation: '关联', constraint: '硬约束', status: '有效' });
  const change = { table: 'milestones', id: 'MS', before: { planned_date: '2026-10-12' }, after: { planned_date: '2026-10-01' } };
  const before = structuredClone(d);
  assert.throws(() => savePlanDateChange(d, change), /任务晚于里程碑期限/);
  assert.deepEqual(d, before);
  savePlanDateChange(d, { ...change, after: { planned_date: '2026-10-15' } });
  assert.equal(d.milestones[0].planned_date, '2026-10-15');
  assert.equal(d.milestones[0].actual_date, '2026-10-11');
  assert.deepEqual(d.tasks, before.tasks);
});

test('shortening a node deadline cannot strand an existing active case and block later execution', () => {
  const { d, task } = fixture();
  addCase(d, task);
  validateExecutions(d.tasks, d.quantities, d.tests);
  const before = structuredClone(d), originalTask = task;
  assert.throws(() => savePlanNode(d, { ...task, planned_finish: '2026-10-05' }), /有效用例计划.*2026-10-09.*任务期限/);
  assert.deepEqual(d, before);
  assert.equal(get(d, task.task_id), originalTask);
  validateExecutions(d.tasks, d.quantities, d.tests);
});

test('shortening a deadline cannot leave an already saved day plan outside the task', () => {
  const { d, task } = fixture('手工数量');
  d.quantities.push({ record_id: 'PLAN-1', task_id: task.task_id, record_kind: '日计划',
    business_date: '2026-10-09', quantity: 1, unit: '项' });
  const before = structuredClone(d);
  assert.throws(() => savePlanNode(d, { ...task, planned_finish: '2026-10-05' }), /日计划日期.*2026-10-09/);
  assert.deepEqual(d, before);
});

test('reviewing the affected schedules allows the deadline change without rewriting history', () => {
  const { d, task } = fixture();
  addCase(d, task, { planned_date: '2026-10-04' });
  d.quantities.push({ record_id: 'PLAN-1', task_id: task.task_id, record_kind: '日计划',
    business_date: '2026-10-05', quantity: 1, unit: '项' });
  const history = structuredClone({ baseline: d.baseline, reports: d.reports, cases: d.tests, events: d.quantities });
  const version = d.project.current_plan_version;
  savePlanNode(d, { ...task, planned_finish: '2026-10-05' });
  assert.equal(task.planned_finish, '2026-10-05');
  assert.equal(d.project.current_plan_version, version + 1);
  assert.deepEqual({ baseline: d.baseline, reports: d.reports, cases: d.tests, events: d.quantities }, history);
  validateExecutions(d.tasks, d.quantities, d.tests);
});

test('unrelated legacy scheduling errors do not prevent repairing another task', () => {
  const { d, task, sibling } = fixture();
  addCase(d, task, { planned_date: '2026-10-19' });
  const legacyCase = structuredClone(d.tests);
  savePlanNode(d, { ...sibling, planned_finish: '2026-10-03' });
  assert.equal(sibling.planned_finish, '2026-10-03');
  assert.deepEqual(d.tests, legacyCase);
  assert.equal(task.planned_finish, '2026-10-10');
});

test('inactive case dates and late actual execution are preserved when rescheduling', () => {
  const { d, task } = fixture();
  addCase(d, task, { planned_date: '2026-09-19' });
  addCase(d, task, { record_id: 'OLD-CASE', active: '否', planned_date: '2026-10-09' });
  d.quantities.push({ record_id: 'ACTUAL-1', task_id: task.task_id, record_kind: '实际执行',
    execution_kind: '用例执行', business_date: TODAY, performed_by: 'ENGINEER',
    test_case_id: 'CASE-1', attempt: 1, test_result: '通过' });
  const records = structuredClone({ cases: d.tests, events: d.quantities });
  savePlanNode(d, { ...task, planned_finish: '2026-09-20' });
  assert.equal(task.planned_finish, '2026-09-20');
  assert.deepEqual({ cases: d.tests, events: d.quantities }, records);
  validateExecutions(d.tasks, d.quantities, d.tests);
});

test('restoring a removed task rechecks schedules retained while it was inactive', () => {
  const { d, task } = fixture();
  addCase(d, task);
  setPlanBranchActive(d, task.task_id, false);
  savePlanNode(d, { ...task, planned_finish: '2026-10-05' });
  const before = structuredClone(d);
  assert.throws(() => setPlanBranchActive(d, task.task_id, true), /有效用例计划/);
  assert.deepEqual(d, before);
  savePlanNode(d, { ...task, planned_finish: '2026-10-10' });
  setPlanBranchActive(d, task.task_id, true);
  assert.equal(task.applicability, '适用');
  validateExecutions(d.tasks, d.quantities, d.tests);
});

test('reordering a removed or canceled row reports a clear error without changing siblings', () => {
  for (const state of ['removed', 'canceled']) {
    const { d, task } = fixture();
    if (state === 'removed') setPlanBranchActive(d, task.task_id, false);
    else task.status = '已取消';
    const before = structuredClone(d);
    for (const direction of [-1, 1]) {
      assert.throws(() => reorderPlanNode(d, task.task_id, direction), /请先恢复后调整顺序/);
      assert.deepEqual(d, before);
    }
  }
});
