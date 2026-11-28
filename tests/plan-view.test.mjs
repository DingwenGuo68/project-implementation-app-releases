import test from 'node:test';
import assert from 'node:assert/strict';
import { collapsePlanToDepth, planBranches, visiblePlanRows, expandPlanPath, filterCompletedPlanRows } from '../src/plan-view.mjs';
import { blankProject, savePlanNode } from '../src/project-config.mjs';
import { leafTasks, metrics, taskState } from '../src/domain.mjs';

const fixture = () => {
  const d = blankProject('层级展示验证');
  const add = (name, parent, type) => savePlanNode(d, { name, parent_id: parent?.task_id || null, node_type: type || (parent ? '小节点' : '大节点'), planned_start: '2026-10-01', planned_finish: '2026-10-10' });
  const root = add('现场安装'), software = add('软件安装', root), rcs = add('RCS软件部署', software), wms = add('WMS软件部署', software);
  const action = add('集群安装', rcs, '实施动作'), other = add('WMS配置', wms, '实施动作'), second = add('验收');
  action.status = '已完成'; action.actual_finish = '2026-10-01';
  return { d, root, software, rcs, wms, action, other, second };
};

test('folding an arbitrary-depth work node hides all descendants while siblings stay visible', () => {
  const { d, root, rcs, wms, action, other } = fixture(), before = structuredClone(d);
  assert.ok(planBranches(d.tasks).has(rcs.task_id));
  const own = visiblePlanRows(d.tasks, new Set([rcs.task_id]));
  assert.ok(own.includes(rcs)); assert.ok(own.includes(wms)); assert.ok(own.includes(other)); assert.ok(!own.includes(action));
  const branch = visiblePlanRows(d.tasks, new Set([root.task_id]));
  assert.equal(branch.length, 2); assert.ok(branch.includes(root)); assert.deepEqual(d, before);
});

test('depth controls use parent identities even after PM changes WBS or inserts nested work nodes', () => {
  const { d, root, software, rcs, wms, second } = fixture();
  rcs.wbs = 'custom-display';
  assert.deepEqual(visiblePlanRows(d.tasks, collapsePlanToDepth(d.tasks, 1)), [root, second]);
  assert.deepEqual(visiblePlanRows(d.tasks, collapsePlanToDepth(d.tasks, 2)), [root, software, second]);
  assert.deepEqual(visiblePlanRows(d.tasks, collapsePlanToDepth(d.tasks, 3)), [root, software, rcs, wms, second]);
  assert.deepEqual(visiblePlanRows(d.tasks, collapsePlanToDepth(d.tasks)), d.tasks);
});

test('opening a newly added child expands its complete path without opening unrelated branches or changing progress', () => {
  const { d, rcs, wms, action } = fixture(), before = structuredClone(d), counts = metrics(d, '2026-10-10'), leaves = leafTasks(d);
  const folded = collapsePlanToDepth(d.tasks, 1), opened = expandPlanPath(d.tasks, folded, rcs.task_id);
  assert.ok(visiblePlanRows(d.tasks, opened).includes(action)); assert.ok(opened.has(wms.task_id)); assert.ok(!opened.has(rcs.task_id));
  assert.deepEqual(metrics(d, '2026-10-10'), counts); assert.deepEqual(leafTasks(d), leaves); assert.deepEqual(d, before);
});

test('filtered branches do not reintroduce excluded records, and inactive fold IDs have no effect', () => {
  const { d, root, software, rcs, action } = fixture();
  const filtered = [root, software, rcs, action];
  assert.deepEqual(visiblePlanRows(filtered, new Set(['retired-id'])), filtered);
  assert.deepEqual(visiblePlanRows(filtered, new Set([software.task_id])), [root, software]);
  assert.deepEqual(expandPlanPath(filtered, new Set([software.task_id]), 'unknown'), new Set([software.task_id]));
});

