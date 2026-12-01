// Cloud document connection: the link, what changed since the last sync, and the connector contract.
//
// The app keeps working locally. Each record's fingerprint at the last sync is remembered
// (data.cloud.base). "待提交" is everything whose fingerprint differs. Submitting hands those
// changes to a connector, which writes them to the cloud workbook.
//
// Connector contract (what an official platform adapter must implement):
//   available: boolean, reason?: string           — false until the platform opens an API
//   async version(): string                        — the cloud file's current version / revision
//   async readSheets(): { [sheet]: { keys, rows } } — whole workbook, as cloud-workbook.mjs reads it
//   async writeChanges(changes, { baseVersion }): string
//       changes: [{ sheet, keys, upserts: [[...row]], deletes: [id] }]
//       must refuse (throw CloudConflictError) when the file's version is no longer baseVersion,
//       and return the new version after writing.
import { workbookTables, projectToWorkbook, LOCAL_ONLY_KEYS, SYS_SHEET, CHUNK_SHEET } from './cloud-workbook.mjs';
import { normalizeRecord, looseValue } from './cloud-sync.mjs';

export const CLOUD_KEY = 'cloud'; // local-only: never written into the workbook
const LOG_TABLE = 'journal';

export class CloudConflictError extends Error {
  constructor(remote, base) { super(`云文档已被其他人更新（云端版本 ${remote}，本地基准 ${base}），请先从云文档更新再提交`); this.remote = remote; this.base = base; }
}

// Accepts a 云文档 file link such as https://docs.hikvision.com/#/file/<token>.
export function parseCloudLink(text) {
  const value = String(text || '').trim();
  if (!value) throw Error('请粘贴云文档文件链接');
  let url;
  try { url = new URL(value); } catch { throw Error('链接格式不正确，请从云文档地址栏复制完整链接'); }
  if (!/(^|\.)docs\.hikvision\.com$/i.test(url.hostname)) throw Error('请使用 docs.hikvision.com 的云文档链接');
  const match = (url.hash + url.pathname).match(/\/file\/([A-Za-z0-9_-]{8,})/);
  if (!match) throw Error('这是文件夹或其他页面的链接，请打开 Excel 文件后复制地址栏链接');
  return { url: `${url.origin}/#/file/${match[1]}`, fileToken: match[1] };
}

