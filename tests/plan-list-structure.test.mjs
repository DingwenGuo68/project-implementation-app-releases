import test from 'node:test';
import assert from 'node:assert/strict';
import { TODAY } from '../src/data.mjs';
import { blankProject, descendants, planRoots, savePlanNode, setPlanBranchActive } from '../src/project-config.mjs';
import { leafTasks, metrics, snapshot } from '../src/domain.mjs';

const node = (d, name, parent = null, extra = {}) => savePlanNode(d, {
  name, parent_id: parent?.task_id || null,
  node_type: parent ? '小节点' : '大节点',
  planned_start: TODAY, planned_finish: TODAY, ...extra,
});
const action = (d, name, parent, extra = {}) => node(d, name, parent, { node_type: '实施动作', ...extra });
function branchFixture() {
  const d = blankProject('列表计划结构验证'), root = node(d, '现场实施'), group = node(d, '机器人工作', root);
  const a = action(d, '开箱检查', group, { owner_name: '李工' });
  const b = action(d, '入网检查', group, { owner_name: '王工' });
  const otherRoot = node(d, '验收'), other = action(d, '培训', otherRoot, { owner_name: '王工' });
  a.status = '已完成'; a.actual_start = a.actual_finish = TODAY;
  d.quantities.push({ record_id: 'FACT-A', task_id: a.task_id, record_kind: '实际执行', execution_kind: '动作验证', business_date: TODAY, performed_by: '实施人员', test_result: '通过' });
  d.issues.push({ issue_id: 'ISSUE-A', title: '保留问题', description: '人工记录', status: '待处理', severity: 'P2', occurred_at: TODAY, registered_at: TODAY });
  d.links.push({ link_id: 'LINK-A', relation: '问题关联', source_type: 'issues', source_id: 'ISSUE-A', target_type: 'tasks', target_id: b.task_id, status: '有效' });
  return { d, root, group, a, b, otherRoot, other };
}

test('removing a root includes descendants hidden by an owner filter and preserves every execution and problem record', () => {
  const { d, root, a, b, otherRoot, other } = branchFixture();
  const visibleOwnerRows = d.tasks.filter(t => t.owner_name === '李工');
  assert.equal(visibleOwnerRows.length, 1); assert.ok(!visibleOwnerRows.includes(b));
  const branchIds = descendants(d, root.task_id), originals = structuredClone(d.tasks), facts = structuredClone(d.quantities), issues = structuredClone(d.issues), links = structuredClone(d.links);
  setPlanBranchActive(d, root.task_id, false);
  assert.equal(branchIds.size, 4);
  assert.ok(d.tasks.filter(t => branchIds.has(t.task_id)).every(t => t.applicability === '不适用'));
  assert.deepEqual(d.tasks, originals.map(t => branchIds.has(t.task_id) ? { ...t, applicability: '不适用' } : t));
  assert.deepEqual(leafTasks(d).map(t => t.task_id), [other.task_id]);
  assert.deepEqual(planRoots(d).map(t => t.task_id), [otherRoot.task_id]);
  assert.equal(metrics(d).planned, 1); assert.equal(metrics(d).completed, 0);
  assert.equal(a.actual_finish, TODAY);
  assert.deepEqual(d.quantities, facts); assert.deepEqual(d.issues, issues); assert.deepEqual(d.links, links);
});

test('restoring a removed root keeps parent identities and completion facts without producing duplicate work or changing archived numbers', () => {
  const { d, root } = branchFixture(), before = structuredClone(d.tasks), facts = structuredClone(d.quantities), archived = snapshot(d), frozen = JSON.stringify(archived);
  const beforeMetrics = metrics(d), version = d.project.current_plan_version;
  setPlanBranchActive(d, root.task_id, false);
  assert.notDeepEqual(metrics(d), beforeMetrics);
  setPlanBranchActive(d, root.task_id, true);
  assert.deepEqual(d.tasks, before); assert.deepEqual(d.quantities, facts); assert.deepEqual(metrics(d), beforeMetrics);
  assert.equal(d.project.current_plan_version, version + 2);
  assert.equal(new Set(d.tasks.map(t => t.task_id)).size, d.tasks.length);
  assert.equal(new Set(leafTasks(d).map(t => t.task_id)).size, leafTasks(d).length);
  assert.equal(JSON.stringify(archived), frozen);
});

