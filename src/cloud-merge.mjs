// Merge of the open project with the cloud workbook, record by record and, inside a record that
// both sides changed, field by field (a three-way merge against the cloud copy of the last sync).
//
// Remembered at the last sync (data.cloud.base):
//   hashes       each record's fingerprint as this App had it  → "did I change it?"
//   cloudHashes  each record's fingerprint as the cloud held it → "did someone else change it?"
//   cloudFields  per record, one short hash per field of the cloud copy → "which fields?"
//
// For every record:
//   changed only in the cloud                     → take the cloud version
//   changed only here (not submitted yet)         → keep the local version (still to be written)
//   changed on both sides, in different fields    → both changes kept, nothing to decide
//   the same field changed on both sides          → a conflict the operator decides (those fields only)
//   deleted on one side, changed on the other     → a conflict
// So a project manager moving planned dates and a colleague recording progress on the same task
// both keep their work. Append-only records (the activity log) are simply combined.
//
// Afterwards: records that others' new records point to (a task with new issues, tests or
// progress records) are restored if they were deleted here, and summary nodes are fitted to their
// children again, because their children may now come from two people.
import { workbookTables, LOCAL_ONLY_KEYS } from './cloud-workbook.mjs';
import { CLOUD_KEY, cloudFingerprints, fieldFingerprints, fieldHash, recordFingerprints, recordParts } from './cloud-connection.mjs';
import { changedFields, sameRecord } from './cloud-sync.mjs';
import { fitSummaryDates } from './data.mjs';
import { repairDerived } from './derived-repair.mjs';

const SETTINGS = '__settings';
const LOG_TABLE = 'journal';
// Tables whose rows point at a task (task_id) or an issue (issue_id) as their parent record.
// The log and the baseline only mention them, so they never keep a deleted record alive.
const NOT_REFERENCES = new Set([LOG_TABLE, 'baseline', 'baselines', 'reports', 'tasks', 'issues']);

// Stamps every save sets; both sides changing them is not a conflict.
const BOOKKEEPING = new Set(['updated_at', 'updated_by', 'revision', 'operation_id']);

const recordsOf = (data, t) => (t.key === 'project' ? (data.project ? [data.project] : []) : (data[t.key] || []));
const idOf = (t, r, i) => (t.key === 'project' ? 'project' : String(r?.[t.id_key] ?? `#${i}`));
const isEmptyRecord = r => !r || !Object.values(r).some(v => v !== null && v !== undefined && v !== '');
const labelOf = r => r?.name || r?.title || r?.content || r?.vehicle_no || r?.device_no || r?.text || '';
const shown = v => {
  if (v === undefined || v === null || v === '') return '（空）';
  const text = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
};

function settingsOf(data) {
  const tableKeys = new Set(workbookTables().map(t => t.key));
  return Object.fromEntries(Object.entries(data).filter(([k, v]) => !tableKeys.has(k) && !LOCAL_ONLY_KEYS.has(k) && !Array.isArray(v)));
}

// Field-by-field merge of one record both sides changed. Returns null when the fields cannot be
// compared (a sync made before field fingerprints were kept, or a changed sheet layout).
function mergeFields(t, local, remote, basePrint, choice) {
  if (!basePrint) return null;
  const base = basePrint.split('.');
  const mine = recordParts(t, local), theirs = recordParts(t, remote);
  if (base.length !== mine.length) return null;
  const fromCloud = [], clash = [];
  mine.forEach(([key, value], i) => {
    const b = base[i], l = fieldHash(value), c = fieldHash(theirs[i][1]);
    if (c === b || l === c) return; // not changed in the cloud, or changed to the same value
    if (l === b) fromCloud.push(key);
    else if (!BOOKKEEPING.has(key)) clash.push(key); // both stamped "last changed": ours is written last

  });
  if (clash.length && !choice) return { clash, theirs };
  const take = choice === 'cloud' ? [...fromCloud, ...clash] : fromCloud;
  const record = structuredClone(local);
  for (const key of take) {
    if (key === '*') {
      const listed = new Set(t.fields.map(f => f.key));
      for (const k of Object.keys(record)) if (!listed.has(k)) delete record[k];
      Object.assign(record, structuredClone(theirs.at(-1)[1]));
    } else if (remote[key] === undefined) delete record[key];
    else record[key] = structuredClone(remote[key]);
  }
  return { record, tookFromCloud: take.length > 0 };
}

