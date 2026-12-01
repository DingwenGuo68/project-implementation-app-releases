// Record-by-record merge of the open project with the cloud workbook.
//
// Each record's fingerprint at the last sync is kept (data.cloud.base.hashes). For every record:
//   - changed only in the cloud (someone else submitted)  → take the cloud version
//   - changed only here (not submitted yet)               → keep the local version
//   - changed on both sides to the same content           → nothing to do
//   - changed on both sides differently                   → a conflict the operator decides
// Two people editing different records (one the Gantt, one the issues) therefore never lose
// each other's work. A record missing from the cloud while it was changed here is kept: it was
// either deleted elsewhere or left half written by an interrupted submit, and is written again.
import { workbookTables, LOCAL_ONLY_KEYS } from './cloud-workbook.mjs';
import { CLOUD_KEY, cloudFingerprints, recordFingerprints } from './cloud-connection.mjs';
import { changedFields, sameRecord } from './cloud-sync.mjs';

const SETTINGS = '__settings';
const LOG_TABLE = 'journal';

const recordsOf = (data, t) => (t.key === 'project' ? (data.project ? [data.project] : []) : (data[t.key] || []));
const idOf = (t, r, i) => (t.key === 'project' ? 'project' : String(r?.[t.id_key] ?? `#${i}`));
const isEmptyRecord = r => !r || !Object.values(r).some(v => v !== null && v !== undefined && v !== '');
const labelOf = r => r?.name || r?.title || r?.content || r?.vehicle_no || r?.device_no || r?.text || '';

function settingsOf(data) {
  const tableKeys = new Set(workbookTables().map(t => t.key));
  return Object.fromEntries(Object.entries(data).filter(([k, v]) => !tableKeys.has(k) && !LOCAL_ONLY_KEYS.has(k) && !Array.isArray(v)));
}

