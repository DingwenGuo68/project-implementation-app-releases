import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject, savePlanNode } from '../src/project-config.mjs';
import { configureDeployment, deploymentItems } from '../src/deployment.mjs';
import { saveNetworkProfile } from '../src/network-profiles.mjs';
import { autoAssignNetworkIps, saveBatchNetwork } from '../src/batch-network.mjs';
import { devicesMissingRequiredIp } from '../src/network-confirmation.mjs';

function project(count, range = ['192.0.2.10', '192.0.2.200']) {
  const d = blankProject();
  d.members.push({ member_id: 'PM', name: '测试人员' });
  for (let i = 1; i <= count; i++) d.devices.push({ device_id: 'D' + i, equipment_no: 'AGV-' + String(i).padStart(3, '0'), kind: 'AGV', network_policy: '入网并由我方记录' });
  const task = savePlanNode(d, { name: '机器人入网', execution_role: '直接执行', planned_start: '2026-11-17', planned_finish: '2026-11-20' });
  configureDeployment(d, { task_id: task.task_id, name: task.name, mode: 'devices', device_ids: d.devices.map(x => x.device_id),
    unit: '台', owner_id: 'PM', planned_start: '2026-11-17', planned_finish: '2026-11-20', work_content: '网络信息' });
  const profile = saveNetworkProfile(d, { name: '现场网段', start_ip: range[0], end_ip: range[1], subnet: '255.255.255.0', gateway: '192.0.2.1' });
  return { d, taskId: deploymentItems(d, task.task_id)[0] && task.task_id, profile };
}

test('auto-assigns sequential profile IPs in device-number order and skips addresses already in use', () => {
  const { d, taskId, profile } = project(4);
  d.systems.push({ record_id: 'OLD', record_kind: '设备网络', device_id: 'OTHER', ip: '192.0.2.10' });
  const values = autoAssignNetworkIps(d, taskId, profile.id);
  assert.deepEqual(values, { D1: '192.0.2.11', D2: '192.0.2.12', D3: '192.0.2.13', D4: '192.0.2.14' });
});

test('after auto-assign every device passes the network requirement and can be selected', () => {
  const { d, taskId, profile } = project(3);
  assert.equal(devicesMissingRequiredIp(d, d.tasks.find(t => t.task_id === taskId)).length, 3);
  saveBatchNetwork(d, taskId, profile.id, autoAssignNetworkIps(d, taskId, profile.id));
  assert.equal(devicesMissingRequiredIp(d, d.tasks.find(t => t.task_id === taskId)).length, 0);
});

test('insufficient range fails as a whole and assigns nothing', () => {
  const { d, taskId, profile } = project(3, ['192.0.2.10', '192.0.2.11']);
  assert.throws(() => autoAssignNetworkIps(d, taskId, profile.id), /地址不足/);
});

test('without a profile the operator is told to set one first', () => {
  const { d, taskId } = project(1);
  assert.throws(() => autoAssignNetworkIps(d, taskId, 'missing'), /共用网段/);
});
