import { deviceNetworkPolicy } from './hardware.mjs';
import { isNetworkRecord } from './network-fields.mjs';
import { networkDeviceNumber } from './network-address-conflict.mjs';

export const isDeviceNetworkTask = task =>
  task?.quantity_source === '逐项用例' && ['网络信息', '系统与网络'].includes(task.work_content);

export function devicesMissingRequiredIp(data, task, items) {
  if (!isDeviceNetworkTask(task)) return [];
  const applicableItems = items ?? data.tests.filter(item => item.task_id === task.task_id && item.active === '是');
  const deviceIds = new Set(applicableItems.map(item => item.device_id));
  const configured = new Set(data.systems.filter(row =>
    isNetworkRecord(row) && String(row.ip ?? '').trim()).map(row => row.device_id));
  return data.devices.filter(device => deviceIds.has(device.device_id) &&
    !configured.has(device.device_id) && deviceNetworkPolicy(data, device) === '入网并由我方记录');
}

export function requireDeviceIps(data, task, items) {
  const missing = devicesMissingRequiredIp(data, task, items);
  if (!missing.length) return;
  const numbers = missing.slice(0, 3).map(networkDeviceNumber);
  const label = numbers.join('、') + (missing.length > numbers.length ? `等 ${missing.length} 台` : '');
  throw Error(`${label} 需由我方登记 IP，请先补录 IP 再确认入网`);
}
