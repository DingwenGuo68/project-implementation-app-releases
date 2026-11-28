import { deviceNetworkPolicy, recordsNetwork } from './hardware.mjs';
import { configTasks, saveConfig, taskDevices } from './linked-work.mjs';
import { networkProfile, resolveProfileIp } from './network-profiles.mjs';
import { isNetworkRecord } from './network-fields.mjs';
import { networkAddressConflict, networkAddressIndex, networkDeviceNumber } from './network-address-conflict.mjs';
import { siteWifi } from './site-wifi.mjs';
import { confirmation, deploymentItems, deploymentProgress, isDeployment, recordDeployment } from './deployment.mjs';

export { networkDeviceNumber };
const address = value => String(value ?? '').trim();
const ipv4Number = value => value.split('.').reduce((total, part) => total * 256 + Number(part), 0);

export function batchNetworkRows(data, taskId, profileId) {
  const devices = taskDevices(data, taskId).filter(device => recordsNetwork(deviceNetworkPolicy(data, device)));
  return devices.map(device => {
    const configs = data.systems.filter(row => row.device_id === device.device_id && isNetworkRecord(row));
    const matches = configs.filter(row => row.network_profile_id === profileId);
    const record = matches.length === 1 ? matches[0] : null;
    const locked = matches.length > 1 ? '同网段有多个端点，请逐台选择' :
      !record && configs.length ? '已有其他配置，请逐台核对' : '';
    return { id: device.device_id, device, record, locked };
  }).sort((a, b) => networkDeviceNumber(a.device).localeCompare(networkDeviceNumber(b.device), 'zh-CN', { numeric: true }));
}

export function fillBatchNetworkIps(profile, rows, values, startIndex, endIndex, startIp) {
  const anchor = resolveProfileIp(profile, startIp);
  let number = ipv4Number(anchor);
  const next = { ...values };
  for (const row of rows.slice(startIndex, endIndex + 1)) {
    if (row.locked) continue;
    if (!address(next[row.id] ?? row.record?.ip)) {
      next[row.id] = number > 0xffffffff ? '超出 IPv4 范围' :
        [24, 16, 8, 0].map(shift => (number >>> shift) & 255).join('.');
    }
    number++;
  }
  return next;
}

export function previewBatchNetwork(data, taskId, profileId, values) {
  const profile = networkProfile(data, profileId);
  const rows = batchNetworkRows(data, taskId, profileId);
  const errors = new Map(), warnings = new Map(), pending = [];
  if (!profile) return { errors, warnings, pending };
  for (const row of rows) {
    if (row.locked || !Object.hasOwn(values, row.id)) continue;
    if (!address(values[row.id]) && !row.record) continue;
    try {
      const ip = resolveProfileIp(profile, values[row.id]);
      if (row.record?.ip === ip && configTasks(data, row.record).some(t => t.task_id === taskId)) continue;
      pending.push({ ...row, ip });
    } catch (error) {
      errors.set(row.id, error.message);
    }
  }
  const changedIds = new Set(pending.map(row => row.record?.record_id).filter(Boolean));
  const proposed = pending.map(row => ({
    record_id: row.record?.record_id, record_kind: '设备网络', device_id: row.id,
    ip: row.ip, network_profile_id: profileId,
  }));
  const index = networkAddressIndex([...data.systems.filter(row => !changedIds.has(row.record_id)), ...proposed]);
  for (const row of proposed) {
    const { error, warning } = networkAddressConflict(data, row, index);
    if (error) errors.set(row.device_id, error);
    if (warning) warnings.set(row.device_id, warning);
  }
  return { errors, warnings, pending };
}

const toIp = n => [24, 16, 8, 0].map(shift => (n >>> shift) & 255).join('.');