test('confirming a leaf work node never changes the default visible tree or existing folds', () => {
  const { d, rcs, action } = fixture();
  action.node_type = '小节点'; action.status = '未开始'; action.actual_finish = '';
  const folded = new Set([rcs.task_id]), foldBefore = new Set(folded);
  const treeBefore = filterCompletedPlanRows(d.tasks).rows.map(t => t.task_id);
  const visibleBefore = visiblePlanRows(d.tasks, folded).map(t => t.task_id);
  action.status = '已完成'; action.actual_start = '2026-10-01'; action.actual_finish = '2026-10-02';
  const result = filterCompletedPlanRows(d.tasks);
  assert.deepEqual(result.rows.map(t => t.task_id), treeBefore); assert.equal(result.hiddenCount, 0);
  assert.deepEqual(visiblePlanRows(result.rows, folded).map(t => t.task_id), visibleBefore);
  assert.deepEqual(folded, foldBefore);
  assert.ok(visiblePlanRows(result.rows, expandPlanPath(d.tasks, folded, rcs.task_id)).includes(action));
  assert.equal(taskState(rcs, d).status, '已完成');
});

test('explicitly hiding complete leaves preserves all summary levels and unfinished sibling actions', () => {
  const { d, root, software, rcs, action, other } = fixture();
  const completedIds = new Set([root.task_id, software.task_id, rcs.task_id, action.task_id]);
  const before = structuredClone(d), result = filterCompletedPlanRows(d.tasks, completedIds);
  assert.equal(result.hiddenCount, 1); assert.ok(!result.rows.includes(action));
  assert.ok(result.rows.includes(root)); assert.ok(result.rows.includes(software)); assert.ok(result.rows.includes(rcs));
  assert.ok(result.rows.includes(other)); assert.deepEqual(d, before);
});

test('summary rows with all displayed children hidden have no nonfunctional fold arrow', () => {
  const { d, root, software, rcs, wms, action, other } = fixture();
  const { rows } = filterCompletedPlanRows(d.tasks, new Set([action.task_id]));
  const branches = planBranches(rows);
  assert.ok(!branches.has(rcs.task_id)); assert.ok(branches.has(root.task_id));
  assert.ok(branches.has(software.task_id)); assert.ok(branches.has(wms.task_id));
  assert.ok(rows.includes(rcs)); assert.ok(rows.includes(other));
  assert.ok(planBranches(filterCompletedPlanRows(d.tasks).rows).has(rcs.task_id));
});

test('restoring completed leaves preserves actual dates, links, archived metrics and project progress', () => {
  const { d, action } = fixture();
  action.actual_start = '2026-10-01';
  d.links.push({ link_id: 'view-proof-link', target_type: 'tasks', target_id: action.task_id, source_type: 'issues', source_id: 'view-proof-issue', relation: '相关', status: '有效' });
  d.reports.push({ record_id: 'view-proof-archive', snapshot: { task_count: 2, completed_count: 1 } });
  const before = structuredClone(d), counts = metrics(d, '2026-10-10'), leaves = leafTasks(d);
  const hidden = filterCompletedPlanRows(d.tasks, new Set([action.task_id]));
  assert.ok(!hidden.rows.includes(action));
  const restored = filterCompletedPlanRows(d.tasks);
  assert.ok(restored.rows.includes(action)); assert.equal(restored.hiddenCount, 0);
  assert.equal(action.actual_finish, '2026-10-01'); assert.equal(taskState(action, d).status, '已完成');
  assert.deepEqual(metrics(d, '2026-10-10'), counts); assert.deepEqual(leafTasks(d), leaves); assert.deepEqual(d, before);
});

test('owner filtering never turns a real parent into a completed leaf', () => {
  const { d, root, software, rcs, action } = fixture();
  const ownerFiltered = [root, software, rcs];
  const result = filterCompletedPlanRows(ownerFiltered, new Set([rcs.task_id, action.task_id]), d.tasks);
  assert.deepEqual(result.rows, ownerFiltered); assert.equal(result.hiddenCount, 0);
  assert.ok(!planBranches(result.rows).has(rcs.task_id));
});

test('a parent whose children were removed still keeps context instead of becoming a hidden leaf', () => {
  const { d, root, software, rcs, action, second } = fixture();
  action.applicability = '不适用'; action.status = '已取消';
  const displayed = [root, software, rcs, second], before = structuredClone(d);
  const result = filterCompletedPlanRows(displayed, new Set([rcs.task_id, second.task_id]), d.tasks);
  assert.deepEqual(result.rows, displayed); assert.equal(result.hiddenCount, 0);
  assert.ok(!planBranches(result.rows).has(rcs.task_id)); assert.ok(!planBranches(result.rows).has(second.task_id));
  assert.deepEqual(d, before);
});
