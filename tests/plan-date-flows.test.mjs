import test from 'node:test';
import assert from 'node:assert/strict';
import { TODAY } from '../src/data.mjs';
import { blankProject, savePlanNode, setPlanBranchActive, previewPlanImport } from '../src/project-config.mjs';
import { validateTask } from '../src/domain.mjs';
import { configureDeployment, deploymentItems, deploymentProgress, recordDeployment } from '../src/deployment.mjs';
import { createAction } from '../src/linked-work.mjs';
import { validatePlan } from '../data-model/engineering/rules.mjs';

const get = (d, id) => d.tasks.find(t => t.task_id === id);
const dates = t => [t.planned_start, t.planned_finish];
const node = (d, name, parent_id = null, extra = {}) => savePlanNode(d, {
  name, parent_id, node_type: parent_id ? '小节点' : '大节点',
  planned_start: '2026-10-05', planned_finish: '2026-10-09', ...extra,
});
function fixture() {
  const d = blankProject('计划日期联动验证');
  const root = node(d, '现场实施').task_id;
  const group = node(d, '机器人部署', root).task_id;
  const task = node(d, '入网与通信检查', group, { node_type: '实施动作' }).task_id;
  const sibling = node(d, '开箱检查', group, { node_type: '实施动作' }).task_id;
  d.members.push({ member_id: 'ENGINEER', name: '合成实施人员', active: '是' });
  d.devices.push({ device_id: 'ROBOT-1', kind: 'AGV', vehicle_no: '001', nameplate: '合成车型' });
  return { d, root, group, task, sibling };
}
const hardware = (f, mode = 'devices', extra = {}) => ({
  name: `新增硬件检查-${mode}`, parent_id: f.group, owner_id: 'ENGINEER',
  mode, scope_id: '', planned_start: '2026-10-01', planned_finish: '2026-10-15',
  device_ids: ['ROBOT-1'], unit: '台', target: 3, ...extra,
});
function addFsConstraint(f, successorStart = '2026-10-12') {
  const otherRoot = node(f.d, '上线阶段', null, { planned_start: '2026-10-01', planned_finish: '2026-10-30' }).task_id;
  const successor = node(f.d, '上线检查', otherRoot, { node_type: '实施动作', planned_start: successorStart, planned_finish: '2026-10-20' }).task_id;
  f.d.links.push({ link_id: 'FS-CHECK', source_type: 'tasks', source_id: f.group, target_type: 'tasks', target_id: successor, relation: '前置', dependency_type: 'FS', lag_workdays: 0, constraint: '硬约束', status: '有效' });
  return successor;
}
function addDeadline(f) {
  f.d.milestones.push({ milestone_id: 'DEADLINE', name: '约定截止', planned_date: '2026-10-09', status: '未开始' });
  f.d.links.push({ link_id: 'DEADLINE-CHECK', source_type: 'tasks', source_id: f.group, target_type: 'milestones', target_id: 'DEADLINE', relation: '支撑', constraint: '硬约束', status: '有效' });
}

test('editing a leaf expands every ancestor and preserves sibling dates, actual facts, baseline and archived figures', () => {
  const f = fixture(), { d, root, group, task, sibling } = f;
  Object.assign(get(d, task), { status: '已完成', actual_start: TODAY, actual_finish: TODAY });
  d.quantities.push({ record_id: 'ACTUAL-1', task_id: task, record_kind: '实际执行', execution_kind: '动作验证', business_date: TODAY, performed_by: 'ENGINEER', test_result: '通过' });
  d.baseline = structuredClone(d.tasks);
  d.reports = [{ report_id: 'ARCHIVE-1', completed: 1, planned: 2, frozen_at: TODAY }];
  const before = structuredClone(d), version = d.project.current_plan_version;
  savePlanNode(d, { ...get(d, task), planned_start: '2026-10-01', planned_finish: '2026-10-15' });
  for (const id of [root, group, task]) assert.deepEqual(dates(get(d, id)), ['2026-10-01', '2026-10-15']);
  assert.deepEqual(get(d, sibling), get(before, sibling));
  assert.equal(get(d, task).actual_finish, TODAY);
  assert.equal(get(d, task).status, '已完成');
  for (const key of ['quantities', 'baseline', 'reports', 'links', 'tests']) assert.deepEqual(d[key], before[key]);
  assert.equal(d.project.current_plan_version, version + 1);
  assert.equal(d.project.planned_finish, before.project.planned_finish);
});

test('adding an action before and after the parent window expands ancestors without fabricating completion', () => {
  const { d, root, group } = fixture(), before = d.tasks.length;
  const child = node(d, '跨期参数调试', group, { node_type: '实施动作', planned_start: '2026-10-01', planned_finish: '2026-10-15' });
  assert.equal(d.tasks.length, before + 1);
  for (const id of [root, group]) assert.deepEqual(dates(get(d, id)), ['2026-10-01', '2026-10-15']);
  assert.equal(child.status, '未开始'); assert.equal(d.quantities.length, 0);
});

