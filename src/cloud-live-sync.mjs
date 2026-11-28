// Live sync with the cloud workbook through a connector ({ read, write }).
// read()  → { sheets, hash }                       whole workbook as cloud-workbook.mjs reads it
// write(changes, baseHash) → { report, sheets, hash } refuses (error.conflict) when the cloud hash ≠ baseHash
import { workbookToProject } from './cloud-workbook.mjs';
import { compareProjects, differingIds } from './cloud-sync.mjs';
import { changeSet, markSynced, pendingChanges, recordFingerprints, CLOUD_KEY } from './cloud-connection.mjs';

// Reads the cloud file and compares it with the open project (nothing is changed yet).
export async function pullPreview(data, connector, prepare = project => project) {
  const { sheets, hash } = await connector.read();
  const incoming = prepare(workbookToProject(sheets));
  return { incoming, hash, diff: compareProjects(data, incoming) };
}

// Writes the pending changes of `data` (a snapshot), then reads the file back and checks it matches.
// `full` overwrites every sheet (first upload). Returns { report, hash, mismatch, base } where `base`
// is the new sync point to store in data.cloud.base (only when the check passed).
export async function submitChanges(data, connector, { full = false } = {}) {
  const base = data[CLOUD_KEY]?.base;
  if (!full && !base) throw Error('还没有和这个云文档同步过：请先「以云文档为准」读取，或「用当前项目写入云文档」');
  const pending = pendingChanges(data);
  if (!full && !pending.rows.length) return { report: [], hash: base.version, mismatch: null, base };
  const changes = changeSet(data, pending, { full });
  let written;
  try { written = await connector.write(changes, full ? null : base.version); }
  catch (error) {
    if (full || !error.conflict) throw error;
    // The file changed since the last sync. When every difference is one of our own pending
    // changes (an earlier submit that stopped half way), finish writing them; otherwise someone
    // else edited the file and the operator has to review it first.
    const cloud = await connector.read();
    // Compared as stored, before the App's load-time corrections, like the last-sync fingerprints.
    if (!onlyOwnChanges(data, workbookToProject(cloud.sheets), pending)) throw error;
    written = await connector.write(changes, cloud.hash);
  }
  const { report, sheets, hash } = written;
  const check = compareProjects(data, workbookToProject(sheets));
  const mismatch = check.total ? check.rows : null;
  const synced = mismatch ? null : markSynced(structuredClone(data), { version: hash, source: 'bridge' })[CLOUD_KEY].base;
  return { report, hash, mismatch, base: synced };
}

// True when every record that differs between the open project and the cloud file is one this
// project changed since the last sync, and the cloud copy of it is still the last-synced one, or
// empty / missing (cleared by a submit that stopped half way; it is written again now). A record
// someone else changed or added in the cloud never passes.
export function onlyOwnChanges(data, cloudProject, pending = pendingChanges(data)) {
  const own = new Map(pending.rows.map(r => [r.key, new Set([...r.added, ...r.changed, ...r.removed].map(String))]));
  const base = data[CLOUD_KEY]?.base?.hashes || {};
  const cloud = { ...cloudProject };
  if (!Object.values(cloud.project || {}).some(v => v !== null && v !== undefined && v !== '')) delete cloud.project;
  const cloudPrints = recordFingerprints(cloud);
  for (const [key, ids] of differingIds(data, cloud)) {
    const mine = own.get(key);
    for (const id of ids) {
      if (!mine?.has(id)) return false;
      const print = cloudPrints[key]?.[id];
      if (print !== undefined && print !== base[key]?.[id]) return false;
    }
  }
  return true;
}
