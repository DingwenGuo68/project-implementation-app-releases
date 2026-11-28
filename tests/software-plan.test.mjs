import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, reindexPlan, savePlanNode, setPlanBranchActive } from '../src/project-config.mjs';
import { planTemplateContent } from '../src/plan-template.mjs';
import { previewSoftwareHierarchy, applySoftwareHierarchy } from '../src/software-plan.mjs';
import { leafTasks, metrics } from '../src/domain.mjs';

const start = '2026-10-01', finish = '2026-12-31';
const origin = new Map(planTemplateContent().actions.map(a => [a.key, a]));
function oldPlan() {
  const d = createProject('旧版平铺计划', { plan_mode: 'full', start, finish });
  const parent = d.tasks.find(t => t.wbs === '7.7');
  const groups = d.tasks.filter(t => t.parent_id === parent.task_id && ['RCS软件部署', 'WMS软件部署（iWMS）'].includes(t.name));
  for (const t of d.tasks.filter(t => groups.some(g => g.task_id === t.parent_id))) {
    t.parent_id = parent.task_id;
    t.name = origin.get(t.library_id).source_name;
  }
  d.tasks = d.tasks.filter(t => !groups.includes(t));
  d.tasks.filter(t => t.parent_id === parent.task_id).forEach((t, i) => t.sort_order = i);
  reindexPlan(d);
  return d;
}

test('preview is read-only and categorizes 43 known flat software actions into two subnodes', () => {
  const d = oldPlan(), before = structuredClone(d), plan = previewSoftwareHierarchy(d);
  assert.deepEqual(d, before);
  assert.equal(plan.actionCount, 43); assert.equal(plan.newGroupCount, 2);
  assert.deepEqual(plan.groups.map(g => [g.name, g.action_count]), [['RCS软件部署', 20], ['WMS软件部署（iWMS）', 23]]);
  assert.ok(plan.groups.every(g => g.active_count === g.action_count && g.removed_count === 0));
  assert.ok(plan.groups.every(g => g.planned_start === start && g.planned_finish === finish));
});

test('explicit correction preserves task identity, execution, relations, owners, dates, title and archived counts', () => {
  const d = oldPlan(), a = d.tasks.find(t => t.library_id === 'LIB-X067');
  a.status = '已完成'; a.actual_start = '2026-10-02'; a.actual_finish = '2026-10-03';
  a.owner_name = '原实施人员'; a.name = '项目自行命名的RCS上传步骤'; a.detail = '原项目完成标准';
  a.planned_start = '2026-10-02'; a.planned_finish = '2026-10-05';
  const wms = d.tasks.filter(t => origin.get(t.library_id)?.parent === '7.7.2');
  for (const t of wms) { t.planned_start = '2026-10-09'; t.planned_finish = '2026-11-08'; }
  d.quantities.push({ record_id: 'original-execution', task_id: a.task_id, record_kind: '实际执行', execution_kind: '动作验证', test_result: '通过', business_date: '2026-10-03', performed_by: '原实施人员' });
  d.links.push({ record_id: 'original-system-link', relation: '关联', source_type: 'systems', source_id: 'system-1', target_type: 'tasks', target_id: a.task_id, status: '有效' });
  d.issues.push({ issue_id: 'issue-1', title: '原问题', status: '已解决' });
  d.reports.push({ record_id: 'report-1', snapshot: { tasks_completed: 1, planVersion: 2 } });
  const before = structuredClone(d), records = { quantities: d.quantities, links: d.links, issues: d.issues, reports: d.reports };
  const priorMetrics = metrics(d, finish), priorLeaves = leafTasks(d).length, version = d.project.current_plan_version;
  applySoftwareHierarchy(d, { role: '项目经理' });
  assert.equal(d.tasks.length, before.tasks.length + 2);
  assert.equal(d.project.current_plan_version, version + 1);
  assert.equal(leafTasks(d).length, priorLeaves);
  assert.equal(metrics(d, finish).planned, priorMetrics.planned); assert.equal(metrics(d, finish).completed, priorMetrics.completed);
  const structural = new Set(['parent_id', 'parent_name', 'wbs', 'sort_order', 'display_order']);
  for (const old of before.tasks) {
    const current = d.tasks.find(t => t.task_id === old.task_id);
    assert.ok(current);
    for (const key of Object.keys(old).filter(k => !structural.has(k))) assert.deepEqual(current[key], old[key], old.name + ':' + key);
  }
  for (const [key, identity] of Object.entries(records)) {
    assert.equal(d[key], identity); assert.deepEqual(d[key], before[key]);
  }
  const corrected = d.tasks.find(t => t.task_id === a.task_id), group = d.tasks.find(t => t.task_id === corrected.parent_id);
  assert.equal(group.name, 'RCS软件部署'); assert.equal(group.major_no, 7); assert.equal(corrected.parent_name, group.name);
  const wmsGroup = d.tasks.find(t => t.name === 'WMS软件部署（iWMS）');
  assert.equal(wmsGroup.planned_start, '2026-10-09'); assert.equal(wmsGroup.planned_finish, '2026-11-08');
  assert.equal(d.tasks.find(t => t.library_id === 'LIB-X060').parent_id, group.parent_id);
});