test('moving a dated branch fits its new ancestors and shrinks the old parent to its remaining children', () => {
  const { d, root, group, task } = fixture();
  savePlanNode(d, { ...get(d, task), planned_start: '2026-10-01', planned_finish: '2026-10-15' });
  const nextRoot = node(d, '第二阶段', null, { planned_start: '2026-10-06', planned_finish: '2026-10-08' }).task_id;
  const nextGroup = node(d, '新增硬件组', nextRoot, { planned_start: '2026-10-06', planned_finish: '2026-10-08' }).task_id;
  savePlanNode(d, { ...get(d, task), parent_id: nextGroup });
  for (const id of [nextRoot, nextGroup]) assert.deepEqual(dates(get(d, id)), ['2026-10-01', '2026-10-15']);
  for (const id of [root, group]) assert.deepEqual(dates(get(d, id)), ['2026-10-05', '2026-10-09']);
  assert.equal(get(d, task).parent_id, nextGroup);
  assert.equal(get(d, task).major_no, get(d, nextRoot).major_no);
});

test('pulling a child back inside its window shrinks the parents to their children', () => {
  const { d, root, group, task } = fixture();
  savePlanNode(d, { ...get(d, task), planned_start: '2026-10-01', planned_finish: '2026-10-15' });
  savePlanNode(d, { ...get(d, task), planned_start: '2026-10-06', planned_finish: '2026-10-08' });
  for (const id of [root, group]) assert.deepEqual(dates(get(d, id)), ['2026-10-05', '2026-10-09']);
  assert.deepEqual(dates(get(d, task)), ['2026-10-06', '2026-10-08']);
});

test('manually shortening a summary cannot move or conceal its longer active children', () => {
  const { d, root, group, task } = fixture(), child = structuredClone(get(d, task));
  savePlanNode(d, { ...get(d, group), planned_start: '2026-10-07', planned_finish: '2026-10-08' });
  assert.deepEqual(dates(get(d, group)), ['2026-10-05', '2026-10-09']);
  assert.deepEqual(dates(get(d, root)), ['2026-10-05', '2026-10-09']);
  assert.deepEqual(get(d, task), child);
});

test('removing a branch retains parent dates and restoring it expands a parent shortened while it was inactive', () => {
  const { d, root, group, task } = fixture();
  savePlanNode(d, { ...get(d, task), planned_start: '2026-10-01', planned_finish: '2026-10-15' });
  setPlanBranchActive(d, group, false);
  assert.deepEqual(dates(get(d, root)), ['2026-10-01', '2026-10-15']);
  savePlanNode(d, { ...get(d, root), planned_start: '2026-10-06', planned_finish: '2026-10-08' });
  const version = d.project.current_plan_version;
  setPlanBranchActive(d, group, true);
  assert.deepEqual(dates(get(d, root)), ['2026-10-01', '2026-10-15']);
  assert.equal(get(d, task).applicability, '适用');
  assert.equal(d.project.current_plan_version, version + 1);
});

test('the general task form validates the expanded candidate without changing saved project state', () => {
  const { d, task } = fixture(), before = structuredClone(d);
  const proposal = { ...get(d, task), planned_start: '2026-10-01', planned_finish: '2026-10-15' };
  assert.doesNotThrow(() => validateTask(proposal, d));
  assert.deepEqual(d, before);
  assert.deepEqual(dates(proposal), ['2026-10-01', '2026-10-15']);
});

for (const mode of ['overall', 'devices', 'quantity']) test(`hardware ${mode} setup uses the same upward date expansion and one version increment`, () => {
  const f = fixture(), { d, root, group } = f, version = d.project.current_plan_version;
  const t = configureDeployment(d, hardware(f, mode));
  for (const id of [root, group]) assert.deepEqual(dates(get(d, id)), ['2026-10-01', '2026-10-15']);
  assert.equal(d.project.current_plan_version, version + 1);
  assert.equal(d.quantities.length, 0);
  assert.equal(deploymentItems(d, t.task_id).length, mode === 'devices' ? 1 : 0);
});

test('editing a hardware schedule preserves previously recorded per-device completion', () => {
  const f = fixture(), { d, root, group } = f;
  const t = configureDeployment(d, hardware(f, 'devices', { planned_start: TODAY, planned_finish: '2026-10-09' }));
  const items = deploymentItems(d, t.task_id);
  recordDeployment(d, t.task_id, { item_ids: [items[0].record_id], performer: 'ENGINEER', date: TODAY }, TODAY);
  const facts = structuredClone(d.quantities), cases = structuredClone(d.tests), version = d.project.current_plan_version;
  const edited = configureDeployment(d, hardware(f, 'devices', { task_id: t.task_id, planned_start: TODAY, planned_finish: '2026-10-15' }));
  assert.equal(get(d, root).planned_finish, '2026-10-15');
  assert.equal(get(d, group).planned_finish, '2026-10-15');
  assert.deepEqual(d.quantities, facts); assert.deepEqual(d.tests, cases);
  assert.equal(deploymentProgress(d, edited).completed, 1);
  assert.equal(d.project.current_plan_version, version + 1);
});

