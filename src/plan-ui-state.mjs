// Keep a focused display-name editor mounted until it blurs, even when its new
// text stops matching the search that originally found the row.
export function filterGanttExportTasks(tasks, {
  view = 'all', selected = new Set(), query = '', nameOverrides = {}, editingNameId = null,
} = {}) {
  const text = query.trim().toLocaleLowerCase();
  return tasks.filter(task => (view !== 'selected' || selected.has(task.task_id)) &&
    (task.task_id === editingNameId || !text ||
      [task.name, task.wbs, task.owner_name, nameOverrides[task.task_id]]
        .some(value => String(value || '').toLocaleLowerCase().includes(text))));
}

// Dates inherited for a new node remain defaults until the person edits that
// particular field. Reparenting an existing task always preserves its schedule.
export function selectDraftPlanParent(draft, parent, editedDates = {}) {
  const next = { ...draft, parent_id: parent?.task_id || '' };
  if (!draft.task_id && parent) {
    for (const field of ['planned_start', 'planned_finish'])
      if (!editedDates[field]) next[field] = parent[field] || '';
  }
  return next;
}
