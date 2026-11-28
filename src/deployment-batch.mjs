import { configureDeployment, deploymentCandidates, isDeployment } from './deployment.mjs';
import { isDirectRoot, isPlanActionNode } from '../data-model/engineering/rules.mjs';
import { isConstructionScope, isHardwareScope, scopeDevices } from './hardware.mjs';
import { acceptPlanTasks, planDateChanges } from './plan-schedule.mjs';
import { WORK_CONTENT_OPTIONS, isWorkContent, workRecords } from './work-content.mjs';

import { PERCENT_MODE_LABELS } from './percent-progress.mjs';

const modes = ['devices', 'quantity', 'overall', ...Object.keys(PERCENT_MODE_LABELS)];
const error = reason => ({ eligible: false, status: 'error', reason });
const skip = reason => ({ eligible: false, status: 'skipped', reason });

export function deploymentBatchEligibility(d, task) {
  if (!task) return error('原计划动作不存在，请重新选择。');
  if (isDeployment(task) || task.category === '硬件实施')
    return skip('已设置为硬件实施任务，请从任务设置维护。');
  if (['已完成', '进行中'].includes(task.status) || task.actual_start || task.actual_finish ||
    d.quantities.some(row => row.task_id === task.task_id) ||
    d.tests.some(row => row.task_id === task.task_id) || workRecords(d, task.task_id).length)
    return skip('已有实际执行、日计划或登记明细，请保留原记录并单独维护。');
  if (task.applicability !== '适用' || task.status === '已取消')
    return error('请先在计划中恢复或启用此动作。');
  if (!isPlanActionNode(task, d.tasks) || task.measure === '数量')
    return error('请选择具体任务或未拆分任务的小节点。汇总节点和原数量任务请在计划中维护。');
  const parent = d.tasks.find(row => row.task_id === task.parent_id);
  if (!isDirectRoot(task) && (!parent || parent.applicability !== '适用' || parent.status === '已取消' || parent.measure === '数量'))
    return error('请先在计划中核对有效的主归属节点。');
  return { eligible: true, status: 'ready', reason: '' };
}

export const deploymentBatchCandidates = d => deploymentCandidates(d).filter(task =>
  deploymentBatchEligibility(d, task).eligible);

const CONSTRUCTION_REFERENCES = new Set(['LIB-X014', 'LIB-X017', 'LIB-X018']);

export function suggestDeploymentSettings(data, task) {
  const scope = task.scope_id && data.scopes.find(row => row.scope_id === task.scope_id && row.active !== false && isHardwareScope(row));
  if (isConstructionScope(scope)) {
    const target = Number(scope.planned_quantity);
    const unit = scope.unit?.trim();
    return Number.isInteger(target) && target > 0 && unit
      ? { scope_id: scope.scope_id, mode: 'quantity', device_ids: [], target, unit }
      : { scope_id: scope.scope_id, mode: 'overall', device_ids: [], target: '', unit: unit || '' };
  }
  if (scope) {
    const device_ids = scopeDevices(data, scope.scope_id).map(device => device.device_id);
    if (device_ids.length) return { scope_id: scope.scope_id, mode: 'devices', device_ids, target: '', unit: scope.unit || '台' };
  }
  if (!task.scope_id && CONSTRUCTION_REFERENCES.has(task.library_id))
    return { scope_id: '', mode: 'overall', device_ids: [], target: '', unit: '' };
  return null;
}

function resolveOwner(d, task, selectedId) {
  if (task.owner_id) {
    const owner = d.members.find(member => member.member_id === task.owner_id);
    if (!owner) throw Error('原负责人无法在项目成员中找到，请先在计划中核对。');
    if (selectedId && selectedId !== task.owner_id) throw Error('已有负责人请在计划中调整。');
    return owner;
  }
  if (task.owner_name?.trim()) {
    const matches = d.members.filter(member => member.name === task.owner_name);
    if (matches.length !== 1) throw Error('原负责人姓名无法唯一对应项目成员，请先在计划中核对。');
    if (selectedId && selectedId !== matches[0].member_id) throw Error('已有负责人请在计划中调整。');
    return matches[0];
  }
  const owner = d.members.find(member => member.member_id === selectedId && member.active !== '否' && member.name?.trim());
  if (!owner) throw Error('原计划未分配负责人，请选择在用的项目成员。');
  return owner;
}