test('system deployment or upgrade-verification action creation extends its existing plan chain', () => {
  const { d, root, group } = fixture(), version = d.project.current_plan_version;
  const created = createAction(d, { name: '升级后通信验证', parent_id: group, planned_start: '2026-10-01', planned_finish: '2026-10-15', owner_name: '合成实施人员' });
  for (const id of [root, group]) assert.deepEqual(dates(get(d, id)), ['2026-10-01', '2026-10-15']);
  assert.equal(get(d, created.task_id).parent_id, group);
  assert.equal(d.project.current_plan_version, version + 1);
});

test('CSV import previews final expanded dates for both imported parents and existing ancestors as one plan revision', () => {
  const { d, root } = fixture(), before = structuredClone(d);
  const result = previewPlanImport(d, [
    ['任务名称', '父节点WBS', '计划开始', '计划完成', '负责人', '节点类型'],
    ['服务器部署', '1', '2026-10-05', '2026-10-09', '合成实施人员', '小节点'],
    ['基础配置', '1.2', '2026-10-01', '2026-10-20', '合成实施人员', '实施动作'],
  ]);
  assert.deepEqual(d, before);
  assert.deepEqual(dates(get(result.draft, root)), ['2026-10-01', '2026-10-20']);
  assert.deepEqual(dates(result.proposals.find(t => t.name === '服务器部署')), ['2026-10-01', '2026-10-20']);
  assert.deepEqual(result.proposals, result.proposals.map(t => get(result.draft, t.task_id)));
  assert.ok(result.dateChanges.some(change => change.task_id === root));
  assert.equal(result.draft.project.current_plan_version, before.project.current_plan_version + 1);
});

test('an invalid later CSV row does not leave an earlier expansion in the original project', () => {
  const { d } = fixture(), before = structuredClone(d);
  assert.throws(() => previewPlanImport(d, [
    ['任务名称', '父节点WBS', '计划开始', '计划完成', '负责人', '节点类型'],
    ['服务器部署', '1', '2026-10-01', '2026-10-20', '', '小节点'],
    ['无效排期', '1.2', '2026-10-25', '2026-10-20', '', '实施动作'],
  ]), /日期|倒置/);
  assert.deepEqual(d, before);
});

test('a parent expanded past a hard FS successor is rejected atomically rather than shifting the successor', () => {
  const f = fixture(), successor = addFsConstraint(f), before = structuredClone(f.d);
  assert.throws(() => savePlanNode(f.d, { ...get(f.d, f.task), planned_finish: '2026-10-13' }), /前置|间隔/);
  assert.deepEqual(f.d, before);
  assert.equal(get(f.d, successor).planned_start, '2026-10-12');
});

test('plan-node saves use project working-day exceptions while checking the retained FS constraint', () => {
  const f = fixture();
  f.d.calendar.push({ date: '2026-10-10', is_workday: '是' });
  addFsConstraint(f, '2026-10-10');
  const version = f.d.project.current_plan_version;
  assert.doesNotThrow(() => savePlanNode(f.d, { ...get(f.d, f.task), planned_start: '2026-10-01' }));
  validatePlan(f.d.tasks, f.d.links, f.d.milestones, { exceptions: { '2026-10-10': true } });
  assert.equal(f.d.project.current_plan_version, version + 1);
});

test('hard milestone dates remain authoritative and a failed expansion retains all saved data', () => {
  const f = fixture(); addDeadline(f);
  const before = structuredClone(f.d);
  assert.throws(() => savePlanNode(f.d, { ...get(f.d, f.task), planned_finish: '2026-10-15' }), /里程碑/);
  assert.deepEqual(f.d, before);
  assert.throws(() => validateTask({ ...get(f.d, f.task), planned_finish: '2026-10-15' }, f.d), /里程碑/);
  assert.deepEqual(f.d, before);
});

for (const mode of ['overall', 'devices', 'quantity']) test(`a hard deadline failure in hardware ${mode} setup cannot retain a task, device items or expanded dates`, () => {
  const f = fixture(); addDeadline(f);
  const before = structuredClone(f.d);
  assert.throws(() => configureDeployment(f.d, hardware(f, mode)), /里程碑/);
  assert.deepEqual(f.d, before);
});

test('system action creation cannot leave partial changes when expanded ancestors violate a hard deadline', () => {
  const f = fixture(); addDeadline(f);
  const before = structuredClone(f.d);
  assert.throws(() => createAction(f.d, { name: '不能自动延期的验证', parent_id: f.group, planned_start: '2026-10-01', planned_finish: '2026-10-15', owner_name: '合成实施人员' }), /里程碑/);
  assert.deepEqual(f.d, before);
});
