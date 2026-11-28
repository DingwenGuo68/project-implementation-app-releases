import { projectBusinessDay } from "./project-time.mjs";
import { uid } from './data.mjs';
import { validateCustom } from '../data-model/engineering/rules.mjs';

// 可新选的工作内容。“参数配置”已停用：旧任务设置和旧记录仍可查看、编辑，不再新建。
export const WORK_CONTENT_OPTIONS = ['无', '网络信息', '检查与质量记录', '自定义工作记录'];
export const LEGACY_WORK_KINDS = ['参数配置'];
export const WORK_RECORD_KINDS = [...LEGACY_WORK_KINDS, ...WORK_CONTENT_OPTIONS.slice(2)];
export const isWorkContent = value => WORK_CONTENT_OPTIONS.includes(value) || LEGACY_WORK_KINDS.includes(value);
const assert = (condition, message) => { if (!condition) throw Error(message); };
const activeLinks = d => (d.links || []).filter(l => l.status === '有效');
const taskExists = (d, id) => d.tasks.some(t => t.task_id === id && t.applicability !== '不适用' && t.status !== '已取消' && !d.tasks.some(c => c.parent_id === id && c.status !== '已取消' && c.applicability !== '不适用'));
const otherEnd = (l, type, id, otherType) => l.source_type === type && l.source_id === id && l.target_type === otherType ? l.target_id : l.target_type === type && l.target_id === id && l.source_type === otherType ? l.source_id : null;
export const workRecordDevices = (d, record) => {
  const ids = new Set(activeLinks(d).filter(l => l.relation === '工作内容').map(l => otherEnd(l, 'custom_fields', record.custom_value_id, 'devices')).filter(Boolean));
  return d.devices.filter(v => ids.has(v.device_id));
};
export const workRecordTasks = (d, record) => {
  const ids = new Set([...(record.entity_type === 'tasks' ? [record.entity_id] : []), ...activeLinks(d).filter(l => l.relation === '工作内容').map(l => otherEnd(l, 'custom_fields', record.custom_value_id, 'tasks')).filter(Boolean)]);
  return d.tasks.filter(t => ids.has(t.task_id));
};
export const workRecords = (d, taskId, kind, deviceId) => (d.custom_fields || []).filter(r => WORK_RECORD_KINDS.includes(r.work_kind) && (!kind || r.work_kind === kind) && workRecordTasks(d, r).some(t => t.task_id === taskId) && (!deviceId || workRecordDevices(d, r).some(v => v.device_id === deviceId)));

