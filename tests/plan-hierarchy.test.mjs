import test from 'node:test';
import assert from 'node:assert/strict';
import reference from '../data-model/reference/plan-template.json' with { type: 'json' };
import { createProject, reindexPlan, savePlanNode, setPlanBranchActive } from '../src/project-config.mjs';
import { previewPlanHierarchy, applyPlanHierarchy } from '../src/plan-hierarchy.mjs';
import { applySoftwareHierarchy } from '../src/software-plan.mjs';
import { leafTasks, metrics } from '../src/domain.mjs';

const start = '2026-10-01', finish = '2026-12-31';
const origins = new Map(reference.actions.map(a => [a.key, a]));
function oldPlan() {
  const d = createProject('原平铺计划', { plan_mode: 'full', start, finish });
  const groups = d.tasks.filter(t => t.hierarchy_group);
  for (const group of groups) {
    const target = d.tasks.find(t => t.wbs === group.hierarchy_group.legacy_parent);
    for (const action of d.tasks.filter(t => t.parent_id === group.task_id)) {
      action.parent_id = target.task_id;
      action.name = origins.get(action.library_id).source_name;
      // v0.4.6 already normalized this one applicability note, while the source
      // retained its historical 通道 / 可选 wording.
      if (action.library_id === 'LIB-X493') action.name = '基础配置 / 通道配置（可选）';
    }
  }
  d.tasks = d.tasks.filter(t => !groups.includes(t));
  d.tasks.forEach((t, i) => { t.sort_order = i; });
  reindexPlan(d);
  return d;
}

test('v0.4.5 preview covers all 117 category actions in 16 groups without changing records', () => {
  const d = oldPlan(), before = structuredClone(d), preview = previewPlanHierarchy(d);
  assert.deepEqual(d, before);
  assert.equal(preview.newGroupCount, 16);
  assert.equal(preview.actionCount, 117);
  assert.equal(preview.renameCount, 117);
  assert.equal(preview.groups.find(g => g.key === 'rcs').action_count, 20);
  assert.equal(preview.groups.find(g => g.key === 'wms').action_count, 23);
  assert.ok(preview.groups.some(g => g.name === '服务配置'));
  assert.ok(preview.groups.some(g => g.name === '平台基础配置'));
  assert.ok(preview.groups.every(g => g.samples.length && g.samples.every(s => s.original_name !== s.name)));
});

test('v0.4.6 software-only correction reuses the 2 marked groups and adds 14 remaining categories', () => {
  const d = oldPlan(); applySoftwareHierarchy(d);
  const oldGroups = d.tasks.filter(t => /software\.plan\.v1/.test(t.notes || ''));
  const count = d.tasks.length, version = d.project.current_plan_version;
  const preview = previewPlanHierarchy(d);
  assert.equal(preview.actionCount, 117); assert.equal(preview.renameCount, 117);
  assert.equal(preview.newGroupCount, 14);
  assert.ok(preview.groups.filter(g => ['rcs', 'wms'].includes(g.key)).every(g => g.rename_only && g.reused));
  applyPlanHierarchy(d);
  assert.equal(d.tasks.length, count + 14);
  assert.equal(d.project.current_plan_version, version + 1);
  assert.ok(oldGroups.every(g => d.tasks.some(t => t.task_id === g.task_id)));
  for (const group of d.tasks.filter(t => ['rcs', 'wms'].includes(t.hierarchy_group?.key) || /software\.plan\.v1/.test(t.notes || ''))) {
    assert.ok(d.tasks.filter(t => t.parent_id === group.task_id).every(t => !t.name.includes(' / ')));
  }
  const after = structuredClone(d);
  assert.deepEqual(applyPlanHierarchy(d), { groups: [], actionCount: 0, newGroupCount: 0, renameCount: 0 });
  assert.deepEqual(d, after);
});

test('new full template is already hierarchical and a no-op does not validate unrelated old errors', () => {
  const d = createProject('新层级模板', { plan_mode: 'full', start, finish });
  d.tasks.find(t => t.node_type === '实施动作').planned_finish = '';
  const before = structuredClone(d);
  assert.deepEqual(previewPlanHierarchy(d), { groups: [], actionCount: 0, newGroupCount: 0, renameCount: 0 });
  assert.deepEqual(applyPlanHierarchy(d), { groups: [], actionCount: 0, newGroupCount: 0, renameCount: 0 });
  assert.deepEqual(d, before);
});

