import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo, TODAY } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import { importDevices } from '../src/project-config.mjs';
import {
  saveConfig, configTasks, actionConfigs, createAction,
  createUpgrade, finishUpgrade, recordVerification,
} from '../src/linked-work.mjs';

const demo = () => seedDeploymentDemo(makeDemo(), TODAY);
const network = {
  record_kind: '设备网络', device_id: 'D1', service_name: 'AGV-001',
  ip: '192.0.2.10', subnet: '255.255.255.0', gateway: '192.0.2.1',
  _taskIds: ['A2'],
};
const upgrade = {
  targets: ['devices:D1'], kind: '设备软件', date: TODAY,
  performer: '李工', reason: '修正通信问题', target_version: '2.0',
};
const validationTask = (d) => createAction(d, {
  name: '本次通信验证', parent_id: 'TPL-8.2', owner_name: '李工',
  planned_start: TODAY, planned_finish: '2026-10-02',
});

test('shared configuration stays editable after its existing action is removed from the active plan', () => {
  const d = demo(), row = saveConfig(d, network);
  d.tasks.find(t => t.task_id === 'A2').applicability = '不适用';
  const tasks = structuredClone(d.tasks), events = structuredClone(d.quantities);
  const saved = saveConfig(d, { ...row, notes: '核对旧动作后的端点备注', _taskIds: ['A2'] });
  assert.equal(saved.record_id, row.record_id);
  assert.equal(actionConfigs(d, 'A2', 'D1')[0].notes, '核对旧动作后的端点备注');
  assert.deepEqual(configTasks(d, saved).map(t => t.task_id), ['A2']);
  assert.deepEqual(d.tasks, tasks);
  assert.deepEqual(d.quantities, events);
  const before = structuredClone(d);
  assert.throws(() => saveConfig(d, {
    record_kind: '服务', service_name: '不应新增到已移除动作', _taskIds: ['A2'],
  }), /有效实施叶子动作/);
  assert.deepEqual(d, before);
});

test('one service can keep distinct port and URL endpoints while rejecting an exact duplicate', () => {
  const d = demo();
  const base = { record_kind: '服务', service_name: 'RCS API', instance_key: 'RCS-01', ip: '192.0.2.20' };
  const first = saveConfig(d, { ...base, port: 8080, _taskIds: ['A2'] });
  const second = saveConfig(d, { ...base, port: 8090, _taskIds: ['A2'] });
  const third = saveConfig(d, { ...base, port: 8090, url: 'https://example.invalid/api/a', _taskIds: ['A2'] });
  const fourth = saveConfig(d, { ...base, port: 8090, url: 'https://example.invalid/api/b', _taskIds: ['A2'] });
  assert.equal(new Set([first, second, third, fourth].map(r => r.record_id)).size, 4);
  assert.equal(actionConfigs(d, 'A2').filter(r => r.service_name === base.service_name).length, 4);
  const before = structuredClone(d);
  assert.throws(() => saveConfig(d, { ...base, port: 8090, url: 'https://example.invalid/api/b' }), /已经存在/);
  assert.deepEqual(d, before);
});

test('requesting a new action cannot silently save only a static configuration when its name is blank', () => {
  const d = demo(), before = structuredClone(d);
  assert.throws(() => saveConfig(d, {
    record_kind: '服务', service_name: '需要计划动作的配置',
    _newTask: { name: '  ', owner_name: '李工', planned_start: TODAY },
  }), /新动作名称/);
  assert.deepEqual(d, before);
});

test('a deliberately static configuration still saves without creating a task', () => {
  const d = demo(), count = d.tasks.length;
  const row = saveConfig(d, { record_kind: '服务', service_name: '静态参考配置' });
  assert.equal(d.tasks.length, count);
  assert.deepEqual(configTasks(d, row), []);
});

test('creating an upgrade rejects nonexistent calendar dates without adding history', () => {
  for (const date of ['2026-02-30', '2026-09-00', '2026-2-03']) {
    const d = demo(), before = structuredClone(d);
    assert.throws(() => createUpgrade(d, { ...upgrade, date }), /日期/);
    assert.deepEqual(d, before);
  }
});

test('upgrade results cannot persist an invalid calendar date or update the current version', () => {
  const d = demo(), row = createUpgrade(d, upgrade)[0], before = structuredClone(d);
  assert.throws(() => finishUpgrade(d, row.record_id, {
    result: '成功', after_version: '2.0', date: '2026-02-30', performer: '李工',
  }), /日期/);
  assert.deepEqual(d, before);
});

test('ordinary verification cannot create a completed task or event with an invalid calendar date', () => {
  const d = demo(), task = validationTask(d), before = structuredClone(d);
  assert.throws(() => recordVerification(d, 'tasks', task.task_id, {
    result: '通过', date: '2026-02-30', performer: '李工', confirm: true,
  }), /日期/);
  assert.deepEqual(d, before);
});

test('reimport cannot replace an upgrade-confirmed firmware version with an old inventory value', () => {
  const d = demo(), device = d.devices.find(v => v.device_id === 'D1');
  device.firmware_version = 'FW-1';
  const row = createUpgrade(d, { ...upgrade, kind: '嵌入式程序', target_version: 'FW-2' })[0];
  finishUpgrade(d, row.record_id, {
    result: '成功', after_version: 'FW-2', date: TODAY, performer: '李工',
  });
  const before = structuredClone(d);
  assert.throws(() => importDevices(d, [
    ['车号', '嵌入式版本号'], [device.vehicle_no, 'FW-1'],
  ], { vehicle_no: '0', firmware_version: '1' }, true), /升级.*版本|版本.*升级/);
  assert.deepEqual(d, before);
  // Matching or omitted version values still allow normal inventory maintenance.
  importDevices(d, [['车号', '嵌入式版本号', '备注'], [device.vehicle_no, 'FW-2', '已核对清单']],
    { vehicle_no: '0', firmware_version: '1', notes: '2' }, true);
  importDevices(d, [['车号', '备注'], [device.vehicle_no, '补充说明']],
    { vehicle_no: '0', notes: '1' }, true);
  assert.equal(device.firmware_version, 'FW-2');
  assert.equal(device.notes, '补充说明');
  assert.equal(d.upgrades.find(u => u.record_id === row.record_id).after_version, 'FW-2');
});
