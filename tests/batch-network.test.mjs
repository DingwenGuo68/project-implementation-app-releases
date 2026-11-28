import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject, savePlanNode } from '../src/project-config.mjs';
import { configureDeployment, deploymentItems, finishDeployment, recordDeployment } from '../src/deployment.mjs';
import { saveConfig } from '../src/linked-work.mjs';
import { saveNetworkProfile } from '../src/network-profiles.mjs';
import { batchNetworkRows, fillBatchNetworkIps, previewBatchNetwork, saveBatchNetwork } from '../src/batch-network.mjs';
import { previewNetworkGroups, previewNetworkPaste, retainNetworkGroupSelections } from '../src/network-paste.mjs';
import { networkReviewByDevice } from '../src/network-review.mjs';

function project() {
  const d = blankProject();
  const dates = { planned_start: '2026-11-17', planned_finish: '2026-11-20' };
  d.members.push({ member_id: 'PM', name: '测试人员' });
  d.devices.push(...[10, 2, 1, 3].map(n => ({
    device_id: 'D' + n, equipment_no: 'AGV-' + n, kind: 'AGV',
    network_policy: n === 3 ? '无需入网' : '入网并由我方记录',
  })));
  const task = savePlanNode(d, { name: '机器人入网', execution_role: '直接执行', ...dates });
  configureDeployment(d, { task_id: task.task_id, name: task.name, mode: 'devices',
    device_ids: d.devices.map(row => row.device_id), unit: '台', owner_id: 'PM', ...dates });
  const profile = saveNetworkProfile(d, {
    name: '入网测试段', start_ip: '192.0.2.10', end_ip: '192.0.2.200',
    subnet: '255.255.255.0', gateway: '192.0.2.1',
  });
  return { d, task, profile };
}

test('series follows device number, preserves filled cells and detects edited duplicates', () => {
  const { d, task, profile } = project();
  const rows = batchNetworkRows(d, task.task_id, profile.id);
  assert.deepEqual(rows.map(row => row.id), ['D1', 'D2', 'D10']);
  const values = fillBatchNetworkIps(profile, rows, { D2: '90' }, 0, 2, '10');
  assert.deepEqual(values, { D1: '192.0.2.10', D2: '90', D10: '192.0.2.12' });
  const duplicate = { ...values, D2: '010' };
  const result = previewBatchNetwork(d, task.task_id, profile.id, duplicate);
  assert.match(result.errors.get('D2'), /AGV-1/);
  assert.match(result.errors.get('D1'), /AGV-2/);
  assert.throws(() => saveBatchNetwork(d, task.task_id, profile.id, duplicate), /修正/);
  assert.equal(d.systems.length, 0);
  for (const invalid of ['1', '201', '192.0.3.10'])
    assert.ok(previewBatchNetwork(d, task.task_id, profile.id, { D1: invalid }).errors.has('D1'));
  d.project.site_wifi_ssid = 'Sample-WiFi';
  assert.equal(saveBatchNetwork(d, task.task_id, profile.id, values), 3);
  assert.ok(d.systems.every(row => row.use_site_wifi === '是'));
  assert.equal(d.links.filter(l => l.relation === '工作内容').length, 3);
  assert.deepEqual(d.quantities, []);
  assert.equal(task.status, '未开始');
});

test('registered IP conflicts are reported and swaps preserve the original records', () => {
  const { d, task, profile } = project();
  const save = (device_id, ip) => saveConfig(d, {
    device_id, ip, service_name: device_id, record_kind: '设备网络',
    network_profile_id: profile.id, notes: '原记录', _taskIds: [task.task_id],
  });
  const first = save('D1', '15'), second = save('D2', '16');
  assert.match(previewBatchNetwork(d, task.task_id, profile.id, { D10: '15' }).errors.get('D10'), /AGV-1/);
  assert.equal(saveBatchNetwork(d, task.task_id, profile.id, { D1: '16', D2: '15' }), 2);
  assert.equal(d.systems.find(row => row.record_id === first.record_id).ip, '192.0.2.16');
  assert.equal(d.systems.find(row => row.record_id === second.record_id).notes, '原记录');
  save('D1', '17');
  const locked = batchNetworkRows(d, task.task_id, profile.id).find(row => row.id === 'D1');
  assert.match(locked.locked, /多个端点/);
});

