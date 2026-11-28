import test from 'node:test';
import assert from 'node:assert/strict';
import { planTemplateContent, planTemplateSummary, buildReferencePlan } from '../src/plan-template.mjs';
import { blankProject, createProject, applyPlanTemplate, savePlanNode, reorderPlanNode, setPlanBranchActive } from '../src/project-config.mjs';
import { schema } from '../src/data.mjs';
import { leafTasks, metrics } from '../src/domain.mjs';
import { validatePlan } from '../data-model/engineering/rules.mjs';

const start = '2026-10-01', finish = '2026-12-31';

test('full initialization includes the original plan and all classified actions under one parent each', () => {
  assert.deepEqual(planTemplateSummary(), { roots: 10, minors: 56, proposed: 17, actions: 156, total: 222 });
  const d = createProject('参考计划项目', { plan_mode: 'full', start, finish });
  assert.equal(d.tasks.length, 222);
  assert.equal(new Set(d.tasks.map(t => t.task_id)).size, 222);
  assert.equal(d.modules.length, 1);
  assert.equal(d.modules[0].capability, 'plan');
  assert.equal(d.project.planned_start, start);
  assert.equal(d.project.planned_finish, finish);
  assert.ok(validatePlan(d.tasks));
  const defs = planTemplateContent(), acts = d.tasks.filter(t => t.node_type === '实施动作');
  for (const seed of schema.seeds) {
    const row = d.tasks.find(t => t.wbs === seed.wbs);
    assert.ok(row, 'original plan node ' + seed.wbs);
    assert.match(row.notes, /来源原名/);
  }
  assert.equal(acts.length, defs.actions.length);
  for (const action of defs.actions) {
    const rows = acts.filter(t => t.library_id === action.key);
    assert.equal(rows.length, 1);
    const parent = d.tasks.find(t => t.task_id === rows[0].parent_id);
    assert.ok(parent.notes.split('；').includes('参考项 ' + action.parent));
    assert.equal(rows[0].major_no, Number(action.parent.split('.')[0]));
  }
  for (const key of ['devices', 'scopes', 'members', 'quantities', 'tests', 'issues', 'systems', 'milestones', 'links', 'reports', 'baseline']) assert.deepEqual(d[key], []);
  assert.ok(d.tasks.every(t => t.status === '未开始' && t.applicability === '适用' && t.measure === '完成确认' && !t.actual_start && !t.actual_finish && !t.owner_name && !t.scope_id && !t.planned_quantity));
  const count = metrics(d, finish);
  assert.equal(count.planned, leafTasks(d).length);
  assert.equal(count.completed, 0);
  assert.equal(count.planned, new Set(leafTasks(d).map(t => t.task_id)).size);
});

test('PM can choose skeleton or blank without seeding equipment, and the catalog never changes', () => {
  const source = structuredClone(planTemplateContent());
  const skeleton = createProject('仅节点', { plan_mode: 'skeleton', start, finish });
  assert.equal(skeleton.tasks.length, 49);
  assert.equal(skeleton.tasks.filter(t => t.node_type === '实施动作').length, 0);
  assert.deepEqual(planTemplateSummary('skeleton'), { roots: 10, minors: 39, proposed: 0, actions: 0, total: 49 });
  const blank = createProject('空白', { plan_mode: 'blank' });
  assert.deepEqual(blank.tasks, []); assert.deepEqual(blank.modules, []);
  const another = createProject('另一个项目', { plan_mode: 'full', start, finish });
  assert.notEqual(another.tasks[0].task_id, skeleton.tasks[0].task_id);
  another.tasks[0].name = '项目自定义名称';
  assert.deepEqual(planTemplateContent(), source);
});