// choices: { 'tasks:T1': 'local' | 'cloud' } for records with a conflict.
// Returns { merged, conflicts, fromCloud, keptLocal, restored } — `merged` is a new project object
// whose base is the cloud file as read, so its pending changes are exactly what still has to be written.
export function mergeWithCloud(data, cloudProject, { cloudVersion = '', choices = {}, revision = null } = {}) {
  const synced = data[CLOUD_KEY]?.base || {};
  const base = synced.hashes || {};
  // A record read back from Excel does not always fingerprint exactly like the App's copy
  // (numbers as text…), so cloud changes are measured against the cloud's own last copy.
  // Syncs made before that was stored compare contents instead.
  const cloudBase = synced.cloudHashes || null;
  const fieldBase = synced.cloudFields || null;
  const cloud = { ...cloudProject };
  if (isEmptyRecord(cloud.project)) delete cloud.project;
  const localPrints = recordFingerprints(data);
  const cloudPrints = cloudFingerprints(cloud);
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
    // The cloud side's last App submitter (updated_by: member ID or account) and time, when stamped.
    const byName = by => (data.members || []).find(m => m.member_id === by || (m.platform_uid && m.platform_uid === by))?.name || by || '';
    const conflict = (id, extra) => conflicts.push({
      key: `${t.key}:${id}`, table: t.key, sheet: t.sheet, id,
      label: labelOf(local.get(id)) || labelOf(remote.get(id)) || id, fields: [], values: [],
      cloudBy: byName(remote.get(id)?.updated_by), cloudAt: String(remote.get(id)?.updated_at || '').slice(0, 16).replace('T', ' '),
      ...extra,
    });
    const label = key => (key === '*' ? '其他字段' : t.fields.find(f => f.key === key)?.label || key);
    for (const id of ids) {
      const b = base[t.key]?.[id], l = localPrints[t.key]?.[id], c = cloudPrints[t.key]?.[id];
      const localChanged = l !== b;
      const sameNow = local.has(id) === remote.has(id) && (!local.has(id) || sameRecord(local.get(id), remote.get(id)));
      if (sameNow) continue; // identical on both sides (or both deleted)
      const cloudChanged = cloudBase ? c !== cloudBase[t.key]?.[id] : c !== b;
      if (!cloudChanged) { if (localChanged) keptLocal++; continue; }
      if (!localChanged) {
        if (c === undefined) drop.add(id); else take.set(id, remote.get(id));
        fromCloud++;
        continue;
      }
      const choice = choices[`${t.key}:${id}`];
      if (c === undefined) {
        // Missing in the cloud while changed here. If the cloud had it at the last sync, someone
        // deleted it; otherwise it is a record of ours an interrupted submit never wrote. The
        // project row is rewritten as a whole sheet, so an interrupted submit can leave it empty.
        const deletedThere = t.key !== 'project' && (cloudBase ? cloudBase[t.key]?.[id] !== undefined : false);
        if (!deletedThere || choice === 'local') { keptLocal++; continue; }
        if (choice === 'cloud') { drop.add(id); fromCloud++; continue; }
        conflict(id, { cloudDeleted: true });
        continue;
      }
      if (l === undefined) {
        // Deleted here, changed in the cloud.
        if (choice === 'cloud') { take.set(id, remote.get(id)); fromCloud++; continue; }
        if (choice === 'local') { keptLocal++; continue; }
        conflict(id, { localDeleted: true });
        continue;
      }
      const fields = mergeFields(t, local.get(id), remote.get(id), fieldBase?.[t.key]?.[id], choice);
      if (fields?.record) {
        take.set(id, fields.record);
        if (fields.tookFromCloud) fromCloud++;
        keptLocal++;
        continue;
      }
      if (fields?.clash) {
        conflict(id, {
          fields: fields.clash.map(label),
          values: fields.clash.slice(0, 4).map(key => ({ field: label(key), local: shown(key === '*' ? '…' : local.get(id)[key]), cloud: shown(key === '*' ? '…' : remote.get(id)[key]) })),
        });
        continue;
      }
      // No field fingerprints from the last sync: decide for the whole record.
      if (choice === 'cloud') { take.set(id, remote.get(id)); fromCloud++; continue; }
      if (choice === 'local') { keptLocal++; continue; }
      conflict(id, { fields: changedFields(local.get(id), remote.get(id)).map(label) });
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
  const settingsChoice = choices[`${SETTINGS}:settings`];
  let settingsPending = l !== b;
  if (c !== b && l !== c) {
    if (l === b || settingsChoice === 'cloud') {
      for (const k of Object.keys(settingsOf(merged))) delete merged[k];
      Object.assign(merged, structuredClone(settingsOf(cloud)));
      fromCloud++;
      settingsPending = false;
    } else if (settingsChoice !== 'local') {
      conflicts.push({ key: `${SETTINGS}:settings`, table: SETTINGS, sheet: 'SYS系统设置', id: 'settings', label: '项目设置', fields: [], values: [] });
    }
  }

  const restored = conflicts.length ? [] : restoreReferenced(merged, cloud);
  // Values derived from other records follow those records again (they may now come from two people).
  const repaired = conflicts.length ? [] : repairDerived(merged);
  if (fromCloud || restored.length || repaired.length) fitSummaryDates(merged.tasks || []);

  // New base = the cloud file as read: a record counts as synced when it matches the cloud copy,
  // or when neither side touched it (a copy that only differs by the App's load-time corrections).
  const mergedPrints = recordFingerprints(merged);
  const hashes = {};
  for (const t of workbookTables()) {
    const out = {};
    const remote = new Map(recordsOf(cloud, t).map((r, i) => [idOf(t, r, i), r]));
    recordsOf(merged, t).forEach((r, i) => {
      const id = idOf(t, r, i), print = mergedPrints[t.key]?.[id];
      if (!remote.has(id)) return; // not in the cloud yet: pending as new
      const untouched = print === base[t.key]?.[id] && (cloudBase ? cloudPrints[t.key]?.[id] === cloudBase[t.key]?.[id] : true);
      out[id] = untouched || sameRecord(r, remote.get(id)) ? print : `cloud:${cloudPrints[t.key][id]}`;
    });
    // In the cloud but not here any more: pending as deleted (the log never deletes).
    if (t.key !== LOG_TABLE) for (const id of remote.keys()) if (!(id in out)) out[id] = `cloud:${cloudPrints[t.key][id]}`;
    if (Object.keys(out).length) hashes[t.key] = out;
  }
  hashes[SETTINGS] = { settings: settingsPending ? `cloud:${c}` : mergedPrints[SETTINGS].settings };
  merged[CLOUD_KEY] = {
    ...(merged[CLOUD_KEY] || {}),
    base: {
      version: cloudVersion, source: 'bridge', at: new Date().toISOString(), hashes,
      cloudHashes: cloudPrints, cloudFields: fieldFingerprints(cloud),
      ...(revision !== null && revision !== undefined ? { revision } : {}),
    },
  };
  return { merged, conflicts, fromCloud, keptLocal, restored, repaired };
}

// A task or issue deleted here while someone else recorded new work on it (issues, tests,
// progress, handling notes…) comes back from the cloud, so that work keeps its parent record.
// Returns [{ table, id, label, count }].
function restoreReferenced(merged, cloud) {
  const tables = workbookTables();
  const restored = [];
  const parents = [
    { table: 'tasks', ref: 'task_id', extra: rows => (rows.tasks || []).map(r => r.parent_id) },
    { table: 'issues', ref: 'issue_id', extra: () => [] },
  ];
  for (let pass = 0; pass < 10; pass++) {
    let changed = false;
    for (const { table, ref, extra } of parents) {
      const t = tables.find(x => x.key === table);
      const have = new Set((merged[table] || []).map(r => String(r[t.id_key])));
      const cloudRows = new Map((cloud[table] || []).map(r => [String(r[t.id_key]), r]));
      const wanted = new Map();
      const want = id => { if (id && !have.has(String(id)) && cloudRows.has(String(id))) wanted.set(String(id), (wanted.get(String(id)) || 0) + 1); };
      for (const other of tables) {
        if (NOT_REFERENCES.has(other.key) || !other.fields.some(f => f.key === ref)) continue;
        for (const r of merged[other.key] || []) want(r[ref]);
      }
      for (const id of extra(merged)) want(id);
      for (const [id, count] of wanted) {
        const record = structuredClone(cloudRows.get(id));
        merged[table] = [...(merged[table] || []), record];
        restored.push({ table, id, label: labelOf(record) || id, count });
        changed = true;
      }
    }
    if (!changed) break;
  }
  return restored;
}