// Short, stable fingerprint of a record (FNV-1a over normalized JSON).
export function fingerprint(record) {
  const text = JSON.stringify(normalizeRecord(record));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

const tableRecords = (data, t) => (t.key === 'project' ? (data.project ? [data.project] : []) : (data[t.key] || []));
const recordId = (t, r, i) => (t.key === 'project' ? 'project' : r?.[t.id_key] ?? `#${i}`);

const SETTINGS = '__settings'; // top-level settings that live in the SYS sheet
function settingsOf(data) {
  const tableKeys = new Set(workbookTables().map(t => t.key));
  return Object.fromEntries(Object.entries(data).filter(([k, v]) => !tableKeys.has(k) && !LOCAL_ONLY_KEYS.has(k) && !Array.isArray(v)));
}

export function recordFingerprints(data) {
  const out = { [SETTINGS]: { settings: fingerprint(settingsOf(data)) } };
  for (const t of workbookTables()) {
    const entries = tableRecords(data, t).map((r, i) => {
      const copy = t.key === 'project' ? { ...r, updated_at: undefined } : r;
      return [recordId(t, r, i), fingerprint(copy)];
    });
    if (entries.length) out[t.key] = Object.fromEntries(entries);
  }
  return out;
}

// What changed locally since the last sync, per sheet. Without a base, everything is new.
export function pendingChanges(data) {
  const base = data[CLOUD_KEY]?.base?.hashes || {};
  const now = recordFingerprints(data);
  const rows = [];
  if (base[SETTINGS]?.settings !== now[SETTINGS].settings)
    rows.push({ key: SETTINGS, sheet: SYS_SHEET, added: [], changed: ['settings'], removed: [], log: false, settings: true });
  for (const t of workbookTables()) {
    const before = base[t.key] || {}, after = now[t.key] || {};
    const added = Object.keys(after).filter(id => !(id in before));
    const changed = Object.keys(after).filter(id => id in before && before[id] !== after[id]);
    const removed = Object.keys(before).filter(id => !(id in after));
    if (added.length || changed.length || removed.length)
      rows.push({ key: t.key, sheet: t.sheet, added, changed, removed, log: t.key === LOG_TABLE });
  }
  const count = rows.filter(r => !r.log).reduce((n, r) => n + r.added.length + r.changed.length + r.removed.length, 0);
  const logCount = rows.filter(r => r.log).reduce((n, r) => n + r.added.length, 0);
  return { rows, count, logCount, synced: !!data[CLOUD_KEY]?.base, empty: !rows.length };
}

// The rows a connector writes for the pending changes (same cell layout as the full workbook).
// `full` rewrites every sheet (first upload of a project into an empty template).
export function changeSet(data, pending = pendingChanges(data), { full = false } = {}) {
  const book = projectToWorkbook(data);
  const tables = new Map(workbookTables().map(t => [t.key, t]));
  const whole = s => ({ sheet: s.name, key: s.table || s.kind, keys: s.header[1], types: s.types || s.header[1].map(() => 'text'), upserts: s.rows, deletes: [], replace: true });
  if (full) return book.sheets.map(whole);
  const changes = pending.rows.filter(p => !p.settings).map(p => {
    const t = tables.get(p.key);
    const sheet = book.sheets.find(s => s.name === t.sheet);
    const keys = sheet.header[1];
    if (t.key === 'project') return { ...whole(sheet), key: 'project' };
    const idCol = keys.indexOf(t.id_key);
    const wanted = new Set([...p.added, ...p.changed]);
    const upserts = sheet.rows.filter((row, i) => wanted.has(row[idCol] ?? `#${i}`));
    return { sheet: t.sheet, key: t.key, keys, types: sheet.types, idKey: t.id_key, upserts, deletes: p.removed };
  });
  const chunks = book.sheets.find(s => s.name === CHUNK_SHEET);
  const usesChunks = changes.some(c => c.upserts.some(r => r.some(v => typeof v === 'string' && v.startsWith('@chunk:'))));
  if (pending.rows.some(p => p.settings) || usesChunks) changes.push(whole(book.sheets.find(s => s.name === SYS_SHEET)));
  if (usesChunks || pending.rows.some(p => p.removed.length)) changes.push(whole(chunks));
  return changes;
}

// Field-level fingerprints, for merging two people's edits to the same record field by field.
// Per record one short string: a 4-character hash per column of the sheet plus one for any other
// fields, '' for an empty value ("k3f9..x0a1"). Values compare the way cells hand them back
// (12 = "12", true = "1"), so an Excel round trip is not mistaken for an edit.
const shortHash = text => { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36).slice(-4); };
export const fieldHash = value => { const v = looseValue(value); return v === undefined ? '' : shortHash(JSON.stringify(v)); };
// The fields a record is compared by: the sheet's columns, then '*' for everything else.
export function recordParts(t, record) {
  const listed = new Set(t.fields.map(f => f.key));
  const rest = Object.fromEntries(Object.entries(record || {}).filter(([k]) => !listed.has(k) && !(t.key === 'project' && k === 'updated_at')));
  return [...t.fields.map(f => [f.key, record?.[f.key]]), ['*', rest]];
}
export const recordFieldPrint = (t, record) => recordParts(t, record).map(([, v]) => fieldHash(v)).join('.');
export function fieldFingerprints(cloudProject) {
  const out = {};
  for (const t of workbookTables()) {
    const rows = tableRecords(cloudProject, t);
    if (t.key === 'project' && !Object.values(rows[0] || {}).some(v => v !== null && v !== undefined && v !== '')) continue;
    if (rows.length) out[t.key] = Object.fromEntries(rows.map((r, i) => [String(recordId(t, r, i)), recordFieldPrint(t, r)]));
  }
  return out;
}

