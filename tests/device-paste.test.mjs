import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject, savePlanNode } from '../src/project-config.mjs';
import { configureDeployment, deploymentItems, recordDeployment } from '../src/deployment.mjs';
import { matchDeploymentPaste, pasteTokens } from '../src/device-match.mjs';

function project() {
  const d = blankProject();
  d.members.push({ member_id: 'M1', name: '实施 A' });
  for (let i = 1; i <= 5; i++) d.devices.push({ device_id: 'D' + i, vehicle_no: String(24110 + i), sn: 'SN' + i, kind: 'AGV', mobility: '移动设备' });
  d.devices.push({ device_id: 'OTHER', vehicle_no: '30000', kind: 'AGV', mobility: '移动设备' });
  const task = savePlanNode(d, { name: '开箱检查', execution_role: '直接执行', planned_start: '2026-11-16', planned_finish: '2026-11-20' });
  configureDeployment(d, { task_id: task.task_id, name: task.name, mode: 'devices', device_ids: ['D1', 'D2', 'D3', 'D4', 'D5'],
    unit: '台', owner_id: 'M1', planned_start: '2026-11-16', planned_finish: '2026-11-20' });
  return { d, taskId: task.task_id };
}

test('paste tokens accept Chinese and Western separators and drop duplicates', () => {
  assert.deepEqual(pasteTokens('24111、24112，24113;24114\n24111  24115'), ['24111', '24112', '24113', '24114', '24115']);
});

test('pasted numbers split into selectable, already done, missing IP, outside the task and unknown', () => {
  const { d, taskId } = project();
  const item = id => deploymentItems(d, taskId).find(row => row.device_id === id);
  recordDeployment(d, taskId, { item_ids: [item('D1').record_id], date: '2026-11-17', performer: 'M1' }, '2026-11-18');
  const result = matchDeploymentPaste(d, taskId, '24111 24112、SN3 24114 30000 99999', new Set(['D4']));
  assert.deepEqual(result.selectable, [item('D2').record_id, item('D3').record_id]);
  assert.deepEqual(result.done, ['D1']);
  assert.deepEqual(result.missingIp, ['D4']);
  assert.deepEqual(result.notInTask, ['OTHER']);
  assert.deepEqual(result.unknown, ['99999']);
  recordDeployment(d, taskId, { item_ids: result.selectable, date: '2026-11-18', performer: 'M1' }, '2026-11-18');
  assert.deepEqual(matchDeploymentPaste(d, taskId, '24112 24113').done, ['D2', 'D3']);
});
