// Values the App derives from other records, recomputed instead of trusted.
//
// A task counted by test cases (quantity_source 逐项用例) has as its target exactly the number of
// its active cases. Two people's edits merged record by record can break that: one deactivates
// cases (case rows) while the other's copy of the task row still has the old target. The cases are
// the facts, so the target follows them. Returns [{ table, id, field, from, to, label }].
export function repairDerived(project) {
  const repairs = [];
  const tests = project?.tests || [];
  for (const task of project?.tasks || []) {
    if (task.quantity_source !== '逐项用例') continue;
    const active = new Set(tests.filter(c => c.task_id === task.task_id && c.active === '是').map(c => c.record_id)).size;
    if (!active || task.planned_quantity === active) continue;
    repairs.push({ table: 'tasks', id: task.task_id, field: 'planned_quantity', from: task.planned_quantity, to: active, label: [task.wbs, task.name].filter(Boolean).join(' ') });
    task.planned_quantity = active;
  }
  return repairs;
}

export const repairText = repairs => repairs.map(r => `「${r.label}」目标数量 ${r.from ?? '空'} → ${r.to}（按有效用例数）`).join('；');