test('splitting preserves identity, dates, people, measurements, links, facts, notes and frozen report numbers', () => {
  const d = oldPlan(), action = d.tasks.find(t => t.library_id === 'LIB-X067');
  action.status = '已完成'; action.actual_start = '2026-10-02'; action.actual_finish = '2026-10-03';
  action.owner_name = '实施甲'; action.owner_id = 'person-a'; action.detail = '原项目标准'; action.notes += '；用户备注';
  action.planned_start = '2026-10-02'; action.planned_finish = '2026-10-08';
  action.performer_ids = ['person-a', 'person-b'];
  d.quantities.push({ record_id: 'fact-1', task_id: action.task_id, record_kind: '实际执行', execution_kind: '动作验证', test_result: '通过', business_date: '2026-10-03', performed_by: '实施甲' });
  d.links.push({ record_id: 'link-1', relation: '关联', source_type: 'systems', source_id: 'sys-1', target_type: 'tasks', target_id: action.task_id, status: '有效' });
  d.reports.push({ record_id: 'report-1', snapshot: { tasks_completed: 1, planVersion: 2 } });
  const before = structuredClone(d), counts = metrics(d, finish), leafCount = leafTasks(d).length;
  const identities = { quantities: d.quantities, links: d.links, reports: d.reports };
  const version = d.project.current_plan_version;
  applyPlanHierarchy(d);
  assert.equal(d.project.current_plan_version, version + 1);
  assert.equal(leafTasks(d).length, leafCount);
  assert.equal(metrics(d, finish).completed, counts.completed); assert.equal(metrics(d, finish).planned, counts.planned);
  const structural = new Set(['parent_id', 'parent_name', 'wbs', 'sort_order', 'display_order', 'name', 'notes']);
  for (const old of before.tasks) {
    const current = d.tasks.find(t => t.task_id === old.task_id);
    assert.ok(current);
    for (const key of Object.keys(old).filter(k => !structural.has(k))) assert.deepEqual(current[key], old[key], `${old.name}:${key}`);
    assert.ok((current.notes || '').startsWith(old.notes || ''));
    if (old.name !== current.name) assert.ok(current.notes.includes(`层级修正原名称：${old.name}`));
  }
  for (const [key, old] of Object.entries(identities)) { assert.equal(d[key], old); assert.deepEqual(d[key], before[key]); }
});

