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

// References typed into the cloud Excel that point at nothing: a device in a scope or delivery
// that does not exist, a record on a deleted task… Such a record is kept as it is (it shows under
// 全部 / 待归类), and the list tells the operator what to correct.
// Returns [{ sheet, label, field, value }].
const REFERENCES = [
  ['scope_id', 'scopes'], ['delivery_id', 'deliveries'], ['task_id', 'tasks'],
  ['issue_id', 'issues'], ['device_id', 'devices'], ['parent_id', 'tasks', 'tasks'],
];
// Tables that only mention other records (log, baselines, reports) are not checked.
const NOT_CHECKED = new Set(['journal', 'baseline', 'baselines', 'reports', 'report_history']);
export function brokenReferences(project, tables) {
  const out = [];
  const idsOf = new Map();
  const ids = key => {
    if (!idsOf.has(key)) {
      const t = tables.find(x => x.key === key);
      idsOf.set(key, new Set((project?.[key] || []).map(r => String(r?.[t?.id_key] ?? ''))));
    }
    return idsOf.get(key);
  };
  for (const t of tables) {
    if (NOT_CHECKED.has(t.key) || t.key === 'project' || !Array.isArray(project?.[t.key])) continue;
    for (const [field, target, only] of REFERENCES) {
      if (only && only !== t.key) continue;
      if (!only && t.id_key === field) continue; // a table's own ID
      const def = t.fields.find(f => f.key === field);
      if (!def) continue;
      for (const r of project[t.key]) {
        const value = r?.[field];
        if (value === undefined || value === null || value === '' || ids(target).has(String(value))) continue;
        out.push({ sheet: t.sheet, label: r.vehicle_no || r.name || r.title || r.content || r[t.id_key] || '', field: def.label || field, value });
      }
    }
  }
  return out;
}
export const referenceText = list => (list.length
  ? `${list.slice(0, 3).map(r => `${r.sheet}「${r.label}」的${r.field}「${r.value}」不存在`).join('；')}${list.length > 3 ? ` 等 ${list.length} 处` : ''}`
  : '');