test('correction is idempotent, never infers user-created tasks by their names and respects PM reparenting', () => {
  const d = oldPlan(), parent = d.tasks.find(t => t.wbs === '7.7'), moved = d.tasks.find(t => t.library_id === 'LIB-X067');
  const other = d.tasks.find(t => t.wbs === '8.2');
  savePlanNode(d, { ...moved, parent_id: other.task_id });
  const user = savePlanNode(d, { name: 'RCS-2000部署 / 自定义步骤', node_type: '实施动作', parent_id: parent.task_id, planned_start: start, planned_finish: finish });
  assert.equal(previewSoftwareHierarchy(d).actionCount, 42);
  applySoftwareHierarchy(d);
  assert.equal(d.tasks.find(t => t.task_id === moved.task_id).parent_id, other.task_id);
  assert.equal(d.tasks.find(t => t.task_id === moved.task_id).major_no, 8);
  assert.equal(d.tasks.find(t => t.task_id === user.task_id).parent_id, parent.task_id);
  const after = structuredClone(d), again = applySoftwareHierarchy(d);
  assert.equal(again.actionCount, 0); assert.deepEqual(d, after);
});

test('removed actions and custom siblings keep their state; removed parents are left untouched', () => {
  const d = oldPlan(), parent = d.tasks.find(t => t.wbs === '7.7'), a = d.tasks.find(t => t.library_id === 'LIB-X067');
  a.applicability = '不适用';
  const sibling = savePlanNode(d, { name: '已移除的现场软件检查', node_type: '小节点', parent_id: parent.task_id, planned_start: start, planned_finish: finish });
  setPlanBranchActive(d, sibling.task_id, false);
  const count = leafTasks(d).length;
  assert.equal(previewSoftwareHierarchy(d).groups[0].removed_count, 1);
  applySoftwareHierarchy(d);
  assert.equal(d.tasks.find(t => t.task_id === a.task_id).applicability, '不适用');
  assert.equal(d.tasks.find(t => t.task_id === sibling.task_id).applicability, '不适用');
  assert.equal(leafTasks(d).length, count);
  const removed = oldPlan(), removedParent = removed.tasks.find(t => t.wbs === '7.7');
  setPlanBranchActive(removed, removedParent.task_id, false);
  const before = structuredClone(removed);
  assert.equal(applySoftwareHierarchy(removed).actionCount, 0); assert.deepEqual(removed, before);
});

test('conflicts, wrong role and invalid plan dates fail without partially changing the original', () => {
  const d = oldPlan(), parent = d.tasks.find(t => t.wbs === '7.7');
  const custom = savePlanNode(d, { name: 'WMS软件部署（iWMS）', node_type: '小节点', parent_id: parent.task_id, planned_start: start, planned_finish: finish });
  setPlanBranchActive(d, custom.task_id, false);
  const conflict = structuredClone(d);
  assert.throws(() => applySoftwareHierarchy(d), /已有.*节点/); assert.deepEqual(d, conflict);
  const role = oldPlan(), roleBefore = structuredClone(role);
  assert.throws(() => applySoftwareHierarchy(role, { role: '技术实施' }), /PM/); assert.deepEqual(role, roleBefore);
  const invalid = oldPlan(); invalid.tasks.find(t => t.library_id === 'LIB-X067').planned_finish = '2027-01-01';
  const invalidBefore = structuredClone(invalid);
  assert.throws(() => applySoftwareHierarchy(invalid), /日期超出/); assert.deepEqual(invalid, invalidBefore);
  const completedParent = oldPlan(); completedParent.tasks.find(t => t.wbs === '7.7').actual_finish = start;
  const completedBefore = structuredClone(completedParent);
  assert.throws(() => applySoftwareHierarchy(completedParent), /自身执行事实/); assert.deepEqual(completedParent, completedBefore);
});