test('user-created structured names share a source-marked group only within their own parent path', () => {
  const d = createProject('项目自行添加', { plan_mode: 'skeleton', start, finish });
  const first = d.tasks.find(t => t.wbs === '7.7'), second = d.tasks.find(t => t.wbs === '8.2');
  const a = savePlanNode(d, { name: '项目准备 / 读取设备资料', parent_id: first.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  const b = savePlanNode(d, { name: '项目准备 ／ 检查配置', parent_id: first.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  const c = savePlanNode(d, { name: '项目准备 / 读取设备资料', parent_id: second.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  const natural = savePlanNode(d, { name: '亮/灭灯压力测试', parent_id: second.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  const known = savePlanNode(d, { name: '服务配置/RCS能力集', parent_id: second.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  const material = savePlanNode(d, { name: '货架/围栏生产', parent_id: second.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  const preview = applyPlanHierarchy(d);
  assert.equal(preview.actionCount, 4); assert.equal(preview.newGroupCount, 3);
  const byId = id => d.tasks.find(t => t.task_id === id);
  assert.equal(byId(a.task_id).parent_id, byId(b.task_id).parent_id);
  assert.notEqual(byId(a.task_id).parent_id, byId(c.task_id).parent_id);
  assert.equal(byId(natural.task_id).name, '亮/灭灯压力测试'); assert.equal(byId(material.task_id).name, '货架/围栏生产');
  assert.equal(byId(known.task_id).name, 'RCS能力集');
  // The next explicit addition reuses our marked category, without a new group.
  savePlanNode(d, { name: '项目准备 / 新步骤', parent_id: first.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  assert.equal(applyPlanHierarchy(d).newGroupCount, 0);
  assert.equal(d.tasks.filter(t => t.name === '项目准备' && t.parent_id === first.task_id).length, 1);
});

test('multiple structural separators produce nested groups and renamed marked groups do not duplicate', () => {
  const d = createProject('多层级', { plan_mode: 'skeleton', start, finish });
  const parent = d.tasks.find(t => t.wbs === '7.7');
  const a = savePlanNode(d, { name: '系统准备 / 软件安装 / 检查服务', parent_id: parent.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  const b = savePlanNode(d, { name: '系统准备 / 软件安装 / 检查日志', parent_id: parent.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  assert.equal(applyPlanHierarchy(d).newGroupCount, 2);
  const current = d.tasks.find(t => t.task_id === a.task_id), inner = d.tasks.find(t => t.task_id === current.parent_id), outer = d.tasks.find(t => t.task_id === inner.parent_id);
  assert.equal(current.name, '检查服务'); assert.equal(inner.name, '软件安装'); assert.equal(outer.name, '系统准备');
  assert.equal(d.tasks.find(t => t.task_id === b.task_id).parent_id, inner.task_id);
  outer.name = 'PM改名的系统准备';
  savePlanNode(d, { name: '系统准备 / 软件安装 / 再次验证', parent_id: parent.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  assert.equal(applyPlanHierarchy(d).newGroupCount, 0);
  assert.equal(d.tasks.filter(t => t.hierarchy_group?.prefix === '系统准备').length, 1);
});

test('PM-moved and custom-renamed reference work remains at its chosen parent; inactive branches are skipped', () => {
  const d = oldPlan(), moved = d.tasks.find(t => t.library_id === 'LIB-X067'), other = d.tasks.find(t => t.wbs === '8.2');
  savePlanNode(d, { ...moved, parent_id: other.task_id, name: 'PM单独安排的上传步骤' });
  const removed = d.tasks.find(t => t.wbs === '7.8'); setPlanBranchActive(d, removed.task_id, false);
  const oldRemoved = structuredClone(d.tasks.filter(t => t.parent_id === removed.task_id));
  applyPlanHierarchy(d);
  const current = d.tasks.find(t => t.task_id === moved.task_id);
  assert.equal(current.parent_id, other.task_id); assert.equal(current.name, 'PM单独安排的上传步骤');
  for (const old of oldRemoved) {
    const row = d.tasks.find(t => t.task_id === old.task_id);
    assert.equal(row.parent_id, old.parent_id); assert.equal(row.name, old.name); assert.equal(row.applicability, '不适用');
  }
});

test('removed leaves preserve dates and restoration without reviving completion or inactive branches', () => {
  const d = createProject('恢复排期', { plan_mode: 'skeleton', start, finish });
  const parent = d.tasks.find(t => t.wbs === '7.7');
  const removed = savePlanNode(d, { name: '实施准备 / 历史核对', parent_id: parent.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  setPlanBranchActive(d, removed.task_id, false);
  savePlanNode(d, { name: '实施准备 / 当前核对', parent_id: parent.task_id, node_type: '实施动作', planned_start: '2026-10-09', planned_finish: '2026-10-15' });
  applyPlanHierarchy(d);
  const row = d.tasks.find(t => t.task_id === removed.task_id), group = d.tasks.find(t => t.task_id === row.parent_id);
  assert.equal(row.applicability, '不适用'); assert.equal(group.applicability, '适用');
  assert.deepEqual([row.planned_start, row.planned_finish], [start, finish]);
  assert.deepEqual([group.planned_start, group.planned_finish], ['2026-10-09', '2026-10-15']);
  assert.doesNotThrow(() => setPlanBranchActive(d, row.task_id, true));
  assert.deepEqual([group.planned_start, group.planned_finish], [start, finish]);
});

test('partially corrected marked software branches reuse identity without a duplicate parent', () => {
  const d = oldPlan(); applySoftwareHierarchy(d);
  const group = d.tasks.find(t => /software\.plan\.v1；rcs；/.test(t.notes || ''));
  const action = d.tasks.find(t => t.parent_id === group.task_id);
  action.parent_id = group.parent_id;
  reindexPlan(d);
  const summary = applyPlanHierarchy(d);
  assert.equal(summary.newGroupCount, 14);
  assert.equal(d.tasks.find(t => t.task_id === action.task_id).parent_id, group.task_id);
  assert.equal(d.tasks.filter(t => /software\.plan\.v1；rcs；/.test(t.notes || '')).length, 1);
});

test('out-of-window removed dates remain historical while active generic group keeps its valid window', () => {
  const d = createProject('移除历史', { plan_mode: 'skeleton', start, finish });
  const parent = d.tasks.find(t => t.wbs === '7.7');
  const active = savePlanNode(d, { name: '项目准备 / 当前核对', parent_id: parent.task_id, node_type: '实施动作', planned_start: '2026-10-05', planned_finish: '2026-10-10' });
  const removed = savePlanNode(d, { name: '项目准备 / 旧核对', parent_id: parent.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  setPlanBranchActive(d, removed.task_id, false);
  removed.planned_start = '2026-09-01'; removed.planned_finish = '2027-01-15';
  applyPlanHierarchy(d);
  const row = d.tasks.find(t => t.task_id === removed.task_id), group = d.tasks.find(t => t.task_id === d.tasks.find(t => t.task_id === active.task_id).parent_id);
  assert.deepEqual([row.planned_start, row.planned_finish], ['2026-09-01', '2027-01-15']);
  assert.deepEqual([group.planned_start, group.planned_finish], ['2026-10-05', '2026-10-10']);
  assert.equal(row.applicability, '不适用');
});

test('the exact historical 通道 / 可选 source title normalizes applicability without creating a 通道 category', () => {
  const d = oldPlan(), old = d.tasks.find(t => t.library_id === 'LIB-X493');
  old.name = '通道 / 可选';
  const oldTitle = old.name, originalId = old.task_id;
  applyPlanHierarchy(d);
  const row = d.tasks.find(t => t.task_id === originalId), group = d.tasks.find(t => t.task_id === row.parent_id);
  assert.equal(oldTitle, '通道 / 可选'); assert.equal(row.name, '通道配置（可选）');
  assert.equal(group.name, '基础配置'); assert.ok(row.notes.includes('层级修正原名称：通道 / 可选'));
  assert.equal(d.tasks.filter(t => t.name === '通道' && t.node_type !== '实施动作').length, 0);
  // An old title under an already-correct source parent only needs a rename.
  row.name = oldTitle;
  const preview = previewPlanHierarchy(d);
  assert.equal(preview.newGroupCount, 0); assert.equal(preview.renameCount, 1);
  applyPlanHierarchy(d);
  assert.equal(d.tasks.find(t => t.task_id === originalId).parent_id, group.task_id);
  // User-created work follows the normal structural rule.
  const custom = savePlanNode(d, { name: '通道 / 检查', parent_id: group.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  applyPlanHierarchy(d);
  assert.equal(d.tasks.find(t => t.task_id === custom.task_id).name, '检查');
  assert.equal(d.tasks.find(t => t.task_id === d.tasks.find(t => t.task_id === custom.task_id).parent_id).name, '通道');
});

test('custom-group conflicts, own execution facts, invalid dates and non-PM changes fail atomically', () => {
  const d = oldPlan(), parent = d.tasks.find(t => t.wbs === '7.7');
  savePlanNode(d, { name: '服务配置', parent_id: parent.task_id, node_type: '小节点', planned_start: start, planned_finish: finish });
  const before = structuredClone(d);
  assert.throws(() => applyPlanHierarchy(d), /来源不匹配/); assert.deepEqual(d, before);
  const role = oldPlan(), roleBefore = structuredClone(role);
  assert.throws(() => applyPlanHierarchy(role, { role: '技术实施' }), /PM/); assert.deepEqual(role, roleBefore);
  const invalid = oldPlan(); invalid.tasks.find(t => t.library_id === 'LIB-X067').planned_finish = '2027-01-02';
  const invalidBefore = structuredClone(invalid);
  assert.throws(() => applyPlanHierarchy(invalid), /日期超出/); assert.deepEqual(invalid, invalidBefore);
  const facts = createProject('父级事实', { plan_mode: 'skeleton', start, finish });
  const p = facts.tasks.find(t => t.wbs === '7.7');
  savePlanNode(facts, { name: '分类 / 动作', parent_id: p.task_id, node_type: '实施动作', planned_start: start, planned_finish: finish });
  p.actual_finish = start;
  const factBefore = structuredClone(facts);
  assert.throws(() => applyPlanHierarchy(facts), /自身执行事实/); assert.deepEqual(facts, factBefore);
});
