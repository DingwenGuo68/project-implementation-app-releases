import { activeTask, isDirectRoot, validDate } from '../data-model/engineering/rules.mjs';
import { configureDeployment } from './deployment.mjs';
import { isConstructionScope, isHardwareScope } from './hardware.mjs';
import { planCalendar, planDateChanges } from './plan-schedule.mjs';
import { uid } from './data.mjs';

// 常用任务链模板：步骤名称、工期（工作日）、工作记录类型。人员可增删改。
export const CHAIN_TEMPLATES = [
  { id: 'robot', name: '移动机器人', steps: [
    { name: '开箱检查', days: 1, work_content: '检查与质量记录' },
    { name: '安装检查', days: 1, work_content: '检查与质量记录' },
    { name: '入网与通信检查', days: 1, work_content: '网络信息' },
    { name: '软件升级', days: 1, work_content: '无' },
    { name: '单体测试', days: 2, work_content: '检查与质量记录' },
  ] },
  { id: 'fixed', name: '固定设备（工作站、充电桩、外设）', steps: [
    { name: '开箱检查', days: 1, work_content: '检查与质量记录' },
    { name: '安装与接线', days: 2, work_content: '检查与质量记录' },
    { name: '入网与通信检查', days: 1, work_content: '网络信息' },
    { name: '单体测试', days: 1, work_content: '检查与质量记录' },
  ] },
];

const addDays = (date, n) => {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
function workdayTools(data) {
  const { exceptions } = planCalendar(data);
  const isWorkday = date => exceptions[date] ?? [1, 2, 3, 4, 5].includes(new Date(date + 'T00:00:00Z').getUTCDay());
  const next = date => { let d = date; while (!isWorkday(d)) d = addDays(d, 1); return d; };
  const finish = (start, days) => { let d = start, left = days - 1; while (left > 0) { d = addDays(d, 1); if (isWorkday(d)) left--; } return d; };
  return { next, finish };
}

export const chainDeviceGroups = data => data.scopes
  .filter(scope => scope.active !== false && isHardwareScope(scope) && !isConstructionScope(scope))
  .map(scope => ({ scope, devices: data.devices.filter(device => device.scope_id === scope.scope_id) }))
  .filter(group => group.devices.length);

export const chainParents = data => data.tasks.filter(task => activeTask(task) && !isDirectRoot(task) &&
  task.node_type !== '实施动作' && task.measure !== '数量' && task.category !== '设备部署' && task.category !== '硬件实施');

export const defaultChainTemplate = scope =>
  CHAIN_TEMPLATES[scope?.device_kind === 'AGV' || /机器人|AGV|STU|Q1P/i.test(scope?.name || '') ? 0 : 1];

export const chainStepName = (scope, step) => `${scope.device_model || scope.name} ${step.trim()}`;

// 按工作日顺排各步骤，返回每步计划起止。
export function scheduleChain(data, start, steps) {
  if (!validDate(start)) throw Error('请选择有效的开始日期');
  const { next, finish } = workdayTools(data);
  let cursor = next(start);
  return steps.map(step => {
    const days = Number(step.days);
    if (!Number.isInteger(days) || days < 1 || days > 60) throw Error(`“${step.name || '未命名步骤'}”工期请填写 1–60 个工作日`);
    const planned_start = cursor, planned_finish = finish(cursor, days);
    cursor = next(addDays(planned_finish, 1));
    return { ...step, planned_start, planned_finish };
  });
}

// 一次生成整条任务链：每步一个逐台登记动作（同一组设备），步骤之间记录先后顺序（提示，不阻止调整）。
// 全部步骤校验通过后才写入；返回新建任务和被顺延的上级节点。
export function createTaskChain(data, input) {
  const group = chainDeviceGroups(data).find(row => row.scope.scope_id === input.scope_id);
  if (!group) throw Error('请选择有设备的硬件分组');
  const parent = chainParents(data).find(task => task.task_id === input.parent_id);
  if (!parent) throw Error('请选择有效的归属工作节点（大节点或小节点）');
  const steps = (input.steps || []).map(step => ({ ...step, name: String(step.name || '').trim() })).filter(step => step.name);
  if (!steps.length) throw Error('请至少保留一个步骤');
  const names = steps.map(step => chainStepName(group.scope, step.name));
  if (new Set(names).size !== names.length) throw Error('步骤名称重复，请修改');
  const owner = data.members.find(member => member.member_id === input.owner_id && member.active !== '否');
  if (!owner) throw Error('请选择在用项目成员作为负责人');
  const deviceIds = input.device_ids?.length ? input.device_ids : group.devices.map(device => device.device_id);
  const scheduled = scheduleChain(data, input.start, steps);
  const staged = { ...data, tasks: structuredClone(data.tasks), tests: structuredClone(data.tests),
    links: structuredClone(data.links || []), project: { ...data.project } };
  const created = scheduled.map((step, index) => {
    try {
      return configureDeployment(staged, {
        name: names[index], parent_id: parent.task_id, mode: 'devices', scope_id: group.scope.scope_id,
        device_ids: deviceIds, unit: group.scope.unit || '台', owner_id: owner.member_id,
        planned_start: step.planned_start, planned_finish: step.planned_finish,
        work_content: step.work_content || '无', hardware_category: group.scope.hardware_category || '',
      });
    } catch (error) {
      throw Error(`“${names[index]}”：${error.message}`);
    }
  });
  for (let i = 1; i < created.length; i++) staged.links.push({
    link_id: uid('LINK'), source_type: 'tasks', source_id: created[i - 1].task_id, target_type: 'tasks', target_id: created[i].task_id,
    relation: '前置', status: '有效', constraint: '提示', dependency_type: 'FS', lag_workdays: 0,
    description: '任务链顺序（提示，不限制现场按实际调整）', effective_date: scheduled[i].planned_start,
  });
  const createdIds = new Set(created.map(task => task.task_id));
  const extended = planDateChanges(data.tasks, staged.tasks).filter(change => !createdIds.has(change.task_id));
  data.tasks = staged.tasks; data.tests = staged.tests; data.links = staged.links; data.project = staged.project;
  return { created: created.map(task => data.tasks.find(row => row.task_id === task.task_id)), extended, devices: deviceIds.length };
}

// 预览：在副本上生成，不修改原数据。
export function previewTaskChain(data, input) {
  try {
    const copy = { ...data, project: { ...data.project } };
    const result = createTaskChain(copy, input);
    return { ok: true, ...result };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}
