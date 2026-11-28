import { activeTask } from '../data-model/engineering/rules.mjs';

export const DAILY_TASK_TYPE_FIELDS = ['taskTypeKey', 'taskTypeLabel', 'taskTypePath', 'taskTypeSource'];

const text = value => typeof value === 'string' ? value.trim() : '';
// These values select an implementation workflow, not the business type of work.
const genericCategories = new Set(['设备部署', '硬件实施', '部署检查']);
const classification = (key, label, path, source) => ({
  taskTypeKey: key, taskTypeLabel: label, taskTypePath: path, taskTypeSource: source,
});
const explicitCategory = (label, source) => classification(`category:${label}`, label, label, source);

function parentClassification(data, task) {
  const tasks = new Map((data.tasks || []).map(row => [row.task_id, row]));
  const parent = tasks.get(task.parent_id);
  if (!parent || !text(parent.name)) return null;
  const path = [], seen = new Set([task.task_id]);
  let current = parent;
  while (current) {
    // A broken or inactive hierarchy cannot provide a reliable live type.
    if (seen.has(current.task_id) || !activeTask(current) || current.node_type === '实施动作') return null;
    seen.add(current.task_id);
    if (text(current.name)) path.unshift(text(current.name));
    if (!current.parent_id) break;
    current = tasks.get(current.parent_id);
    if (!current) return null;
  }
  return classification(`plan:${parent.task_id}`, text(parent.name), path.join(' / '), 'plan.parent');
}

// Read only explicit business metadata and actual hierarchy. Units, WBS numbers
// and free-text task names are deliberately not classification rules.
export function dailyTaskType(data, task) {
  if (task) {
    const hardware = text(task.hardware_category);
    if (hardware) return explicitCategory(hardware, 'task.hardware_category');
    const category = text(task.category);
    if (category && !genericCategories.has(category)) return explicitCategory(category, 'task.category');
    const scope = task.scope_id ? (data.scopes || []).find(row => row.scope_id === task.scope_id) : null;
    const scopeHardware = text(scope?.hardware_category);
    if (scopeHardware) return explicitCategory(scopeHardware, 'scope.hardware_category');
    const parent = parentClassification(data, task);
    if (parent) return parent;
    if (task.quantity_source === '逐项用例')
      return classification('kind:case-test', '联调测试', '联调测试', 'task.quantity_source');
    if (['设备部署', '硬件实施'].includes(category))
      return classification('kind:deployment', '硬件实施', '硬件实施', 'task.category');
  }
  return classification('unknown', '未分类任务', '', 'unknown');
}
