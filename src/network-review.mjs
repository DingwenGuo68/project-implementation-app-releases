import { deviceNetworkPolicy, networkComplete, recordsNetwork } from './hardware.mjs';
import { isNetworkRecord } from './network-fields.mjs';
import { effectiveNetworkConfig, networkProfile, resolveProfileIp } from './network-profiles.mjs';
import { networkAddressConflict, networkAddressIndex } from './network-address-conflict.mjs';

export function networkReviewByDevice(data) {
  const records = new Map(), addresses = networkAddressIndex(data.systems);
  for (const row of data.systems) {
    if (row.device_id && isNetworkRecord(row)) {
      if (!records.has(row.device_id)) records.set(row.device_id, []);
      records.get(row.device_id).push(row);
    }
  }
  return new Map(data.devices.map(device => {
    const id = device.device_id, own = records.get(id) || [];
    if (!recordsNetwork(deviceNetworkPolicy(data, device))) return [id, { key: 'skip', label: '按策略无需登记 IP' }];
    if (!own.some(record => String(record.ip ?? '').trim())) return [id, { key: 'missing', label: '缺网络配置' }];
    for (const row of own) {
      const config = effectiveNetworkConfig(data, row);
      if (!networkComplete(config)) return [id, { key: 'review', label: '需核对 · 配置不完整' }];
      if (row.network_profile_id) {
        try { resolveProfileIp(networkProfile(data, row.network_profile_id), config.ip); }
        catch { return [id, { key: 'review', label: '需核对 · 地址或网段无效' }]; }
      }
      const { error } = networkAddressConflict(data, row, addresses);
      if (error) return [id, { key: 'review', label: `需核对 · ${error}` }];
    }
    return [id, { key: 'ready', label: '已填网络配置' }];
  }));
}