test('a renamed original software parent stays recognized while unrelated historical invalid data causes no empty preview error', () => {
  const d = oldPlan(), parent = d.tasks.find(t => t.wbs === '7.7'); parent.name = '项目的软件实施';
  assert.equal(previewSoftwareHierarchy(d).actionCount, 43);
  applySoftwareHierarchy(d);
  assert.ok(d.tasks.filter(t => ['RCS软件部署', 'WMS软件部署（iWMS）'].includes(t.name)).every(t => t.parent_name === parent.name));
  const noCandidate = createProject('已有合理层级', { plan_mode: 'full', start, finish });
  noCandidate.tasks.find(t => t.node_type === '实施动作').planned_finish = '';
  assert.deepEqual(previewSoftwareHierarchy(noCandidate), { groups: [], actionCount: 0, newGroupCount: 0 });
});

test('new software group dates fit active work, and restoring removed work widens them again', () => {
  const d = createProject('恢复窗口验证', { plan_mode: 'skeleton', start, finish });
  const parent = d.tasks.find(t => t.wbs === '7.7');
  savePlanNode(d, { name: '活跃的RCS动作', parent_id: parent.task_id, node_type: '实施动作', library_id: 'LIB-X067', planned_start: '2026-10-05', planned_finish: '2026-10-10' });
  const removed = savePlanNode(d, { name: '已移除的RCS动作', parent_id: parent.task_id, node_type: '实施动作', library_id: 'LIB-X068', planned_start: start, planned_finish: finish });
  setPlanBranchActive(d, removed.task_id, false);
  const priorCount = leafTasks(d).length;
  const preview = previewSoftwareHierarchy(d);
  assert.equal(preview.groups[0].planned_start, '2026-10-05'); assert.equal(preview.groups[0].planned_finish, '2026-10-10');
  applySoftwareHierarchy(d);
  const current = d.tasks.find(t => t.task_id === removed.task_id), group = d.tasks.find(t => t.task_id === current.parent_id);
  assert.equal(group.planned_start, '2026-10-05'); assert.equal(group.planned_finish, '2026-10-10');
  assert.equal(current.applicability, '不适用'); assert.equal(leafTasks(d).length, priorCount);
  assert.doesNotThrow(() => setPlanBranchActive(d, removed.task_id, true));
  assert.equal(current.applicability, '适用'); assert.equal(leafTasks(d).length, priorCount + 1);
});

test('out-of-window removed history is preserved without expanding the software parent or new group dates', () => {
  const d = createProject('历史超窗验证', { plan_mode: 'skeleton', start, finish });
  const parent = d.tasks.find(t => t.wbs === '7.7');
  savePlanNode(d, { name: '活跃的RCS动作', parent_id: parent.task_id, node_type: '实施动作', library_id: 'LIB-X067', planned_start: '2026-10-05', planned_finish: '2026-10-10' });
  const removed = savePlanNode(d, { name: '旧排期已移除动作', parent_id: parent.task_id, node_type: '实施动作', library_id: 'LIB-X068', planned_start: start, planned_finish: finish });
  setPlanBranchActive(d, removed.task_id, false);
  removed.planned_start = '2026-09-01'; removed.planned_finish = '2027-01-15';
  const history = structuredClone(removed), parentDates = [parent.planned_start, parent.planned_finish];
  applySoftwareHierarchy(d);
  const current = d.tasks.find(t => t.task_id === removed.task_id), group = d.tasks.find(t => t.task_id === current.parent_id), currentParent = d.tasks.find(t => t.task_id === parent.task_id);
  assert.deepEqual([currentParent.planned_start, currentParent.planned_finish], parentDates);
  assert.deepEqual([group.planned_start, group.planned_finish], ['2026-10-05', '2026-10-10']);
  assert.equal(current.planned_start, history.planned_start); assert.equal(current.planned_finish, history.planned_finish);
  assert.equal(current.applicability, '不适用');
});