test('invalid initialization is atomic and an existing plan cannot be overwritten, even after all branches are removed', () => {
  const d = blankProject(), before = structuredClone(d);
  for (const dates of [['', finish], [start, ''], ['2026-02-30', finish], [finish, start]]) {
    assert.throws(() => applyPlanTemplate(d, ...dates));
    assert.deepEqual(d, before);
  }
  assert.throws(() => applyPlanTemplate(d, start, finish, 'unknown'), /初始化方式/);
  assert.deepEqual(d, before);
  applyPlanTemplate(d, start, finish);
  const after = structuredClone(d);
  assert.throws(() => applyPlanTemplate(d, start, finish), /已有计划/);
  assert.deepEqual(d, after);
  for (const root of d.tasks.filter(t => !t.parent_id)) setPlanBranchActive(d, root.task_id, false);
  assert.throws(() => applyPlanTemplate(d, start, finish), /已有计划/);
});

test('reference branches remain editable and recoverable, with stable completion history and no duplicated progress', () => {
  const d = createProject('可裁剪项目', { plan_mode: 'full', start, finish });
  const node = d.tasks.find(t => t.wbs === '7.6'), action = d.tasks.find(t => t.library_id === 'LIB-X034');
  action.status = '已完成'; action.actual_start = start; action.actual_finish = start;
  const completed = structuredClone(action), count = metrics(d, finish).planned;
  setPlanBranchActive(d, node.task_id, false);
  assert.equal(metrics(d, finish).planned, count - 5);
  assert.equal(action.actual_finish, start);
  setPlanBranchActive(d, node.task_id, true);
  assert.deepEqual(action, completed);
  assert.equal(metrics(d, start).completed, 1);
  const added = savePlanNode(d, { name: '新车型现场检查', parent_id: node.task_id, node_type: '实施动作', planned_start: start, planned_finish: '2026-10-10' });
  assert.equal(added.parent_id, node.task_id);
  assert.equal(metrics(d, finish).planned, count + 1);
  assert.equal(metrics(d, start).completed, 1);
});

test('reference preparation work is not invented test cases, and shared component variants can be reviewed by source', () => {
  const rows = buildReferencePlan(start, finish);
  const prep = rows.filter(t => t.library_id?.startsWith('LIB-U'));
  assert.equal(prep.length, 6);
  assert.ok(prep.every(t => !t.planned_quantity && !t.quantity_source && t.major_no === 8));
  const a = rows.find(t => t.library_id === 'LIB-X116'), b = rows.find(t => t.library_id === 'LIB-X129');
  assert.notEqual(a.name, b.name);
  assert.match(a.notes, /RCS产品包安装/);
  assert.match(b.notes, /iWms产品包安装/);
  assert.match(a.detail, /共享组件只实例化一次/);
});

test('PM renaming and reordering refresh stored display names and order while preserving reference and task identity', () => {
  const d = createProject('修改参考计划', { plan_mode: 'full', start, finish });
  const node = d.tasks.find(t => t.wbs === '7.6'), action = d.tasks.find(t => t.library_id === 'LIB-X034');
  const id = action.task_id, source = action.library_id, notes = action.notes, priorOrder = action.display_order;
  savePlanNode(d, { ...node, name: '实际项目机器人实施' });
  assert.equal(action.parent_name, '实际项目机器人实施');
  reorderPlanNode(d, id, -1);
  assert.equal(action.display_order, priorOrder - 1);
  assert.equal(action.sort_order, action.display_order - 1);
  assert.equal(action.task_id, id); assert.equal(action.library_id, source); assert.equal(action.notes, notes);
});

