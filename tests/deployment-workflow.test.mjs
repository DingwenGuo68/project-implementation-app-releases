import test from 'node:test';
import assert from 'node:assert/strict';
import { TODAY } from '../src/data.mjs';
import { deploymentWorkflow } from '../src/deployment-workflow.mjs';

function setup({ completed = 2, status = '进行中' } = {}) {
  const task = { task_id: 'hardware-action', category: '设备部署', name: '入网与通信检查', applicability: '适用', status,
    measure: '数量', quantity_source: '手工数量', planned_quantity: 2, quantity_precision: 0, unit: '台' };
  return { tasks: [task], issues: [], links: [], tests: [], quantities: completed ? [
    { record_id: 'exec', task_id: task.task_id, record_kind: '实际执行', execution_kind: '数量确认', quantity: completed, unit: '台', business_date: TODAY },
  ] : [] };
}
const workflow = d => deploymentWorkflow(d, d.tasks[0]);
function issue(d, id = 'issue', status = '待处理') {
  const row = { issue_id: id, title: id, status }; d.issues.push(row); return row;
}
function link(d, relation, id = 'issue', extra = {}) {
  const row = { link_id: `link-${d.links.length}`, source_type: 'issues', source_id: id,
    target_type: 'tasks', target_id: d.tasks[0].task_id, relation, status: '有效', effective_date: TODAY, ...extra };
  d.links.push(row); return row;
}

test('full quantity awaits explicit confirmation; the helper never changes stored data', () => {
  const d = setup(), before = structuredClone(d), result = workflow(d);
  assert.equal(result.progress.completed, 2); assert.equal(result.canFinish, true);
  assert.equal(result.status, '进行中'); assert.equal(result.nextStep.kind, 'confirm');
  assert.deepEqual(d, before);
});

test('an ordinary related issue neither blocks confirmation nor changes completion facts', () => {
  const d = setup(); issue(d); link(d, '关联'); link(d, '影响');
  const r = workflow(d);
  assert.equal(r.issues.length, 1); assert.equal(r.canFinish, true);
  assert.equal(r.holds.length, 0); assert.equal(r.blockers.length, 0); assert.equal(r.nextStep.kind, 'confirm');
});

test('full execution quantity and a live blocker remain separate visible facts', () => {
  const d = setup(); issue(d); link(d, '阻隔');
  const r = workflow(d);
  assert.equal(r.progress.completed, 2); assert.equal(r.status, '进行中');
  assert.equal(r.canFinish, false); assert.equal(r.blockers.length, 1); assert.equal(r.nextStep.kind, 'issues');
  assert.match(r.finishHint, /执行数量保留/);
});

test('a closed issue does not automatically release its blocker', () => {
  const d = setup(); issue(d, 'issue', '已关闭'); link(d, '阻隔');
  const r = workflow(d);
  assert.equal(r.blockers.length, 1); assert.equal(r.canFinish, false);
  assert.equal(r.nextStep.kind, 'issues'); assert.equal(r.nextStep.label, '核对并解除阻隔');
});

test('holds and blockers are both returned, without duplicating a shared problem', () => {
  const d = setup({ status: '已完成' }); issue(d); link(d, '关联'); link(d, '阻隔'); link(d, '进度待复核');
  const before = structuredClone(d), r = workflow(d);
  assert.equal(r.status, '待复核'); assert.equal(r.holds.length, 1); assert.equal(r.blockers.length, 1);
  assert.equal(r.issues.length, 1); assert.equal(r.nextStep.kind, 'issues');
  assert.equal(r.canFinish, false); assert.equal(r.progress.completed, 2); assert.deepEqual(d, before);
});

test('closed hold is ready to review while its independent blocker still needs release', () => {
  const d = setup({ status: '已完成' }); issue(d, 'issue', '已关闭'); link(d, '阻隔'); link(d, '进度待复核');
  const r = workflow(d);
  assert.equal(r.readyHolds.length, 1); assert.equal(r.holds.length, 1); assert.equal(r.nextStep.kind, 'review');
  assert.match(r.nextStep.text, /复核不会自动解除/); assert.equal(r.canFinish, false);
});

test('any unfinished impact problem takes priority over a different ready review', () => {
  const d = setup(); issue(d, 'closed', '已关闭'); issue(d, 'open', '已解决');
  link(d, '进度待复核', 'closed'); link(d, '阻隔', 'open');
  const r = workflow(d);
  assert.equal(r.readyHolds.length, 1); assert.equal(r.nextStep.kind, 'issues');
  assert.match(r.nextStep.text, /1 项关联已具备复核前提/);
});

test('a void issue makes its review available and follows existing blocker exclusion rules', () => {
  const d = setup(); issue(d, 'issue', '已作废'); link(d, '阻隔'); link(d, '进度待复核');
  const r = workflow(d);
  assert.equal(r.blockers.length, 0); assert.equal(r.readyHolds.length, 1); assert.equal(r.nextStep.kind, 'review');
});

test('only task-typed blockers with the exact task ID affect this workflow', () => {
  const d = setup(); issue(d);
  link(d, '阻隔', 'issue', { target_type: 'milestones' });
  link(d, '阻隔', 'issue', { target_id: 'another-action' });
  link(d, '阻隔', 'issue', { status: '已解除' });
  const r = workflow(d);
  assert.equal(r.blockers.length, 0); assert.equal(r.issues.length, 0); assert.equal(r.canFinish, true);
});

test('released ordinary relations do not inflate the active associated-issue list', () => {
  const d = setup(); issue(d); link(d, '关联', 'issue', { status: '已解除' });
  assert.equal(workflow(d).issues.length, 0);
});

test('recorded completion is never reconfirmed even after all impacts are released', () => {
  const d = setup({ status: '已完成' }); issue(d, 'issue', '已关闭');
  link(d, '进度待复核', 'issue', { status: '已解除', released_date: TODAY });
  const r = workflow(d);
  assert.equal(r.status, '已完成'); assert.equal(r.canFinish, false); assert.equal(r.nextStep.kind, 'progress');
  assert.equal(r.nextStep.label, '查看执行记录');
});

test('incomplete execution guides progress instead of final confirmation', () => {
  const d = setup({ completed: 1 }), r = workflow(d);
  assert.equal(r.canFinish, false); assert.equal(r.nextStep.kind, 'progress'); assert.match(r.finishHint, /1 \/ 2 台/);
});

test('overall actions have no quantity projection and preserve their existing status', () => {
  const d = setup(); d.tasks[0].category = '硬件实施';
  const r = workflow(d);
  assert.equal(r.progress, null); assert.equal(r.canFinish, false); assert.equal(r.status, '进行中');
  assert.match(r.finishHint, /整体完成条件/);
});

test('inactive, cancelled, and aggregate tasks cannot be offered final confirmation', () => {
  for (const condition of ['inactive', 'cancelled', 'aggregate']) {
    const d = setup();
    if (condition === 'inactive') d.tasks[0].applicability = '不适用';
    if (condition === 'cancelled') d.tasks[0].status = '已取消';
    if (condition === 'aggregate') d.tasks.push({ task_id: 'child', parent_id: d.tasks[0].task_id });
    assert.equal(workflow(d).canFinish, false, condition);
  }
});
