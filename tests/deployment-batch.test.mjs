import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo, TODAY } from '../src/data.mjs';
import { deploymentItems, deploymentProgress, finishDeployment, recordDeployment } from '../src/deployment.mjs';
import { blocked, validateTask } from '../src/domain.mjs';
import { releaseLink } from '../src/linked-work.mjs';
import { savePlanNode } from '../src/project-config.mjs';
import { assertOverallDeploymentResult, overallDeploymentResult, saveOverallDeploymentResult } from '../src/work-content.mjs';
import {
  applyDeploymentBatch, deploymentBatchCandidates, deploymentBatchEligibility, previewDeploymentBatch, suggestDeploymentSettings,
} from '../src/deployment-batch.mjs';

const task = (d, taskId) => d.tasks.find(row => row.task_id === taskId);
const devices = (task_id, device_ids = ['D1', 'D2']) => ({ task_id, mode: 'devices', device_ids, unit: '台' });
const planFields = ({ task_id, parent_id, wbs, name, planned_start, planned_finish, owner_id, owner_name, status, actual_start, actual_finish }) =>
  ({ task_id, parent_id, wbs, name, planned_start, planned_finish, owner_id, owner_name, status, actual_start, actual_finish });

test('batch defaults use real linked scope membership and distinguish construction references', () => {
  const d = makeDemo();
  for (const device of d.devices) device.scope_id = '';
  d.devices.find(device => device.device_id === 'D1').scope_id = 'SC1';
  d.links = [];
  const job = task(d, 'A3');
  assert.deepEqual(suggestDeploymentSettings(d, { ...job, scope_id: 'SC1' }).device_ids, ['D1']);
  assert.equal(suggestDeploymentSettings(d, { ...job, scope_id: '' }), null);
  assert.equal(suggestDeploymentSettings(d, { ...job, scope_id: '', library_id: 'LIB-X017' }).mode, 'overall');
});

test('preview and confirmation reuse the original actions and create only explicit pending device checks', () => {
  const d = makeDemo();
  const inputs = [devices('A3', ['D1', 'D2', 'D2']), { ...devices('A5'), work_content: '网络信息' }];
  const before = structuredClone(d);
  const originalTasks = [task(d, 'A3'), task(d, 'A5')];
  const preview = previewDeploymentBatch(d, inputs);
  assert.equal(preview.readyCount, 2);
  assert.deepEqual(preview.rows.map(row => row.target), [2, 2]);
  assert.deepEqual(d, before);
  assert.deepEqual(applyDeploymentBatch(d, inputs), preview);
  assert.equal(d.project.current_plan_version, before.project.current_plan_version + 1);
  assert.equal(d.tasks.length, before.tasks.length);
  for (const original of originalTasks) {
    const configured = task(d, original.task_id);
    assert.equal(configured, original);
    assert.deepEqual(planFields(configured), planFields(task(before, original.task_id)));
    assert.deepEqual(deploymentItems(d, original.task_id).map(row => row.device_id), ['D1', 'D2']);
    assert.equal(deploymentProgress(d, configured).completed, 0);
  }
  for (const key of ['devices', 'scopes', 'quantities', 'links', 'systems', 'custom_fields', 'baseline', 'reports', 'issues'])
    assert.deepEqual(d[key], before[key], key);
  assert.equal(task(d, 'A5').work_content, '网络信息');
});

test('selected scope only accepts its actual devices, including old and new group associations', () => {
  const d = makeDemo();
  d.devices.find(device => device.device_id === 'D1').scope_id = 'SC1';
  d.links.push({ source_type: 'scopes', source_id: 'SC1', target_type: 'devices', target_id: 'D2', relation: '分组成员', status: '有效' });
  const invalid = { ...devices('A3', ['D1', 'D3']), scope_id: 'SC1' };
  assert.match(previewDeploymentBatch(d, [invalid]).rows[0].reason, /属于该硬件分组/);
  const valid = { ...devices('A3'), scope_id: 'SC1' };
  const preview = previewDeploymentBatch(d, [valid]);
  assert.equal(preview.readyCount, 1);
  assert.equal(preview.rows[0].target, 2);
  assert.equal(d.scopes.find(scope => scope.scope_id === 'SC1').planned_quantity, 12);
  d.scopes.find(scope => scope.scope_id === 'SC1').active = false;
  assert.throws(() => applyDeploymentBatch(d, [valid]), /已启用的硬件或施工范围/);
});