test('single and batch saves use the same project IP occupancy and name the owner', () => {
  const { d, task, profile } = project();
  const server = { record_kind: '系统软件', service_name: '测试服务器', ip: '192.0.2.025' };
  saveConfig(d, server);
  saveConfig(d, { ...server, service_name: '监控服务' });
  const { errors } = previewBatchNetwork(d, task.task_id, profile.id, { D1: '25' });
  assert.match(errors.get('D1'), /占用对象：测试服务器、监控服务/);
  const row = { record_kind: '设备网络', device_id: 'D1', service_name: 'AGV-1' };
  const unchanged = structuredClone(d);
  assert.throws(() => saveConfig(d, { ...row, network_profile_id: profile.id, ip: '25' }),
    error => error.message === errors.get('D1'));
  assert.throws(() => saveConfig(d, { ...row, ip: '192.0.2.25', subnet: profile.subnet, gateway: profile.gateway }),
    error => error.message === errors.get('D1'));
  assert.throws(() => saveBatchNetwork(d, task.task_id, profile.id, { D1: '25' }), /修正/);
  assert.deepEqual(d, unchanged);
  const saved = saveConfig(d, { ...row, network_profile_id: profile.id, ip: '26' });
  const competing = saveNetworkProfile(d, { ...profile, id: '', name: '同子网另一范围' });
  const occupied = previewBatchNetwork(d, task.task_id, competing.id, { D2: '26' }).errors.get('D2');
  assert.match(occupied, /AGV-1/);
  assert.throws(() => saveConfig(d, { ...row, device_id: 'D2', service_name: 'AGV-2',
    ip: '26', network_profile_id: competing.id }), error => error.message === occupied);
  assert.equal(saveConfig(d, { ...saved, notes: '复核' }).record_id, saved.record_id);
});

test('missing IP blocks only required device network confirmations and leaves the batch intact', () => {
  const { d, task, profile } = project();
  const action = d.tasks.find(row => row.task_id === task.task_id);
  action.work_content = '网络信息';
  d.devices.find(device => device.device_id === 'D2').network_policy = '入网由客户负责，可不记录';
  d.devices.find(device => device.device_id === 'D10').network_policy = '待确认';
  const items = deploymentItems(d, task.task_id);
  const day = '2026-11-17';
  const register = rows => recordDeployment(d, task.task_id,
    { item_ids: rows.map(row => row.record_id), date: day, performer: 'PM' }, day);
  const before = structuredClone(d);
  assert.throws(() => register(items), /AGV-1.*补录 IP/);
  assert.deepEqual(d, before);
  register(items.filter(item => item.device_id !== 'D1'));
  assert.throws(() => finishDeployment(d, task.task_id, day, day), /AGV-1.*补录 IP/);
  assert.equal(d.quantities.length, 3);
  saveBatchNetwork(d, task.task_id, profile.id, { D1: '42' });
  assert.equal(d.quantities.length, 3);
  register(items.filter(item => item.device_id === 'D1'));
  finishDeployment(d, task.task_id, day, day);
  assert.equal(action.status, '已完成');
});

test('a required-IP device may complete unboxing with no network record', () => {
  const { d, task } = project();
  const day = '2026-11-17';
  const ids = deploymentItems(d, task.task_id).map(row => row.record_id);
  recordDeployment(d, task.task_id, { item_ids: ids, date: day, performer: 'PM' }, day);
  finishDeployment(d, task.task_id, day, day);
  assert.equal(d.systems.length, 0);
});

test('Excel paste matches exact equipment numbers independently of position and keeps draft separate', () => {
  const { d, task, profile } = project();
  d.devices.find(row => row.device_id === 'D1').equipment_no = '001';
  const prior = structuredClone(d);
  const text = '\uFEFF设备编号\tIP 地址\r\nAGV-10\t192.0.2.152\r\n001\t19\r\n';
  const preview = previewNetworkPaste(d, task.task_id, profile.id, { D2: '90' }, text);
  assert.deepEqual(preview.rows.map(row => [row.line, row.id, row.error]), [[2, 'D10', ''], [3, 'D1', '']]);
  assert.deepEqual(preview.values, { D2: '90', D10: '192.0.2.152', D1: '192.0.2.19' });
  assert.deepEqual(d, prior);
  assert.equal(saveBatchNetwork(d, task.task_id, profile.id, preview.values), 3);
  assert.equal(d.systems.find(row => row.device_id === 'D1').ip, '192.0.2.19');
  const missing = previewNetworkPaste(d, task.task_id, profile.id, {}, '1\t20');
  assert.match(missing.rows[0].error, /找不到/);
});

