import { batchNetworkRows, networkDeviceNumber, previewBatchNetwork } from './batch-network.mjs';
import { deviceText } from './device-search.mjs';
import { networkProfile, networkProfiles, resolveProfileIp } from './network-profiles.mjs';
import { validIPv4 } from './network-fields.mjs';
import { taskDevices } from './linked-work.mjs';

const cellText = value => String(value ?? '').trim().replace(/^"(.*)"$/, '$1').trim();
const numberHeaders = ['设备编号', 'equipment_no'];
const ipHeaders = ['ip', 'ip地址', 'ip 地址'];

function sourceRows(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
    .map((line, index) => ({ line: index + 1, cells: line.split('\t').map(cellText) }))
    .filter(row => row.cells.some(Boolean));
  const first = lines[0]?.cells;
  if (first?.length === 2 && numberHeaders.includes(deviceText(first[0])) && ipHeaders.includes(deviceText(first[1])))
    lines.shift();
  return lines.map(({ line, cells }) => ({
    line, number: cells[0], ip: cells[1] || '',
    error: cells.length !== 2 ? '请粘贴设备编号和 IP 两列' : !cells[0] || !cells[1] ? '设备编号和 IP 都要填写' : '',
  }));
}

export function retainNetworkGroupSelections(previousText, nextText, selections) {
  const identity = row => JSON.stringify([deviceText(row.number), row.ip]);
  const uniqueRows = text => {
    const result = new Map();
    for (const row of sourceRows(text).filter(row => !row.error)) {
      const key = identity(row);
      result.set(key, result.has(key) ? null : row.line);
    }
    return result;
  };
  const before = uniqueRows(previousText);
  const after = uniqueRows(nextText);
  return Object.fromEntries([...after].flatMap(([key, line]) => {
    const profileId = selections[before.get(key)];
    return line && profileId ? [[line, profileId]] : [];
  }));
}

export function previewNetworkPaste(data, taskId, profileId, values, text) {
  return previewNetworkPasteRows(data, taskId, profileId, values, sourceRows(text));
}

function previewNetworkPasteRows(data, taskId, profileId, values, rows) {
  const profile = networkProfile(data, profileId);
  const available = new Map(batchNetworkRows(data, taskId, profileId).map(row => [row.id, row]));
  const linked = new Set(taskDevices(data, taskId).map(device => device.device_id));
  const byNumber = new Map();
  for (const device of data.devices) {
    const key = deviceText(device.equipment_no);
    if (!key) continue;
    if (!byNumber.has(key)) byNumber.set(key, []);
    byNumber.get(key).push(device);
  }
  const numbered = new Map();
  for (const row of rows) {
    const key = deviceText(row.number);
    if (key) {
      if (!numbered.has(key)) numbered.set(key, []);
      numbered.get(key).push(row);
    }
  }
  const next = { ...values };
  const addresses = new Map();
  for (const row of rows) {
    if (row.error) continue;
    const key = deviceText(row.number);
    const matches = byNumber.get(key) || [];
    if (numbered.get(key).length > 1) row.error = '粘贴清单中设备编号重复';
    else if (!matches.length) row.error = '找不到此设备编号';
    else if (matches.length > 1) row.error = '台账有多个相同编号，请核对设备';
    else {
      const device = matches[0];
      const target = available.get(device.device_id);
      if (!target) row.error = linked.has(device.device_id) ? '此设备按入网策略无需登记 IP' : '设备已在台账，请先关联到当前动作';
      else if (target.locked) row.error = target.locked;
      else {
        try {
          row.resolved = resolveProfileIp(profile, row.ip);
          row.id = target.id;
          row.previous = values[target.id] ?? target.record?.ip ?? '';
          row.device = target.device;
          next[target.id] = row.resolved;
          if (!addresses.has(row.resolved)) addresses.set(row.resolved, []);
          addresses.get(row.resolved).push(row);
        } catch (error) { row.error = error.message; }
      }
    }
  }
  const check = previewBatchNetwork(data, taskId, profileId, next);
  for (const row of rows) {
    if (!row.id) continue;
    const duplicate = addresses.get(row.resolved).find(other => other.id !== row.id);
    row.error = duplicate ? `与 ${networkDeviceNumber(duplicate.device)} 的 IP 重复` : check.errors.get(row.id) || '';
    row.warning = check.warnings.get(row.id) || '';
  }
  return { rows, values: next, pending: check.pending.length };
}

export function previewNetworkGroups(data, taskId, drafts, text, selections) {
  const profiles = networkProfiles(data);
  const rows = sourceRows(text);
  const occurrences = new Map(), buckets = new Map();
  for (const row of rows) {
    const key = deviceText(row.number);
    if (key) occurrences.set(key, (occurrences.get(key) || 0) + 1);
  }
  for (const row of rows) {
    if (row.error) continue;
    if (occurrences.get(deviceText(row.number)) > 1) {
      row.error = '粘贴清单中设备编号重复';
      continue;
    }
    const choices = validIPv4(row.ip) ? profiles.filter(profile => {
      try { resolveProfileIp(profile, row.ip); return true; }
      catch { return false; }
    }) : [];
    row.profileChoices = choices.map(profile => profile.id);
    row.profileId = selections[row.line] || (choices.length === 1 ? choices[0].id : '');
    if (!row.profileId) {
      row.error = choices.length ? '多个网段范围重叠，请选择' : '未匹配网段，请选择或核对完整 IP';
      continue;
    }
    if (!buckets.has(row.profileId)) buckets.set(row.profileId, []);
    buckets.get(row.profileId).push(row);
  }
  const groups = [...buckets.entries()].map(([profileId, groupRows]) => ({
    profileId, ...previewNetworkPasteRows(data, taskId, profileId, drafts[profileId] || {}, groupRows),
  }));
  return { rows, groups };
}
