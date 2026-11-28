import { isNetworkRecord, validIPv4, validNetworkAddress } from './network-fields.mjs';
import { sharesRegisteredSubnet } from './network-profiles.mjs';

export const networkDeviceNumber = device => device.equipment_no || device.vehicle_no || device.sn || device.device_id;

function addressKey(value) {
  const ip = String(value ?? '').trim();
  if (validIPv4(ip)) return ip.split('.').map(Number).join('.');
  if (!validNetworkAddress(ip)) return '';
  try {
    return new URL(`http://[${ip}]`).hostname;
  } catch {
    return ip.toLowerCase();
  }
}

export function networkAddressIndex(rows) {
  const index = new Map();
  for (const row of rows) {
    const key = addressKey(row.ip);
    if (!key) continue;
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(row);
  }
  return index;
}

export function networkAddressConflict(data, candidate, index = networkAddressIndex(data.systems)) {
  const occupied = new Set(), isolated = new Set();
  for (const row of index.get(addressKey(candidate.ip)) || []) {
    if (row === candidate || candidate.record_id && row.record_id === candidate.record_id) continue;
    // Multiple services can run on a single server address.
    if (!isNetworkRecord(row) && !isNetworkRecord(candidate)) continue;
    // Independent endpoints on one device can distinguish network uses with the same IP.
    if (candidate.device_id && row.device_id === candidate.device_id &&
        !candidate.network_profile_id && !row.network_profile_id) continue;
    const device = data.devices.find(d => d.device_id === row.device_id);
    const name = device ? networkDeviceNumber(device) : row.service_name || '项目配置';
    const names = sharesRegisteredSubnet(data, candidate, row) ? occupied : isolated;
    names.add(name);
  }
  return {
    error: occupied.size ? `IP 重复，占用对象：${[...occupied].join('、')}` : '',
    warning: isolated.size ? `其他网段的 ${[...isolated].join('、')} 使用此 IP，请核对网络是否隔离` : '',
  };
}
