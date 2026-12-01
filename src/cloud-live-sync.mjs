// Live sync with the cloud workbook through a connector ({ read, write }).
// read()  → { sheets, hash }                       whole workbook as cloud-workbook.mjs reads it
// write(changes, baseHash) → { report, sheets, hash } refuses (error.conflict) when the cloud hash ≠ baseHash
import { workbookToProject } from './cloud-workbook.mjs';
import { compareProjects } from './cloud-sync.mjs';
import { changeSet, markSynced, pendingChanges, CLOUD_KEY } from './cloud-connection.mjs';
import { mergeWithCloud } from './cloud-merge.mjs';

// Reads the cloud file and compares it with the open project (nothing is changed yet).
// `raw` is the cloud content as stored (before the App's load-time corrections), for merging.
export async function pullPreview(data, connector, prepare = project => project) {
  const { sheets, hash } = await connector.read();
  const raw = workbookToProject(sheets);
  const incoming = prepare(workbookToProject(sheets));
  return { incoming, raw, hash, diff: compareProjects(data, incoming) };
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
export async function submitChanges(data, connector, { full = false, choices = {} } = {}) {
  const base = data[CLOUD_KEY]?.base;
  if (!full && !base) throw Error('还没有和这个云文档同步过：请先「以云文档为准」读取，或「用当前项目写入云文档」');
  let pending = pendingChanges(data);
  if (!full && !pending.rows.length) return { report: [], hash: base.version, mismatch: null, base };
  let current = data, merged = null, fromCloud = 0;
  let written;
  try { written = await connector.write(changeSet(data, pending, { full }), full ? null : base.version); }
  catch (error) {
    if (full || !error.conflict) throw error;
    const cloud = await connector.read();
    const result = mergeWithCloud(data, workbookToProject(cloud.sheets), { cloudVersion: cloud.hash, choices });
    if (result.conflicts.length) throw new MergeConflictError(result.conflicts);
    current = merged = result.merged;
    fromCloud = result.fromCloud;
    pending = pendingChanges(current);
    if (!pending.rows.length) return { report: [], hash: cloud.hash, mismatch: null, base: current[CLOUD_KEY].base, merged, fromCloud };
    written = await connector.write(changeSet(current, pending), cloud.hash);
  }
  const { report, sheets, hash } = written;
  const check = compareProjects(current, workbookToProject(sheets));
  const mismatch = check.total ? check.rows : null;
  const synced = mismatch ? null : markSynced(structuredClone(current), { version: hash, source: 'bridge', cloudProject: workbookToProject(sheets) })[CLOUD_KEY].base;
  return { report, hash, mismatch, base: synced, merged, fromCloud };
}

// "Update from cloud document" for a project already synced: merge instead of replacing, so
// changes not submitted yet are kept. Returns mergeWithCloud's result.
export function mergePulled(data, review, choices = {}) {
  return mergeWithCloud(data, review.raw, { cloudVersion: review.hash, choices });
}
