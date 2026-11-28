import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject, savePlanNode } from '../src/project-config.mjs';
import { configureDeployment, deploymentProgress, recordDeployment } from '../src/deployment.mjs';
import { saveNetworkProfile } from '../src/network-profiles.mjs';
import { confirmBatchNetwork, networkCompletionPlan, saveBatchNetwork } from '../src/batch-network.mjs';
import { saveWorkRecord, workRecords } from '../src/work-content.mjs';
import { initialWorkKind, workKindTabs } from '../src/work-entry.mjs';

const dates = { planned_start: '2026-11-17', planned_finish: '2026-11-20' };
function project(mode) {
  const d = blankProject();
  d.members.push({ member_id: 'PM', name: '测试人员' });
  d.devices.push(...[1, 2, 3, 4].map(n => ({ device_id: 'D' + n, equipment_no: 'AGV-' + n, kind: 'AGV', network_policy: '入网并由我方记录' })));
  const task = savePlanNode(d, { name: '机器人入网', execution_role: '直接执行', ...dates });
  d.scopes.push({ scope_id: 'S', name: '机器人', kind: '设备范围', device_kind: 'AGV', unit: '台' });
  for (const device of d.devices) device.scope_id = 'S';
  configureDeployment(d, { task_id: task.task_id, name: task.name, mode, scope_id: 'S',
    device_ids: mode === 'devices' ? d.devices.map(row => row.device_id) : [], target: mode === 'quantity' ? 4 : '',
    unit: '台', owner_id: 'PM', ...dates });
  const profile = saveNetworkProfile(d, { name: '段', start_ip: '192.0.2.10', end_ip: '192.0.2.200', subnet: '255.255.255.0', gateway: '192.0.2.1' });
  return { d, task: d.tasks.find(t => t.task_id === task.task_id), profile };
}

test('batch IP can confirm per-device network completion for devices that now have an IP', () => {
  const { d, task, profile } = project('devices');
  assert.equal(networkCompletionPlan(d, task.task_id), null);
  saveBatchNetwork(d, task.task_id, profile.id, { D1: '11', D2: '12', D3: '13' });
  // Saving IPs alone still does not confirm completion.
  assert.equal(deploymentProgress(d, task).completed, 0);
  const plan = networkCompletionPlan(d, task.task_id, ['D4']);
  assert.equal(plan.mode, 'items'); assert.equal(plan.count, 4);
  assert.throws(() => confirmBatchNetwork(d, task.task_id, { date: '2026-11-18', performer: 'nobody' }, '2026-11-18'), /执行人/);
  assert.throws(() => confirmBatchNetwork(d, task.task_id, { date: '2026-11-19', performer: 'PM' }, '2026-11-18'));
  assert.equal(deploymentProgress(d, task).completed, 0);
  assert.equal(confirmBatchNetwork(d, task.task_id, { date: '2026-11-18', performer: 'PM' }, '2026-11-18'), 3);
  assert.equal(deploymentProgress(d, task).completed, 3);
  assert.equal(networkCompletionPlan(d, task.task_id), null);
});

test('manual quantity task is topped up to the number of its devices with an IP, never beyond plan', () => {
  const { d, task, profile } = project('quantity');
  recordDeployment(d, task.task_id, { quantity: 1, date: '2026-11-17', performer: 'PM' }, '2026-11-18');
  saveBatchNetwork(d, task.task_id, profile.id, { D1: '11', D2: '12', D3: '13' });
  const plan = networkCompletionPlan(d, task.task_id);
  assert.deepEqual([plan.mode, plan.count, plan.ipDevices, plan.completed], ['quantity', 2, 3, 1]);
  assert.equal(confirmBatchNetwork(d, task.task_id, { date: '2026-11-18', performer: 'PM' }, '2026-11-18'), 2);
  assert.equal(deploymentProgress(d, task).completed, 3);
  assert.match(d.quantities.at(-1).reason, /3 台设备已登记 IP/);
  assert.equal(networkCompletionPlan(d, task.task_id), null);
});

test('parameter configuration is retired for new records but legacy records stay readable and editable', () => {
  const { d, task } = project('devices');
  assert.ok(!workKindTabs(d, task).includes('参数配置'));
  assert.equal(initialWorkKind(d, { ...task, work_content: '参数配置' }), '检查与质量记录');
  assert.throws(() => saveWorkRecord(d, { _taskId: task.task_id, work_kind: '参数配置', label: '速度', value: '1' }), /已停用/);
  d.custom_fields = [{ custom_value_id: 'OLD', entity_type: 'tasks', entity_id: task.task_id, field_key: 'k', work_kind: '参数配置', label: '速度', value: '1', value_type: '文本' }];
  assert.ok(workKindTabs(d, task).includes('参数配置'));
  saveWorkRecord(d, { ...d.custom_fields[0], _taskId: task.task_id, value: '1.2' });
  assert.equal(workRecords(d, task.task_id, '参数配置')[0].value, '1.2');
});