test('software reference actions use software deployment subnodes, with source names retained and consistent WBS ordering', () => {
  const rows = buildReferencePlan(start, finish), software = rows.find(t => t.wbs === '7.7');
  const rcs = rows.find(t => t.wbs === '7.7.1'), wms = rows.find(t => t.wbs === '7.7.2');
  assert.equal(rcs.name, 'RCS软件部署'); assert.equal(wms.name, 'WMS软件部署（iWMS）');
  assert.equal(rcs.parent_id, software.task_id); assert.equal(wms.parent_id, software.task_id);
  assert.equal(rows.filter(t => t.parent_id === rcs.task_id).length, 20);
  assert.equal(rows.filter(t => t.parent_id === wms.task_id).length, 23);
  assert.equal(rows.find(t => t.library_id === 'LIB-X060').parent_id, software.task_id);
  assert.equal(rows.find(t => t.library_id === 'LIB-X061').parent_id, software.task_id);
  assert.equal(rows.find(t => t.library_id === 'LIB-X067').name, '集群包上传（dre）');
  assert.match(rows.find(t => t.library_id === 'LIB-X067').notes, /来源原名：RCS-2000部署 \/ 集群包上传/);
  assert.match(rows.find(t => t.library_id === 'LIB-X067').notes, /RCS-2000安装部署/);
  for (const row of rows) {
    assert.equal(Number(row.wbs.split('.').at(-1)), row.display_order);
    assert.equal(row.sort_order, row.display_order - 1);
  }
  assert.equal(rows.filter(t => t.node_type === '实施动作').length, 156);
});

test('category/action titles become shared work nodes while literal slashes and source facts remain intact', () => {
  const defs = planTemplateContent(), rows = buildReferencePlan(start, finish);
  const groups = defs.nodes.filter(n => n.hierarchy_group);
  assert.equal(groups.length, 16);
  assert.equal(new Set(groups.map(n => n.hierarchy_group.key)).size, 16);
  assert.equal(groups.filter(n => n.hierarchy_group.legacy_parent === '7.7').length, 13);
  assert.equal(groups.filter(n => n.hierarchy_group.legacy_parent === '7.8').length, 3);
  assert.ok(defs.actions.every(a => !a.name.includes(' / ')));
  assert.equal(defs.actions.find(a => a.key === 'LIB-X055').name, '亮/灭灯压力测试');
  assert.equal(defs.nodes.find(n => n.key === '4.2').name, '欧洲货架/围栏生产');
  const marker = key => rows.find(row => row.notes.split('；').includes('参考项 ' + key));
  for (const group of groups) {
    const node = marker(group.key), legacyParent = marker(group.hierarchy_group.legacy_parent);
    assert.ok(node); assert.ok(legacyParent);
    assert.equal(node.node_type, '小节点');
    assert.equal(node.parent_id, legacyParent.task_id);
    assert.ok(group.proposed && group.full_only && group.source_path);
    const actions = defs.actions.filter(a => a.parent === group.key);
    assert.ok(actions.length);
    assert.equal(rows.filter(t => t.parent_id === node.task_id).length, actions.length);
    for (const action of actions) {
      const leaf = rows.find(t => t.library_id === action.key);
      assert.equal(leaf.parent_id, node.task_id);
      assert.equal(leaf.name, action.name);
      assert.ok(leaf.notes.includes('来源原名：' + action.source_name));
      assert.ok(leaf.notes.includes(action.source_path));
      assert.ok(leaf.detail.startsWith(action.detail));
    }
  }
  const service = marker('7.7.3'), platform = marker('7.7.4');
  assert.equal(service.name, '服务配置'); assert.equal(platform.name, '平台基础配置');
  assert.equal(rows.find(t => t.library_id === 'LIB-X261').name, 'RCS能力集');
  assert.equal(rows.find(t => t.library_id === 'LIB-X274').parent_id, service.task_id);
  assert.equal(rows.find(t => t.library_id === 'LIB-X276').name, 'AMR配置');
  assert.equal(rows.find(t => t.library_id === 'LIB-X276').parent_id, platform.task_id);
  assert.equal(marker('7.8.2').name, '地图编辑');
  assert.equal(rows.find(t => t.library_id === 'LIB-X144').name, '基础元素配置');
  assert.equal(rows.find(t => t.library_id === 'LIB-X144').parent_id, marker('7.8.2').task_id);
  assert.equal(rows.filter(t => t.node_type === '实施动作').length, 156);
});
