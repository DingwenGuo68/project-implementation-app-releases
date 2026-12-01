// Compares a project read from the cloud workbook with the project open in the app,
// so the user sees what an import would change before anything is replaced.
import { workbookTables, LOCAL_ONLY_KEYS } from './cloud-workbook.mjs';

const empty = v => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
// Same comparison rule as the round-trip tests: values a cell cannot hold apart are treated as equal.
export function normalizeRecord(value) {
  if (Array.isArray(value)) return value.map(normalizeRecord);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).filter(([, v]) => !empty(v)).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, normalizeRecord(v)]));
  return value;
}
// A cell can hand back 12 as "12" or true as "TRUE"; such differences are not edits.
// The cloud editor also returns booleans as "1" / "0".
const looseScalar = v => (v === true || v === 'TRUE' || v === 'true' ? '1' : v === false || v === 'FALSE' || v === 'false' ? '0' : typeof v === 'number' ? String(v) : v);
const loose = v => Array.isArray(v) ? v.map(loose) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, loose(x)])) : looseScalar(v);
// One value as a cell holds it: empty values (null, '', [], {}) count as missing.
export const looseValue = v => loose(normalizeRecord(empty(v) ? undefined : v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(normalizeRecord(v)).length ? undefined : v));
export const sameRecord = (a, b) => JSON.stringify(loose(normalizeRecord(a))) === JSON.stringify(loose(normalizeRecord(b)));
const same = sameRecord;
const IGNORED_PROJECT_FIELDS = ['updated_at'];
// The operation log only grows: entries made here after the export are kept, not treated as deletions.
const APPEND_ONLY = new Set(['journal']);

export function changedFields(a, b) {
  return [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])]
    .filter(k => !IGNORED_PROJECT_FIELDS.includes(k) && !same(a?.[k], b?.[k]));
}

// Returns { sameProject, rows: [{ key, sheet, added, changed, removed, examples }], total }.
export function compareProjects(current, incoming) {
  const rows = [];
  for (const t of workbookTables()) {
    const labels = new Map(t.fields.map(f => [f.key, f.label]));
    const named = keys => keys.map(k => labels.get(k) || k).join('、');
    if (t.key === 'project') {
      const fields = changedFields(current.project, incoming.project);
      if (fields.length) rows.push({ key: 'project', sheet: t.sheet, added: 0, changed: 1, removed: 0, examples: [`项目信息：${named(fields.slice(0, 4))}`] });
      continue;
    }
    const before = new Map((current[t.key] || []).map((r, i) => [r?.[t.id_key] ?? `#${i}`, r]));
    const after = new Map((incoming[t.key] || []).map((r, i) => [r?.[t.id_key] ?? `#${i}`, r]));
    const added = [...after.keys()].filter(id => !before.has(id));
    const removed = APPEND_ONLY.has(t.key) ? [] : [...before.keys()].filter(id => !after.has(id));
    const changed = [...after.keys()].filter(id => before.has(id) && !same(before.get(id), after.get(id)));
    if (!added.length && !removed.length && !changed.length) continue;
    const label = r => r?.name || r?.title || r?.content || r?.vehicle_no || r?.text || '';
    const examples = [
      ...changed.slice(0, 3).map(id => `修改 ${label(after.get(id)) || id}：${named(changedFields(before.get(id), after.get(id)).slice(0, 3))}`),
      ...added.slice(0, 2).map(id => `新增 ${label(after.get(id)) || id}`),
      ...removed.slice(0, 2).map(id => `删除 ${label(before.get(id)) || id}`),
    ];
    rows.push({ key: t.key, sheet: t.sheet, added: added.length, changed: changed.length, removed: removed.length, examples });
  }
  const sameProject = !current.project?.project_id || !incoming.project?.project_id || current.project.project_id === incoming.project.project_id;
  return { sameProject, rows, total: rows.reduce((n, r) => n + r.added + r.changed + r.removed, 0) };
}

// Record ids that differ between two projects, per table ('project' for the project row).
export function differingIds(current, incoming) {
  const out = new Map();
  for (const t of workbookTables()) {
    if (t.key === 'project') {
      if (changedFields(current.project, incoming.project).length) out.set('project', new Set(['project']));
      continue;
    }
    const before = new Map((current[t.key] || []).map((r, i) => [String(r?.[t.id_key] ?? `#${i}`), r]));
    const after = new Map((incoming[t.key] || []).map((r, i) => [String(r?.[t.id_key] ?? `#${i}`), r]));
    const ids = new Set([...after.keys()].filter(id => !before.has(id) || !same(before.get(id), after.get(id))));
    if (!APPEND_ONLY.has(t.key)) for (const id of before.keys()) if (!after.has(id)) ids.add(id);
    if (ids.size) out.set(t.key, ids);
  }
  return out;
}

// Replaces the open project's content with the imported one, in place (for store.commit).
export function applyImportedProject(target, incoming) {
  const localLog = Array.isArray(target.journal) ? target.journal : [];
  const tableKeys = new Set(workbookTables().map(t => t.key));
  const keep = {
    projectId: target.project?.project_id,
    modules: target.modules,
  };
  // Record lists follow the cloud file. Other settings (data version, workspace kind, options)
  // are only replaced when the file carries them: an empty template must not wipe them.
  for (const key of Object.keys(target)) if (tableKeys.has(key) && !(key in incoming)) delete target[key];
  Object.assign(target, structuredClone(incoming));
  if (target.project && !target.project.project_id && keep.projectId) target.project.project_id = keep.projectId;
  // A template without module rows keeps the modules this project already has.
  if ((!Array.isArray(target.modules) || !target.modules.length) && Array.isArray(keep.modules) && keep.modules.length) target.modules = keep.modules;
  const known = new Set((target.journal || []).map(entry => entry.id));
  target.journal = [...localLog.filter(entry => !known.has(entry.id)), ...(target.journal || [])];
  return target;
}