test('quantity and overall modes add no device checks or actual execution records', () => {
  const d = makeDemo();
  const beforeTests = structuredClone(d.tests), beforeQuantities = structuredClone(d.quantities);
  d.scopes.push({ scope_id: 'RACK', name: 'A区货架', kind: '施工范围', unit: '组', planned_quantity: 30 });
  const quantity = { task_id: 'A3', mode: 'quantity', scope_id: 'RACK', target: '30', unit: '组', area: 'A区', work_content: '检查与质量记录' };
  const overall = { task_id: 'A5', mode: 'overall' };
  assert.equal(applyDeploymentBatch(d, [quantity, overall]).readyCount, 2);
  assert.equal(task(d, 'A3').planned_quantity, 30);
  assert.equal(task(d, 'A3').unit, '组');
  assert.equal(task(d, 'A3').work_area, 'A区');
  assert.equal(task(d, 'A5').category, '硬件实施');
  assert.equal(task(d, 'A5').planned_quantity, null);
  assert.deepEqual(d.tests, beforeTests);
  assert.deepEqual(d.quantities, beforeQuantities);
});

test('a later invalid row cannot partially apply earlier rows', () => {
  const d = makeDemo();
  const before = structuredClone(d);
  const inputs = [devices('A3'), devices('A5', ['unknown-device'])];
  const preview = previewDeploymentBatch(d, inputs);
  assert.deepEqual(preview.rows.map(row => row.status), ['ready', 'error']);
  assert.throws(() => applyDeploymentBatch(d, inputs), /所选设备不存在/);
  assert.deepEqual(d, before);
});

test('repeat requests and actions with historical progress are skipped', () => {
  const d = makeDemo();
  applyDeploymentBatch(d, [devices('A3')]);
  recordDeployment(d, 'A3', {
    date: TODAY, performer: 'U2', item_ids: deploymentItems(d, 'A3').map(row => row.record_id),
  }, TODAY);
  finishDeployment(d, 'A3', TODAY, TODAY);
  const before = structuredClone(d);
  const inputs = [devices('A3', ['D5']), { task_id: 'A1', mode: 'overall' }, devices('A4')];
  const report = applyDeploymentBatch(d, inputs);
  assert.equal(report.skippedCount, 3);
  assert.match(report.rows[0].reason, /已设置/);
  assert.match(report.rows[1].reason, /已有实际执行/);
  assert.match(report.rows[2].reason, /已有实际执行/);
  assert.deepEqual(d, before);
});

test('eligibility keeps plan summaries, test quantities and cancelled actions out of the batch', () => {
  const d = makeDemo();
  task(d, 'A5').status = '已取消';
  const candidates = deploymentBatchCandidates(d).map(row => row.task_id);
  assert(candidates.includes('A3'));
  for (const id of ['TPL-7.6', 'TAPI', 'A5', 'A1']) {
    assert(!candidates.includes(id), id);
    assert.equal(deploymentBatchEligibility(d, task(d, id)).eligible, false, id);
  }
});

test('legacy named owners are preserved and missing owners require an explicit assignment', () => {
  const d = makeDemo();
  const legacy = task(d, 'A3'), unassigned = task(d, 'A5');
  delete legacy.owner_id;
  delete unassigned.owner_id;
  unassigned.owner_name = '';
  assert.match(previewDeploymentBatch(d, [{ ...devices('A3'), owner_id: 'U3' }]).rows[0].reason, /已有负责人/);
  assert.match(previewDeploymentBatch(d, [devices('A5')]).rows[0].reason, /未分配负责人/);
  const report = applyDeploymentBatch(d, [devices('A3'), { ...devices('A5'), owner_id: 'U3' }]);
  assert.equal(report.readyCount, 2);
  assert.equal(legacy.owner_name, '李工');
  assert.equal(Object.hasOwn(legacy, 'owner_id'), false);
  assert.equal(unassigned.owner_id, 'U3');
  assert.equal(unassigned.owner_name, '王工');
});

test('duplicate actions, invalid modes and incompatible construction settings are refused', () => {
  const d = makeDemo();
  d.scopes.push({ scope_id: 'RACK', name: 'A区货架', kind: '施工范围', unit: '组' });
  const duplicate = previewDeploymentBatch(d, [devices('A3'), devices('A3')]);
  assert.equal(duplicate.errorCount, 2);
  assert.match(duplicate.rows[0].reason, /重复选择/);
  assert.match(previewDeploymentBatch(d, [{ ...devices('A3'), mode: 'unknown' }]).rows[0].reason, /请选择逐台设备/);
  assert.match(previewDeploymentBatch(d, [{ ...devices('A3'), scope_id: 'RACK' }]).rows[0].reason, /施工范围/);
  assert.match(previewDeploymentBatch(d, [{ task_id: 'A3', mode: 'quantity', target: 2, unit: '组', scope_id: 'RACK', work_content: '网络信息' }]).rows[0].reason, /不适用设备入网/);
});

