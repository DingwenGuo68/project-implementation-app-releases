import { deviceName } from "./deployment.mjs";
import { deviceNetworkPolicy, isConstructionScope, isHardwareScope, recordsNetwork } from "./hardware.mjs";
import { actionConfigs, taskDevices } from "./linked-work.mjs";
import { LEGACY_WORK_KINDS, WORK_CONTENT_OPTIONS, WORK_RECORD_KINDS, workRecordDevices, workRecords } from "./work-content.mjs";

const DEFAULT_WORK_KIND = "检查与质量记录";
// 页签：可新建的类型；旧“参数配置”只在本任务已有此类记录时显示，便于查看。
export function workKindTabs(data, task) {
  const construction = isConstructionScope(data.scopes.find(scope => scope.scope_id === task?.scope_id));
  const legacy = task ? LEGACY_WORK_KINDS.filter(kind => workRecords(data, task.task_id, kind).length) : [];
  return [...WORK_CONTENT_OPTIONS.slice(1).filter(value => value !== "网络信息" || !construction), ...legacy];
}
export function initialWorkKind(data, task) {
  if (!task) return DEFAULT_WORK_KIND;
  const construction = isConstructionScope(data.scopes.find(scope => scope.scope_id === task.scope_id));
  const configured = task.work_content === "系统与网络" ? "网络信息" : task.work_content;
  const tabs = workKindTabs(data, task);
  if (WORK_RECORD_KINDS.includes(configured) && tabs.includes(configured) || configured === "网络信息" && !construction) return configured;
  if (construction) return DEFAULT_WORK_KIND;
  if (actionConfigs(data, task.task_id).length) return "网络信息";
  const kinds = new Set(workRecords(data, task.task_id).map(record => record.work_kind));
  return kinds.size === 1 ? [...kinds][0] : DEFAULT_WORK_KIND;
}

export function quickNetworkEntry(data, taskId, deviceId) {
  const task = data.tasks.find(row => row.task_id === taskId);
  const scope = data.scopes.find(row => row.scope_id === task?.scope_id);
  if (isConstructionScope(scope)) return { records: [], draft: null };
  const scopeDevices = taskDevices(data, taskId);
  const eligible = scopeDevices.filter(device => recordsNetwork(deviceNetworkPolicy(data, device)));
  const devices = deviceId ? eligible.filter(device => device.device_id === deviceId) : eligible;
  const ids = new Set(devices.map(device => device.device_id));
  const linked = new Set(actionConfigs(data, taskId).map(row => row.record_id));
  const records = data.systems.filter(row => row.device_id ? ids.has(row.device_id) : !deviceId && linked.has(row.record_id));
  if (records.length > 1 || devices.length > 1) return { records, draft: null };
  if (records.length) return { records, draft: records[0] };
  const device = devices[0];
  if (device) return { records, draft: { record_kind: "设备网络", device_id: device.device_id,
    service_name: deviceName(device), instance_key: deviceName(device), mac: device.mac || "" } };
  if (deviceId || scopeDevices.length || isHardwareScope(scope)) return { records, draft: null };
  return { records, draft: { record_kind: "网络设备", service_name: "", instance_key: "" } };
}

export function workRecordDraft(data, kind, record, deviceId) {
  return record ? { ...record, _deviceId: workRecordDevices(data, record)[0]?.device_id || "" }
    : { work_kind: kind, value_type: "文本", label: "", value: "", unit: "", notes: "", _deviceId: deviceId || "" };
}

export function quickWorkRecord(data, taskId, kind, deviceId) {
  const records = workRecords(data, taskId, kind, deviceId);
  const devices = taskDevices(data, taskId);
  if (records.length > 1) return null;
  const record = records[0];
  if (record && !deviceId && devices.length > 1 && workRecordDevices(data, record).length) return null;
  return workRecordDraft(data, kind, record, deviceId || (devices.length === 1 ? devices[0].device_id : ""));
}