// choices: { 'tasks:T1': 'local' | 'cloud' } for records changed on both sides.
// Returns { merged, conflicts, fromCloud, keptLocal } — `merged` is a new project object whose
// base is the cloud file, so its pending changes are exactly what still has to be written.
export function mergeWithCloud(data, cloudProject, { cloudVersion = '', choices = {} } = {}) {
  const base = data[CLOUD_KEY]?.base?.hashes || {};
  // The cloud copy's fingerprints at the last sync. A record read back from Excel does not always
  // fingerprint exactly like the App's copy (numbers as text…), so cloud changes are measured
  // against the cloud's own last copy. Syncs made before this was stored compare contents instead.
  const cloudBase = data[CLOUD_KEY]?.base?.cloudHashes || null;
  const cloud = { ...cloudProject };
  if (isEmptyRecord(cloud.project)) delete cloud.project;
  const localPrints = recordFingerprints(data);
  const cloudPrints = cloudFingerprints(cloud);
  const kept = new Map(); // table → ids whose local version is kept over a different cloud version
  const merged = structuredClone(data);
  const conflicts = [];
  let fromCloud = 0, keptLocal = 0;

  for (const t of workbookTables()) {
    if (t.key === LOG_TABLE) {
      // The activity log only grows: keep both sides' entries.
      const known = new Set((merged.journal || []).map(e => e.id));
      const extra = (cloud.journal || []).filter(e => !known.has(e.id));
      if (extra.length) merged.journal = [...(merged.journal || []), ...structuredClone(extra)];
      continue;
    }
    const local = new Map(recordsOf(data, t).map((r, i) => [idOf(t, r, i), r]));
    const remote = new Map(recordsOf(cloud, t).map((r, i) => [idOf(t, r, i), r]));
    const ids = new Set([...Object.keys(base[t.key] || {}), ...local.keys(), ...remote.keys()]);
    const take = new Map(), drop = new Set();
    const keep = id => { keptLocal++; if (!kept.has(t.key)) kept.set(t.key, new Set()); kept.get(t.key).add(id); };
    for (const id of ids) {
      const b = base[t.key]?.[id], l = localPrints[t.key]?.[id], c = cloudPrints[t.key]?.[id];
      const localChanged = l !== b;
      const sameNow = local.has(id) === remote.has(id) && (!local.has(id) || sameRecord(local.get(id), remote.get(id)));
      if (sameNow) continue; // identical on both sides (or both deleted)
      const cloudChanged = cloudBase
        ? c !== cloudBase[t.key]?.[id]
        : c !== b && !(!localChanged && sameNow);
      if (!cloudChanged) { if (localChanged) keep(id); continue; }
      if (!localChanged) {
        if (c === undefined) drop.add(id); else take.set(id, remote.get(id));
        fromCloud++;
        continue;
      }
      if (c === undefined) { keep(id); continue; } // missing in the cloud: written again
      const key = `${t.key}:${id}`;
      if (choices[key] === 'cloud') { take.set(id, remote.get(id)); fromCloud++; continue; }
      if (choices[key] === 'local') { keep(id); continue; }
      conflicts.push({
        key, table: t.key, sheet: t.sheet, id,
        label: labelOf(local.get(id)) || labelOf(remote.get(id)) || id,
        localDeleted: l === undefined,
        fields: changedFields(local.get(id), remote.get(id)).map(k => t.fields.find(f => f.key === k)?.label || k),
      });
    }
    if (!take.size && !drop.size) continue;
    if (t.key === 'project') { if (take.has('project')) merged.project = structuredClone(take.get('project')); continue; }
    const rows = (merged[t.key] || []).filter((r, i) => !drop.has(idOf(t, r, i)));
    const at = new Map(rows.map((r, i) => [idOf(t, r, i), i]));
    for (const [id, record] of take) {
      if (at.has(id)) rows[at.get(id)] = structuredClone(record);
      else rows.push(structuredClone(record));
    }
    merged[t.key] = rows;
  }

  // Project-wide settings (SYS sheet) follow the same rule as one record.
  const b = base[SETTINGS]?.settings, l = localPrints[SETTINGS].settings, c = cloudPrints[SETTINGS].settings;
  if (c !== b && l !== c) {
    if (l === b || choices[`${SETTINGS}:settings`] === 'cloud') {
      for (const k of Object.keys(settingsOf(merged))) delete merged[k];
      Object.assign(merged, structuredClone(settingsOf(cloud)));
      fromCloud++;
    } else if (choices[`${SETTINGS}:settings`] !== 'local') {
      conflicts.push({ key: `${SETTINGS}:settings`, table: SETTINGS, sheet: 'SYS系统设置', id: 'settings', label: '项目设置', fields: [] });
    }
  }

  // New base = the cloud file: merged records count as synced, the kept local changes as pending.
  const hashes = recordFingerprints(merged);
  for (const [table, ids] of kept) for (const id of ids) {
    if (!hashes[table]) continue;
    if (cloudPrints[table]?.[id] === undefined) delete hashes[table][id];
    else hashes[table][id] = `cloud:${cloudPrints[table][id]}`; // differs from the local print → pending
  }
  // Locally changed records the cloud never had stay "added"; settings follow the same rule.
  for (const t of workbookTables()) for (const id of Object.keys(hashes[t.key] || {})) {
    if (!(id in (cloudPrints[t.key] || {})) && localPrints[t.key]?.[id] !== base[t.key]?.[id]) delete hashes[t.key][id];
  }
  if (l !== b && !(c !== b && l !== c && choices[`${SETTINGS}:settings`] === 'cloud')) hashes[SETTINGS] = { settings: `cloud:${c}` };
  merged[CLOUD_KEY] = { ...(merged[CLOUD_KEY] || {}), base: { version: cloudVersion, source: 'bridge', at: new Date().toISOString(), hashes, cloudHashes: cloudPrints } };
  return { merged, conflicts, fromCloud, keptLocal };
}