test('whole-task results are saved once and may be revised while an independent blocker remains', () => {
  const d = makeDemo();
  applyDeploymentBatch(d, [{ task_id: 'A3', mode: 'overall' }]);
  const original = task(d, 'A3'), before = structuredClone(d);
  d.links.find(link => link.link_id === 'L1').target_id = original.task_id;
  assert.equal(blocked(original.task_id, d), true);

  saveOverallDeploymentResult(d, original.task_id, '现场检查完成，待网络恢复复测', '技术实施');
  const first = overallDeploymentResult(d, original.task_id);
  assert.equal(first.value, '现场检查完成，待网络恢复复测');
  assert.equal(first.entity_id, original.task_id);
  assert.equal(task(d, original.task_id).status, '进行中');
  assert.equal(task(d, original.task_id).actual_finish ?? null, null);
  assert.equal(blocked(original.task_id, d), true);

  saveOverallDeploymentResult(d, original.task_id, '补录现场检查结果，等待复测', '技术实施');
  const revised = overallDeploymentResult(d, original.task_id);
  assert.equal(revised.value, '补录现场检查结果，等待复测');
  assert.equal(revised.custom_value_id, first.custom_value_id);
  assert.equal(d.custom_fields.length, (before.custom_fields?.length || 0) + 1);
  assert.equal(task(d, original.task_id).task_id, original.task_id);
  assert.equal(d.tasks.length, before.tasks.length);
  for (const key of ['quantities', 'tests', 'issues', 'baseline', 'reports']) assert.deepEqual(d[key], before[key], key);
});

test('first whole-task completion requires a result after resolving an independent blocker', () => {
  const d = makeDemo();
  applyDeploymentBatch(d, [{ task_id: 'A3', mode: 'overall' }]);
  d.links.find(link => link.link_id === 'L1').target_id = 'A3';
  const done = () => ({ ...task(d, 'A3'), status: '已完成', actual_start: TODAY, actual_finish: TODAY });
  assert.throws(() => validateTask(done(), d), /解除阻隔/);
  assert.throws(() => savePlanNode(d, done()), /解除阻隔/);

  releaseLink(d, 'L1', TODAY, '确认网络条件满足');
  const before = structuredClone(d);
  assert.throws(() => assertOverallDeploymentResult(d, 'A3'), /结果/);
  assert.throws(() => validateTask(done(), d), /结果/);
  assert.throws(() => savePlanNode(d, done()), /结果/);
  assert.deepEqual(d, before);

  saveOverallDeploymentResult(d, 'A3', '现场检查及复测通过', '技术实施');
  assert.doesNotThrow(() => assertOverallDeploymentResult(d, 'A3'));
  assert.doesNotThrow(() => validateTask(done(), d));
  const completed = savePlanNode(d, done());
  assert.equal(completed.task_id, 'A3');
  assert.equal(completed.status, '已完成');
  assert.equal(completed.actual_finish, TODAY);
  assert.deepEqual(d.quantities, before.quantities);
});

test('older confirmed whole tasks keep their original completion when no result exists', () => {
  const d = makeDemo(), legacy = task(d, 'A1');
  legacy.category = '硬件实施';
  const original = planFields(legacy);
  assert(!overallDeploymentResult(d, legacy.task_id));
  assert.doesNotThrow(() => assertOverallDeploymentResult(d, legacy.task_id));
  assert.doesNotThrow(() => validateTask({ ...legacy, notes: '补充原记录说明' }, d));
  const saved = savePlanNode(d, { ...legacy, notes: '补充原记录说明' });
  assert.deepEqual(planFields(saved), original);
  assert(!overallDeploymentResult(d, legacy.task_id));
});

test('an existing unfinished whole task can still be completed without a newly required result', () => {
  const d = makeDemo(), legacy = task(d, 'A5');
  legacy.category = '硬件实施';
  const done = { ...legacy, status: '已完成', actual_start: TODAY, actual_finish: TODAY };
  assert.doesNotThrow(() => assertOverallDeploymentResult(d, legacy.task_id));
  assert.doesNotThrow(() => validateTask(done, d));
  const saved = savePlanNode(d, done);
  assert.equal(saved.task_id, legacy.task_id);
  assert.equal(saved.actual_finish, TODAY);
  assert(!overallDeploymentResult(d, legacy.task_id));
});
