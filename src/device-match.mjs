import { confirmation, deploymentItems } from './deployment.mjs';

// 粘贴车号 / 设备编号 / SN（逗号、顿号、分号、空格或换行分隔），按台账精确匹配。
export const pasteTokens = text =>
  [...new Set(String(text || '').split(/[\s,，、;；]+/).map(v => v.trim()).filter(Boolean))];

export function matchDevicesByText(devices, text) {
  const ids = new Set(), unknown = [];
  for (const token of pasteTokens(text)) {
    const hits = devices.filter(device => [device.vehicle_no, device.equipment_no, device.sn].some(v => String(v ?? '') === token));
    if (hits.length) hits.forEach(device => ids.add(device.device_id)); else unknown.push(token);
  }
  return { ids: [...ids], unknown };
}

// 逐台任务：把粘贴的编号分成可登记、已完成、缺 IP、不在本任务、台账未找到。
export function matchDeploymentPaste(data, taskId, text, missingIpDeviceIds = new Set()) {
  const { ids, unknown } = matchDevicesByText(data.devices, text);
  const items = new Map(deploymentItems(data, taskId).map(item => [item.device_id, item]));
  const result = { selectable: [], done: [], missingIp: [], notInTask: [], unknown };
  for (const deviceId of ids) {
    const item = items.get(deviceId);
    if (!item) result.notInTask.push(deviceId);
    else if (confirmation(data, item)) result.done.push(deviceId);
    else if (missingIpDeviceIds.has(deviceId)) result.missingIp.push(deviceId);
    else result.selectable.push(item.record_id);
  }
  return result;
}
