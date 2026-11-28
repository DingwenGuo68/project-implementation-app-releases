import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo, TODAY } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import { createDetailedUpgrade, finishUpgradeBatch, matchBatchRows, pendingBatchRows, hardwareBatchGroups, upgradeGroups, matchDevicesByText } from '../src/upgrade-records.mjs';

function setup() {
  const data = seedDeploymentDemo(makeDemo(), TODAY);
  data.project.timezone = 'Europe/Amsterdam';
  const devices = data.devices.slice(0, 5);
  devices.forEach((device, i) => { device.current_version = 'v1'; device.vehicle_no ||= 'CAR-' + i; });
  const rows = createDetailedUpgrade(data, { kind: '设备软件', targets: devices.map(d => 'devices:' + d.device_id),
    target_version: 'v2', reason: '修复', package: 'agv-v2.bin', performer: '李工', registered_at: `${TODAY}T09:00` });
  return { data, devices, batchId: rows[0].batch_id };
}
const shared = extra => ({ after_version: 'v2', completed_at: `${TODAY}T11:20`, performer: '李工', ...extra });

test('unmarked objects succeed with the shared version; exceptions fail, roll back or stay pending', () => {
  const { data, devices, batchId } = setup();
  const [a, b, c, d] = pendingBatchRows(data, batchId);
  const counts = finishUpgradeBatch(data, batchId, shared({ exceptions: {
    [b.record_id]: { result: '失败', notes: '刷写超时' },
    [c.record_id]: { result: '已回退', after_version: 'v1' },
    [d.record_id]: { result: '本次未执行' },
  } }));
  assert.deepEqual(counts, { 成功: 2, 失败: 1, 已回退: 1, 本次未执行: 1 });
  const version = i => data.devices.find(x => x.device_id === devices[i].device_id).current_version;
  assert.deepEqual([0, 1, 2, 3].map(version), ['v2', 'v1', 'v1', 'v1']);
  assert.equal(data.upgrades.find(r => r.record_id === c.record_id).after_version, 'v1');
  assert.equal(data.upgrades.find(r => r.record_id === b.record_id).notes, '刷写超时');
  assert.equal(data.upgrades.find(r => r.record_id === a.record_id).result, '成功');
  assert.deepEqual(pendingBatchRows(data, batchId).map(r => r.record_id), [d.record_id]);
});

test('one invalid object leaves the whole batch unchanged', () => {
  const { data, batchId } = setup();
  const before = structuredClone(data);
  const [first] = pendingBatchRows(data, batchId);
  data.devices.find(d => d.device_id === first.device_id).current_version = 'changed';
  const snapshot = structuredClone(data);
  assert.throws(() => finishUpgradeBatch(data, batchId, shared()), /版本已变化/);
  assert.deepEqual(data, snapshot);
  assert.throws(() => finishUpgradeBatch(structuredClone(before), batchId, shared({ performer: '不存在' })));
  assert.throws(() => finishUpgradeBatch(structuredClone(before), batchId, shared({ completed_at: '2099-01-01T10:00' })), /未来/);
});

test('pasted vehicle numbers mark exceptions and report unknown tokens', () => {
  const { data, devices, batchId } = setup();
  const rows = pendingBatchRows(data, batchId);
  const { ids, unknown } = matchBatchRows(rows, data.devices, `${devices[0].vehicle_no}、${devices[2].vehicle_no}\nNOPE`);
  assert.equal(ids.length, 2);
  assert.deepEqual(unknown, ['NOPE']);
});

test('hardware list shows one row per batch with result counts; systems stay grouped as before', () => {
  const { data, batchId } = setup();
  const [first] = pendingBatchRows(data, batchId);
  finishUpgradeBatch(data, batchId, shared({ exceptions: { [first.record_id]: { result: '失败' } } }));
  const groups = hardwareBatchGroups(upgradeGroups(data.upgrades)).filter(g => g.scope === 'hardware');
  const batch = groups.find(g => g.id === 'batch:' + batchId);
  assert.equal(batch.rows.length, 5);
  assert.deepEqual(batch.counts, { 失败: 1, 成功: 4 });
  assert.deepEqual(batch.versions, ['v2']);
  assert.equal(groups.filter(g => g.rows.some(r => r.batch_id === batchId)).length, 1);
});

test('pasted numbers select ledger devices and report unknown ones', () => {
  const { data, devices } = setup();
  const { ids, unknown } = matchDevicesByText(data.devices, `${devices[1].vehicle_no}，${devices[3].vehicle_no} X-1`);
  assert.deepEqual(ids.sort(), [devices[1].device_id, devices[3].device_id].sort());
  assert.deepEqual(unknown, ['X-1']);
});