// 按共用网段为本任务中还没有 IP 的设备自动分配：从起始地址起，跳过已被任何记录占用的地址，
// 按设备编号顺序逐台分配。地址不足时整体报错，不做部分分配。
export function autoAssignNetworkIps(data, taskId, profileId) {
  const profile = networkProfile(data, profileId);
  if (!profile) throw Error('请先在“共用网段”设置本现场使用的网段');
  const pending = batchNetworkRows(data, taskId, profileId).filter(row => !row.record && !row.locked);
  if (!pending.length) return {};
  const used = new Set(data.systems.map(row => address(row.ip)).filter(Boolean));
  const end = ipv4Number(resolveProfileIp(profile, profile.end_ip));
  let n = ipv4Number(resolveProfileIp(profile, profile.start_ip));
  const values = {};
  for (const row of pending) {
    while (n <= end && used.has(toIp(n))) n++;
    if (n > end) throw Error(`网段“${profile.name}”可用地址不足，还有 ${pending.length - Object.keys(values).length} 台未分配`);
    values[row.id] = toIp(n); used.add(toIp(n)); n++;
  }
  return values;
}

// 填写 IP 后可一并登记的入网完成量（仅设备部署任务，人员勾选后才写入）：
// - 逐台任务：已有 IP（或本次将保存 IP）且尚未确认的设备逐台确认；
// - 手工数量任务：无法知道原完成量对应哪几台，只按“本任务设备中已登记 IP 的台数”补登差额。
export function networkCompletionPlan(data, taskId, pendingDeviceIds = []) {
  const task = data.tasks.find(row => row.task_id === taskId);
  if (!isDeployment(task) || task.status === '已完成' || task.applicability !== '适用') return null;
  const devices = taskDevices(data, taskId);
  const withIp = new Set([...pendingDeviceIds, ...data.systems
    .filter(row => isNetworkRecord(row) && address(row.ip)).map(row => row.device_id)]);
  if (task.quantity_source === '逐项用例') {
    const items = deploymentItems(data, taskId).filter(item => withIp.has(item.device_id) && !confirmation(data, item));
    return items.length ? { mode: 'items', count: items.length, items } : null;
  }
  if (task.measure !== '数量' || !Number(task.planned_quantity)) return null;
  const ipDevices = devices.filter(device => withIp.has(device.device_id)).length;
  const { completed } = deploymentProgress(data, task);
  const count = Math.min(ipDevices, Number(task.planned_quantity)) - completed;
  return count > 0 ? { mode: 'quantity', count, ipDevices, completed } : null;
}

export function confirmBatchNetwork(data, taskId, { date, performer }, today) {
  const plan = networkCompletionPlan(data, taskId);
  if (!plan) return 0;
  if (plan.mode === 'items')
    recordDeployment(data, taskId, { item_ids: plan.items.map(item => item.record_id), date, performer }, today);
  else
    recordDeployment(data, taskId, { quantity: plan.count, date, performer,
      reason: `批量填写 IP 后补登：本任务 ${plan.ipDevices} 台设备已登记 IP，原已完成 ${plan.completed}` }, today);
  return plan.count;
}

export function saveBatchNetwork(data, taskId, profileId, values) {
  if (!networkProfile(data, profileId)) throw Error('请选择有效的网段');
  const { errors, pending } = previewBatchNetwork(data, taskId, profileId, values);
  if (errors.size) throw Error('请先修正表中标出的 IP 问题');
  if (!pending.length) throw Error('没有可保存的 IP 变更');
  const draft = { ...data, systems: structuredClone(data.systems), links: structuredClone(data.links) };
  // Check an address swap against the proposed final state while keeping record IDs.
  const changedIds = new Set(pending.map(row => row.record?.record_id).filter(Boolean));
  for (const row of draft.systems) if (changedIds.has(row.record_id)) row.ip = '';
  for (const { device, record, ip } of pending) {
    const taskIds = new Set(record ? configTasks(data, record).map(task => task.task_id) : []);
    taskIds.add(taskId);
    const name = networkDeviceNumber(device);
    saveConfig(draft, {
      ...(record || {
        record_kind: '设备网络', service_name: name, instance_key: name,
        use_site_wifi: siteWifi(data).ssid ? '是' : '否',
      }),
      device_id: device.device_id, network_profile_id: profileId, ip,
      _taskIds: [...taskIds],
    });
  }
  data.systems = draft.systems;
  data.links = draft.links;
  return pending.length;
}