// Remembers the current content as what the cloud file holds.
// `cloudProject` (the file as read back, before the App's load-time corrections) also stores the
// cloud copy's own fingerprints, so a later merge can tell what someone else changed there.
export function markSynced(data, { version = '', source = '', at = new Date().toISOString(), cloudProject = null, revision = null } = {}) {
  const base = { version, source, at, hashes: recordFingerprints(data) };
  if (revision !== null && revision !== undefined) base.revision = revision;
  if (cloudProject) { base.cloudHashes = cloudFingerprints(cloudProject); base.cloudFields = fieldFingerprints(cloudProject); }
  data[CLOUD_KEY] = { ...(data[CLOUD_KEY] || {}), base };
  return data;
}
// Fingerprints of a project read from the cloud file (an empty project row counts as missing).
export function cloudFingerprints(cloudProject) {
  const cloud = { ...cloudProject };
  if (!Object.values(cloud.project || {}).some(v => v !== null && v !== undefined && v !== '')) delete cloud.project;
  return recordFingerprints(cloud);
}

export function saveCloudLink(data, text) {
  const link = parseCloudLink(text);
  const previous = data[CLOUD_KEY];
  const sameFile = previous?.fileToken === link.fileToken;
  data[CLOUD_KEY] = { ...(sameFile ? previous : {}), ...link, linked_at: new Date().toISOString() };
  return data[CLOUD_KEY];
}

export function removeCloudLink(data) { delete data[CLOUD_KEY]; return data; }

// Whether a project holds any business records (plan, devices, issues, …). Settings,
// modules and the operation log do not count.
const NOT_RECORDS = new Set(['project', 'modules', 'journal', 'baseline']);
export function hasRecords(data) {
  return workbookTables().some(t => !NOT_RECORDS.has(t.key) && Array.isArray(data?.[t.key]) && data[t.key].length > 0);
}

// What to do right after a link is configured and the cloud file has been read.
//   'load'     the App project is empty and the cloud has content → load it
//   'fill'     the cloud file is an empty template → keep working in the App, submit later
//   'review'   both sides hold data → show the differences and let the user decide
//   'same'     nothing differs
export function firstConnection(local, incoming, diff) {
  const cloudHasContent = hasRecords(incoming) || !!String(incoming.project?.name || '').trim();
  if (!cloudHasContent) return 'fill';
  if (!diff.total) return 'same';
  if (!hasRecords(local)) return 'load';
  return 'review';
}

// Sync point for an empty cloud template: nothing is in the cloud yet, so every local record is pending.
export function markEmptyCloud(data, version) {
  data[CLOUD_KEY] = { ...(data[CLOUD_KEY] || {}), base: { version, source: 'bridge', at: new Date().toISOString(), hashes: {} } };
  return data;
}

// Connectors. Only the file connector works today; the platform one waits for an official API.
export const FILE_CONNECTOR = { id: 'file', label: '文件同步', available: true };
export const PLATFORM_CONNECTOR = { id: 'platform', label: '云文档直接读写', available: false,
  reason: '需要云文档平台开放接口（JS-SDK 授权或服务端开放接口），已提交问题清单，等待平台回复。' };

// Submits pending changes through a live connector. Returns the new base version.
export async function submitToCloud(data, connector) {
  if (!connector?.available) throw Error(connector?.reason || '云文档直接读写尚未开放');
  const baseVersion = data[CLOUD_KEY]?.base?.version || '';
  const remote = await connector.version();
  if (baseVersion && remote !== baseVersion) throw new CloudConflictError(remote, baseVersion);
  const changes = changeSet(data);
  if (!changes.length) return remote;
  const version = await connector.writeChanges(changes, { baseVersion: remote });
  markSynced(data, { version, source: connector.id });
  return version;
}