function configuration(d, task, entry) {
  if (!modes.includes(entry.mode)) throw Error('请选择逐台设备、按数量、按百分比或整体确认。');
  const scopeId = entry.scope_id ?? task.scope_id ?? '';
  const scope = scopeId ? d.scopes.find(row => row.scope_id === scopeId) : null;
  if (scopeId && (!isHardwareScope(scope) || scope.active === false))
    throw Error('关联范围需选择已启用的硬件或施工范围，也可不关联范围。');

  let deviceIds = [];
  if (entry.mode === 'devices') {
    if (isConstructionScope(scope)) throw Error('施工范围按数量、百分比或整体任务跟踪，不登记为逐台设备。');
    if (!Array.isArray(entry.device_ids) || !entry.device_ids.length) throw Error('请至少选择一台已登记设备。');
    deviceIds = [...new Set(entry.device_ids)];
    const available = new Set((scope ? scopeDevices(d, scopeId) : d.devices).map(device => device.device_id));
    if (deviceIds.some(id => !available.has(id)))
      throw Error(scope ? '所选设备必须属于该硬件分组，请核对设备范围。' : '所选设备不存在，请从当前台账选择。');
  }

  const workContent = entry.work_content || task.work_content || '无';
  if (!WORK_CONTENT_OPTIONS.includes(workContent) && workContent !== '系统与网络' &&
    !(isWorkContent(workContent) && workContent === task.work_content))
    throw Error('请选择有效的工作记录类型。');
  const owner = resolveOwner(d, task, entry.owner_id);
  return {
    task_id: task.task_id,
    name: task.name,
    scope_id: scopeId,
    mode: entry.mode,
    device_ids: deviceIds,
    target: entry.target,
    unit: entry.unit ?? scope?.unit ?? (entry.mode === 'devices' ? '台' : ''),
    owner_id: owner.member_id,
    planned_start: task.planned_start,
    planned_finish: task.planned_finish,
    area: entry.area ?? task.work_area ?? '',
    hardware_category: entry.hardware_category ?? task.hardware_category ?? '',
    work_content: workContent,
  };
}

function preservePlanFields(original, configured) {
  // The batch adds registration settings to an existing action. In particular,
  // name-only owners from plan CSV imports stay name-only until edited in plan.
  for (const key of ['name', 'notes', 'actual_start', 'actual_finish']) {
    if (Object.hasOwn(original, key)) configured[key] = original[key];
    else delete configured[key];
  }
  if (original.owner_id || original.owner_name?.trim()) {
    for (const key of ['owner_id', 'owner_name']) {
      if (Object.hasOwn(original, key)) configured[key] = original[key];
      else delete configured[key];
    }
  }
}

function prepareBatch(d, entries) {
  if (!Array.isArray(entries) || !entries.length) throw Error('请选择要设置的计划动作。');
  const draft = { ...d, tasks: structuredClone(d.tasks), tests: structuredClone(d.tests), project: { ...d.project } };
  const tasks = new Map(d.tasks.map(task => [task.task_id, task]));
  const counts = new Map();
  for (const entry of entries) counts.set(entry?.task_id, (counts.get(entry?.task_id) || 0) + 1);

  const rows = entries.map(entry => {
    const taskId = entry?.task_id;
    const task = tasks.get(taskId);
    const row = {
      task_id: taskId, name: task?.name || '原动作不存在', wbs: task?.wbs,
      mode: entry?.mode, planned_start: task?.planned_start, planned_finish: task?.planned_finish,
      owner_name: task?.owner_name, scope_id: entry?.scope_id ?? task?.scope_id ?? '',
    };
    if (counts.get(taskId) > 1) return { ...row, status: 'error', reason: '同一计划动作只可配置一次，请移除重复选择。' };
    const eligibility = deploymentBatchEligibility(d, task);
    if (!eligibility.eligible) return { ...row, status: eligibility.status, reason: eligibility.reason };

    try {
      const input = configuration(d, task, entry);
      const configured = configureDeployment(draft, input);
      preservePlanFields(task, configured);
      if (input.mode === 'overall') configured.requires_execution_result = true;
      return {
        ...row, status: 'ready', reason: '', target: configured.planned_quantity, unit: configured.unit,
        device_ids: input.device_ids, owner_name: configured.owner_name, work_content: configured.work_content,
      };
    } catch (failure) {
      return { ...row, status: 'error', reason: failure.message };
    }
  });

  if (planDateChanges(d.tasks, draft.tasks).length) {
    for (const row of rows) if (row.status === 'ready') {
      row.status = 'error';
      row.reason = '原计划父子日期需先核对，批量设置只能沿用原排期。';
    }
  }
  const report = {
    rows,
    readyCount: rows.filter(row => row.status === 'ready').length,
    skippedCount: rows.filter(row => row.status === 'skipped').length,
    errorCount: rows.filter(row => row.status === 'error').length,
  };
  return { draft, report };
}

export const previewDeploymentBatch = (d, entries) => prepareBatch(d, entries).report;

export function applyDeploymentBatch(d, entries) {
  const { draft, report } = prepareBatch(d, entries);
  const invalid = report.rows.find(row => row.status === 'error');
  if (invalid) throw Error(`${invalid.name}：${invalid.reason}`);
  if (!report.readyCount) return report;

  const originalItems = new Set(d.tests.map(row => row.record_id));
  const newItems = draft.tests.filter(row => !originalItems.has(row.record_id));
  acceptPlanTasks(d, draft.tasks);
  d.tests.push(...newItems);
  d.project.current_plan_version++;
  return report;
}
