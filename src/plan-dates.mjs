import { activeTask, PRESENT, validDate } from '../data-model/engineering/rules.mjs';

// Summary nodes follow their children: earliest child start to latest child finish.
// Build a candidate schedule only. Callers still validate dependencies, milestone
// deadlines and execution facts before committing these rows to project state.
export function expandPlanDates(tasks) {
  if (!Array.isArray(tasks)) throw Error('计划任务须为列表');
  const rows = structuredClone(tasks), byId = new Map(), remaining = new Map();
  for (const task of rows) {
    if (!task?.task_id || byId.has(task.task_id)) throw Error('任务ID缺失或重复');
    byId.set(task.task_id, task);
    remaining.set(task.task_id, 0);
  }

  // Validate original dates before any expansion: a child may extend a valid
  // range, but must never hide an invalid or reversed range on an ancestor.
  for (const task of rows) {
    if (task.parent_id && !byId.has(task.parent_id)) throw Error('父节点不存在');
    if (task.parent_id) remaining.set(task.parent_id, remaining.get(task.parent_id) + 1);
    if (!activeTask(task)) continue;
    if (!validDate(task.planned_finish)) throw Error('正式任务须有有效计划完成日期');
    if (PRESENT(task.planned_start) &&
      (!validDate(task.planned_start) || task.planned_start > task.planned_finish))
      throw Error('计划起止日期无效或倒置');
    if (task.parent_id && !activeTask(byId.get(task.parent_id)))
      throw Error('有效任务的父节点须启用');
  }

  // Process real children before their parents, regardless of WBS or array order.
  // Inactive rows participate in cycle detection, but never widen a date range.
  const queue = rows.filter(task => remaining.get(task.task_id) === 0);
  const fitted = new Set();
  let processed = 0;
  for (let index = 0; index < queue.length; index++) {
    const task = queue[index];
    processed++;
    if (!task.parent_id) continue;
    const parent = byId.get(task.parent_id);
    if (activeTask(task) && activeTask(parent)) {
      const begin = task.planned_start || task.planned_finish;
      // A node with active children spans exactly from its earliest child start to its latest child
      // finish: the first child sets the range, the others widen it.
      if (!fitted.has(parent.task_id)) {
        fitted.add(parent.task_id);
        parent.planned_start = begin;
        parent.planned_finish = task.planned_finish;
      }
      if (begin < parent.planned_start) parent.planned_start = begin;
      if (task.planned_finish > parent.planned_finish) parent.planned_finish = task.planned_finish;
    }
    const pending = remaining.get(parent.task_id) - 1;
    remaining.set(parent.task_id, pending);
    if (pending === 0) queue.push(parent);
  }
  if (processed !== rows.length) throw Error('任务父子循环');

  const changes = rows.flatMap((task, index) => {
    const before = tasks[index];
    if (task.planned_start === before.planned_start && task.planned_finish === before.planned_finish) return [];
    return [{
      task_id: task.task_id, name: task.name,
      before: { planned_start: before.planned_start, planned_finish: before.planned_finish },
      after: { planned_start: task.planned_start, planned_finish: task.planned_finish },
    }];
  });
  return { tasks: rows, changes };
}
