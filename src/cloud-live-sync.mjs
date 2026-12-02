// Live sync with the cloud workbook through a connector ({ read, write }).
// read()  → { sheets, hash }                       whole workbook as cloud-workbook.mjs reads it
// write(changes, baseHash) → { report, sheets, hash } refuses (error.conflict) when the cloud hash ≠ baseHash
import { workbookToProject, workbookTables } from './cloud-workbook.mjs';

// Who last changed a record: every record this App writes is stamped with the submitter
// (updated_by = member ID, or the cloud-doc account when no member is bound) and the time.
// Returns [{ table, id, updated_by, updated_at }] so the caller can put the same stamps on the open project.
export function stampPending(data, by, at = new Date().toISOString()) {
  if (!by) return [];
  const stamps = [];
  const pending = pendingChanges(data);
  for (const row of pending.rows) {
    if (row.log || row.settings || row.key === 'project') continue;
    const t = workbookTables().find(x => x.key === row.key);
    if (!t?.fields.some(f => f.key === 'updated_by')) continue;
    const ids = new Set([...row.added, ...row.changed].map(String));
    (data[t.key] || []).forEach((r, i) => {
      const id = String(r?.[t.id_key] ?? `#${i}`);
      if (!ids.has(id)) return;
      r.updated_by = by; r.updated_at = at;
      stamps.push({ table: t.key, id, updated_by: by, updated_at: at });
    });
  }
  return stamps;
}
export function applyStamps(data, stamps = []) {
  for (const s of stamps) {
    const t = workbookTables().find(x => x.key === s.table);
    const r = (data[s.table] || []).find((x, i) => String(x?.[t.id_key] ?? `#${i}`) === s.id);
    if (r) { r.updated_by = s.updated_by; r.updated_at = s.updated_at; }
  }
  return data;
}
import { compareProjects } from './cloud-sync.mjs';
import { changeSet, markSynced, pendingChanges, CLOUD_KEY } from './cloud-connection.mjs';
import { mergeWithCloud } from './cloud-merge.mjs';
import { validateTree, validateExecutions } from '../data-model/engineering/rules.mjs';

const planProblem = project => {
  try { validateTree(project.tasks || []); validateExecutions(project.tasks || [], project.quantities || [], project.tests || []); return ''; }
  catch (error) { return error.message || String(error); }
};
// Plan checks after a merge. Two people's edits can each be fine and clash together, and values
// typed straight into the cloud Excel are not checked by anyone. Such a problem is reported, not
// allowed to stop the sync: refusing would leave everyone unable to submit until someone repairs
// the file by hand. Only a parent loop stops it (the plan cannot be shown or scheduled with one).
// Returns '' or the problem; problems the project already had are not reported again.
export const STRUCTURAL = /父子循环/;
export function checkMerged(before, merged) {
  const problem = planProblem(merged);
  if (!problem || planProblem(before) === problem) return '';
  if (STRUCTURAL.test(problem)) throw Object.assign(Error(`合并后计划出现父子循环，本次没有写入：${problem}`), { mergeInvalid: true });
  return problem;
}

// Tables whose rows get a generated ID when one was typed into the cloud Excel without it.
// (The project row is one record; the baseline and field definitions are keyed by meaning.)
const NO_GENERATED_ID = new Set(['project', 'baseline', 'custom_definitions']);
export function missingIdSpecs(sheets) {
  const specs = [];
  for (const t of workbookTables()) {
    if (NO_GENERATED_ID.has(t.key) || !t.id_key) continue;
    const sheet = sheets[t.sheet];
    const col = sheet?.keys.indexOf(t.id_key) ?? -1;
    if (col < 0) continue;
    const ids = sheet.rows.map(r => r[col]);
    const missing = ids.some(v => v === null || v === undefined || v === '');
    const repeated = new Set(ids.filter(v => v !== null && v !== undefined && v !== '').map(String)).size < ids.filter(v => v !== null && v !== undefined && v !== '').length;
    if (missing || repeated) specs.push({ sheet: t.sheet, idKey: t.id_key, prefix: t.key });
  }
  return specs;
}
// Reads the whole cloud file; rows without an ID, or with an ID copied from another row, get
// their own in the cloud file first (when the editor can write and the bridge knows how), so every
// record is known by its own ID from here on.
export async function readCloud(connector, who = '') {
  const read = await connector.read();
  const specs = missingIdSpecs(read.sheets);
  if (!specs.length || !connector.fillIds) return { ...read, filled: 0 };
  try {
    const out = await connector.fillIds(specs, who);
    return { ...read, ...out, edits: read.edits };
  } catch { return { ...read, filled: 0 }; } // read-only editor or older bridge: use what was read
}