test('a removed child cannot be restored under a removed parent', () => {
  const { d, root, group } = branchFixture();
  setPlanBranchActive(d, root.task_id, false);
  const before = structuredClone(d);
  assert.throws(() => setPlanBranchActive(d, group.task_id, true), /先恢复父节点/);
  assert.deepEqual(d, before);
});

test('executed actions cannot become root summaries or parents and lose their original completion count', () => {
  const { d, a } = branchFixture(), before = structuredClone(d), count = metrics(d).completed;
  assert.throws(() => savePlanNode(d, { ...a, parent_id: null, node_type: '大节点' }), /已执行动作/);
  assert.throws(() => node(d, '错误下级', a), /任务不能作为父节点/);
  assert.deepEqual(d, before); assert.equal(metrics(d).completed, count);
  const summaryType = d.tasks.find(t => t.task_id === a.task_id); summaryType.node_type = '小节点';
  const prior = structuredClone(d);
  assert.throws(() => node(d, '错误下级', summaryType), /父节点已有执行事实/);
  assert.deepEqual(d, prior); assert.equal(metrics(d).completed, count);
});

test('a work node cannot become an implementation action while active or removed historical children still belong to it', () => {
  for (const removed of [false, true]) {
    const d = blankProject('汇总层级转换验证'), root = node(d, '现场实施'), group = node(d, '机器人工作', root), child = action(d, '参数调试', group);
    if (removed) setPlanBranchActive(d, child.task_id, false);
    const before = structuredClone(d);
    assert.throws(() => savePlanNode(d, { ...group, node_type: '实施动作' }), /下级|汇总|实施动作/);
    assert.deepEqual(d, before, removed ? 'removed historical children remain intact' : 'active children remain intact');
    assert.equal(child.parent_id, group.task_id); assert.equal(group.node_type, '小节点');
  }
});

test('current daily quantity and failure summaries exclude removed or cancelled actions while restored work retains the same facts', () => {
  const d = blankProject('数量动作移除验证'), root = node(d, '实施与测试'), group = node(d, '现场工作', root);
  const testTask = action(d, '接口测试', group, { measure: '数量', quantity_source: '手工数量', planned_quantity: 2, unit: '项' });
  const deployment = action(d, '设备调试', group, { category: '设备部署', measure: '数量', quantity_source: '手工数量', planned_quantity: 3, unit: '台' });
  const failureTask = action(d, '流程测试', group, { measure: '数量', quantity_source: '逐项用例', planned_quantity: 1, unit: '项' });
  d.tests.push({ record_id: 'CASE-FAIL', task_id: failureTask.task_id, active: '是', name: '失败用例' });
  d.quantities.push(
    { record_id: 'TEST-QTY', task_id: testTask.task_id, record_kind: '实际执行', execution_kind: '数量确认', business_date: TODAY, performed_by: '实施人员', quantity: 1, unit: '项' },
    { record_id: 'DEPLOY-QTY', task_id: deployment.task_id, record_kind: '实际执行', execution_kind: '数量确认', business_date: TODAY, performed_by: '实施人员', quantity: 2, unit: '台' },
    { record_id: 'FAIL-ATTEMPT', task_id: failureTask.task_id, record_kind: '实际执行', execution_kind: '用例执行', business_date: TODAY, performed_by: '实施人员', test_case_id: 'CASE-FAIL', attempt: 1, test_result: '失败' },
  );
  const archived = snapshot(d), frozen = JSON.stringify(archived), facts = structuredClone(d.quantities), cases = structuredClone(d.tests);
  assert.equal(archived.tests.length, 2); assert.equal(archived.deployments.length, 1); assert.equal(archived.failed, 1);
  setPlanBranchActive(d, root.task_id, false);
  const removed = snapshot(d);
  assert.deepEqual(removed.tests, []); assert.deepEqual(removed.deployments, []); assert.equal(removed.failed, 0);
  assert.deepEqual(d.quantities, facts); assert.deepEqual(d.tests, cases); assert.equal(JSON.stringify(archived), frozen);
  setPlanBranchActive(d, root.task_id, true);
  const restored = snapshot(d);
  assert.deepEqual(restored.tests, archived.tests); assert.deepEqual(restored.deployments, archived.deployments); assert.equal(restored.failed, 1);
  testTask.status = deployment.status = failureTask.status = '已取消';
  const cancelled = snapshot(d);
  assert.deepEqual(cancelled.tests, []); assert.deepEqual(cancelled.deployments, []); assert.equal(cancelled.failed, 0);
});
