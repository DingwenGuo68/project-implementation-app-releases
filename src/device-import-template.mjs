import { DEVICE_IMPORT_FIELDS } from './project-config.mjs';
import { DEVICE_TEMPLATE_BASE64 } from './device-import-template-payload.mjs';

export const DEVICE_TEMPLATE_FILENAME = '设备清单导入模板.xlsx';
const aliases = {
  vehicle_no: ['车号', '机器人编号'], equipment_no: ['设备编号'], kind: ['设备类型', '类型'],
  nameplate: ['铭牌型号', '设备型号', '型号', '车型'], sn: ['sn序列号', 'sn', '序列号'],
  mac: ['mac地址', 'mac'], mobility: ['移动或固定', '移动或固定设备'],
  firmware_version: ['嵌入式版本号'], implementation_batch: ['实施批次', '批次'],
};
export const isDeviceTemplateInstructions = rows => String(rows?.[0]?.[0] || '').trim() === '填写说明（非设备清单，不可导入）';
export function mapDeviceImportHeaders(rows) {
  const headers = rows?.[0] || [];
  return Object.fromEntries(DEVICE_IMPORT_FIELDS.map(([key, label]) => {
    const candidates = [label.toLowerCase(), key, ...(aliases[key] || [])];
    const index = headers.findIndex(value => candidates.includes(String(value || '').trim().toLowerCase()));
    return [key, index < 0 ? '' : String(index)];
  }));
}
export function deviceTemplateBytes() {
  const binary = atob(DEVICE_TEMPLATE_BASE64);
  return Uint8Array.from(binary, value => value.charCodeAt(0));
}
export function downloadDeviceTemplate() {
  const blob = new Blob([deviceTemplateBytes()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = DEVICE_TEMPLATE_FILENAME;
  link.style.display = 'none';
  document.body.appendChild(link);
  try { link.click(); } finally {
    link.remove();
    // Keep the Blob alive until the browser has begun the local download.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