// Reads the cloud file and compares it with the open project (nothing is changed yet).
// `raw` is the cloud content as stored (before the App's load-time corrections), for merging.
export async function pullPreview(data, connector, prepare = project => project, { who = '' } = {}) {
  const { sheets, hash, revision = null, edits = null, filled = 0 } = await readCloud(connector, who);
  const raw = workbookToProject(sheets);
  const incoming = prepare(workbookToProject(sheets));
  return { incoming, raw, hash, revision, edits, filled, diff: compareProjects(data, incoming) };
}

// Raised when the same record was changed here and in the cloud: the operator chooses per record.
export class MergeConflictError extends Error {
  constructor(conflicts) {
    super(`有 ${conflicts.length} 条记录你和别人都修改了，请逐条选择保留哪一版`);
    this.conflict = true;
    this.conflicts = conflicts;
  }
}

// Writes the pending changes of `data` (a snapshot), then reads the file back and checks it matches.
// `full` overwrites every sheet (first upload). When someone else submitted in the meantime, their
// changes are merged in record by record first (see cloud-merge.mjs) and only this project's own
// changes are written; records changed on both sides need `choices` (MergeConflictError lists them).
// Returns { report, hash, mismatch, base, merged } — `merged` (when set) is the project including
// the other people's changes, to be stored together with the new `base`.
export async function submitChanges(data, connector, { full = false, choices = {}, who = '', by = '' } = {}) {
  const base = data[CLOUD_KEY]?.base;
  if (!full && !base) throw Error('还没有和这个云文档同步过：请先「以云文档为准」读取，或「用当前项目写入云文档」');
  const stamps = full ? [] : stampPending(data, by);
  let pending = pendingChanges(data);
  if (!full && !pending.rows.length) return { report: [], hash: base.version, mismatch: null, base };
  let current = data, merged = null, fromCloud = 0, restored = [], repaired = [], problem = '';
  let written;
  try { written = await connector.write(changeSet(data, pending, { full }), full ? null : base.version, who); }
  catch (error) {
    if (full || !error.conflict) throw error;
    const cloud = await readCloud(connector, who);
    const result = mergeWithCloud(data, workbookToProject(cloud.sheets), { cloudVersion: cloud.hash, choices, revision: cloud.revision ?? null });
    if (result.conflicts.length) throw new MergeConflictError(result.conflicts);
    const mergeProblem = checkMerged(data, result.merged);
    if (mergeProblem) result.problem = mergeProblem;
    current = merged = result.merged;
    fromCloud = result.fromCloud;
    pending = pendingChanges(current);
    problem = result.problem || '';
    if (!pending.rows.length) return { report: [], hash: cloud.hash, mismatch: null, base: current[CLOUD_KEY].base, merged, fromCloud, restored: result.restored, repaired: result.repaired, problem, stamps };
    written = await connector.write(changeSet(current, pending), cloud.hash, who);
    restored = result.restored;
    repaired = result.repaired;
  }
  const { report, sheets, hash, revision = null } = written;
  const check = compareProjects(current, workbookToProject(sheets));
  const mismatch = check.total ? check.rows : null;
  const synced = mismatch ? null : markSynced(structuredClone(current), { version: hash, source: 'bridge', cloudProject: workbookToProject(sheets), revision })[CLOUD_KEY].base;
  return { report, hash, mismatch, base: synced, merged, fromCloud, restored, repaired, problem, stamps };
}

// "Update from cloud document" for a project already synced: merge instead of replacing, so
// changes not submitted yet are kept. Returns mergeWithCloud's result.
// result.problem: a plan check the merged project does not pass (see checkMerged).
export function mergePulled(data, review, choices = {}) {
  const result = mergeWithCloud(data, review.raw, { cloudVersion: review.hash, choices, revision: review.revision ?? null });
  if (!result.conflicts.length) result.problem = checkMerged(data, result.merged);
  return result;
}