function addLink(d, sourceType, sourceId, targetType, targetId) {
  if (activeLinks(d).some(l => l.source_type === sourceType && l.source_id === sourceId && l.target_type === targetType && l.target_id === targetId && l.relation === '工作内容')) return;
  d.links.push({ link_id: uid('LINK'), source_type: sourceType, source_id: sourceId, target_type: targetType, target_id: targetId, relation: '工作内容', status: '有效', effective_date: projectBusinessDay(d) });
}
export function linkWorkRecord(d, taskId, recordId) {
  assert(taskExists(d, taskId), '请选择有效的任务');
  const record = (d.custom_fields || []).find(r => r.custom_value_id === recordId);
  assert(record && WORK_RECORD_KINDS.includes(record.work_kind), '工作记录不存在，请重新选择');
  if (record.entity_type !== 'tasks' || record.entity_id !== taskId) addLink(d, 'tasks', taskId, 'custom_fields', recordId);
  return record;
}
export function saveWorkRecord(d, input, fieldKey = '') {
  assert(taskExists(d, input._taskId), '请选择有效的任务');
  assert(WORK_RECORD_KINDS.includes(input.work_kind), '请选择工作记录类别');
  assert(String(input.label || '').trim(), '请填写参数或检查项名称');
  assert(String(input.value ?? '').trim(), '请填写实际参数值或检查结果');
  const valueType = input.value_type || '文本';
  assert(['文本', '数值', '日期', '是非', '链接'].includes(valueType), '请选择有效的数据类型');
  if (valueType === '数值') assert(Number.isFinite(Number(input.value)), '请填写有效的数值');
  if (valueType === '日期') assert(/^\d{4}-\d{2}-\d{2}$/.test(input.value) && !Number.isNaN(Date.parse(input.value)) && new Date(input.value).toISOString().slice(0,10) === input.value, '日期请填写有效的 YYYY-MM-DD');
  if (valueType === '是非') assert(['是', '否'].includes(input.value), '是非类型请填写“是”或“否”');
  if (valueType === '链接') assert(/^https?:\/\//i.test(input.value), '链接请以 http:// 或 https:// 开头');
  if (input._deviceId) assert(d.devices.some(v => v.device_id === input._deviceId), '设备不存在，请重新选择');
  d.custom_fields ||= [];
  const old = d.custom_fields.find(r => r.custom_value_id === input.custom_value_id);
  if (input.custom_value_id) assert(old && WORK_RECORD_KINDS.includes(old.work_kind), '原工作记录不存在，不能覆盖其他扩展字段');
  assert(!LEGACY_WORK_KINDS.includes(input.work_kind) || old?.work_kind === input.work_kind,
    '“参数配置”已停用，请选择检查与质量记录或自定义工作记录');
  const r = { ...old, custom_value_id: old?.custom_value_id || uid('CUSTOM'), entity_type: old?.entity_type || 'tasks', entity_id: old?.entity_id || input._taskId, field_key: old?.field_key || fieldKey || uid('work'), work_kind: input.work_kind, label: input.label.trim(), value: String(input.value).trim(), value_type: valueType, unit: (input.unit || '').trim(), notes: (input.notes || '').trim(), updated_at: new Date().toISOString(), updated_by: input._updatedBy || '', revision: (Number(old?.revision) || 0) + 1 };
  // Local definitions mirror the existing SYS field-definition area. Names,
  // types and units are defined there; the 29-table row carries their copy.
  const previousDefinition = (d.custom_definitions || []).find(f => f.key === r.field_key);
  const definition = { ...previousDefinition, key:r.field_key, label:r.label, entity_type:r.entity_type, value_type:r.value_type, unit:r.unit, enabled:true, required:true, definition_version:(Number(previousDefinition?.definition_version)||0)+1, work_kind:r.work_kind };
  validateCustom(definition, r, d.tasks.find(t => t.task_id === r.entity_id));
  d.custom_definitions ||= [];
  const definitionIndex = d.custom_definitions.findIndex(f => f.key === definition.key);
  if (definitionIndex < 0) d.custom_definitions.push(definition); else d.custom_definitions[definitionIndex] = definition;
  const index = d.custom_fields.findIndex(x => x.custom_value_id === r.custom_value_id);
  if (index < 0) d.custom_fields.push(r); else d.custom_fields[index] = r;
  // Device association is shared by every page/task using this same record.
  if (!input._keepDeviceLinks) {
    for (const l of activeLinks(d)) if (l.relation === '工作内容' && otherEnd(l, 'custom_fields', r.custom_value_id, 'devices') && otherEnd(l, 'custom_fields', r.custom_value_id, 'devices') !== input._deviceId) Object.assign(l, {status:'已解除', released_date:projectBusinessDay(d), release_basis:'调整工作记录的关联设备；参数、质量与任务执行事实保留'});
    if (input._deviceId) addLink(d, 'custom_fields', r.custom_value_id, 'devices', input._deviceId);
  }
  linkWorkRecord(d, input._taskId, r.custom_value_id);
  return r;
}

const overallResultKey = 'overall-deployment-result';
export const requiresOverallDeploymentResult = task =>
  task?.category === '硬件实施' && task.measure !== '数量' && task.requires_execution_result === true;
export const overallDeploymentResult = (d, taskId) => (d.custom_fields || []).find(r =>
  r.entity_type === 'tasks' && r.entity_id === taskId && r.field_key === overallResultKey);

export function assertOverallDeploymentResult(d, taskId) {
  const task = d.tasks.find(t => t.task_id === taskId);
  if (requiresOverallDeploymentResult(task) && task.status !== '已完成' &&
    !String(overallDeploymentResult(d, taskId)?.value || '').trim())
    throw Error('请先登记实际执行结果，再确认整体任务完成。');
}

export function saveOverallDeploymentResult(d, taskId, value, role) {
  const task = d.tasks.find(t => t.task_id === taskId);
  assert(requiresOverallDeploymentResult(task) && taskExists(d, taskId), '请选择有效的整体实施任务。');
  assert(task.status !== '已完成', '任务已完成，请查看原登记结果。');
  assert(String(value ?? '').trim(), '请填写实际执行结果。');
  const old = overallDeploymentResult(d, taskId);
  const saved = saveWorkRecord(d, {
    custom_value_id: old?.custom_value_id, _taskId: taskId, _updatedBy: role,
    work_kind: '自定义工作记录', label: '实际执行结果', value, value_type: '文本',
  }, overallResultKey);
  task.actual_start ||= projectBusinessDay(d);
  task.status = '进行中';
  return saved;
}