test('paste marks duplicate devices, both repeated IP rows, existing allocations, missing and out-of-scope IDs', () => {
  const { d, task, profile } = project();
  d.systems.push({ record_id: 'SRV', service_name: '测试服务器', ip: '192.0.2.25' });
  const preview = text => previewNetworkPaste(d, task.task_id, profile.id, {}, text).rows;
  const rows = preview('设备编号\tIP\nAGV-1\t20\nAGV-2\t192.0.2.20\nAGV-10\t25\nMISSING\t40\nAGV-3\t41\nAGV-1');
  assert.match(rows[0].error, /设备编号重复/);
  assert.match(rows[2].error, /测试服务器/);
  assert.match(rows[3].error, /找不到/);
  assert.match(rows[4].error, /入网策略/);
  assert.match(rows[5].error, /两列/);
  d.devices.push({ device_id: 'OUTSIDE', equipment_no: 'AGV-99' });
  assert.match(preview('AGV-99\t99')[0].error, /先关联/);
  assert.ok(preview('AGV-1\t020\nAGV-2\t192.0.2.20').every(row => /IP 重复/.test(row.error)));
});

test('editing or moving a pasted row preserves other explicit subnet choices', () => {
  const source = '设备编号\tIP\nAGV-1\t192.0.2.151\nAGV-2\t192.0.2.152';
  const choices = { 2: 'one', 3: 'two' };
  const edited = source.replace('192.0.2.151', '192.0.2.153');
  assert.deepEqual(retainNetworkGroupSelections(source, edited, choices), { 3: 'two' });
  const moved = ['', ...source.split('\n')].join('\n');
  assert.deepEqual(retainNetworkGroupSelections(source, moved, choices), { 3: 'one', 4: 'two' });
  const duplicated = source + '\nAGV-1\t192.0.2.151';
  assert.deepEqual(retainNetworkGroupSelections(source, duplicated, choices), { 3: 'two' });
});

test('mixed paste suggests unique ranges and requires a decision for overlaps', () => {
  const { d, task, profile } = project();
  const other = saveNetworkProfile(d, { name: '二段', start_ip: '198.51.100.10', end_ip: '198.51.100.220',
    subnet: '255.255.255.0', gateway: '198.51.100.1' });
  saveNetworkProfile(d, { name: '重叠段', start_ip: '192.0.2.150', end_ip: '192.0.2.210',
    subnet: '255.255.255.0', gateway: '192.0.2.1' });
  const source = 'AGV-1\t192.0.2.20\nAGV-2\t198.51.100.20\nAGV-10\t192.0.2.191';
  const before = previewNetworkGroups(d, task.task_id, {}, source, {});
  assert.deepEqual(before.groups.map(group => [group.profileId, group.pending]), [[profile.id, 1], [other.id, 1]]);
  assert.match(before.rows[2].error, /重叠/);
  const after = previewNetworkGroups(d, task.task_id, {}, source, { 3: profile.id });
  assert.ok(after.rows.every(row => !row.error));
  assert.equal(after.groups[0].pending, 2);
  assert.match(previewNetworkGroups(d, task.task_id, {}, 'AGV-1\t203.0.113.10', {}).rows[0].error, /未匹配/);
});

test('network review distinguishes missing, incomplete, ready and exempt devices', () => {
  const { d, profile } = project();
  d.systems.push({ record_id: 'ready', device_id: 'D1', record_kind: '设备网络', network_profile_id: profile.id, ip: '192.0.2.17' },
    { record_id: 'legacy', device_id: 'D2', record_kind: '设备网络', ip: '192.0.2.18' });
  const review = networkReviewByDevice(d);
  assert.deepEqual(['D1','D2','D10','D3'].map(id => review.get(id).key), ['ready','review','missing','skip']);
  d.systems.push({ record_id: 'other', ip: '192.0.2.17' });
  assert.equal(networkReviewByDevice(d).get('D1').key, 'review');
});
