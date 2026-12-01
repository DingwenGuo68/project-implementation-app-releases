// Read and write the cloud workbook through the WebOffice spreadsheet object model
// (`WPSOpenApi.Application` inside the cloud editor page). Used by the Tampermonkey bridge;
// kept free of app imports so it can be bundled into the userscript on its own.
//
// Sheet layout (cloud-workbook.v1): row 1 labels, row 2 field keys, row 3 notes, data from row 4.

export const DATA_ROW = 4;
// The editor core aborts a single call after 10 s (CoreExecTimeout), so writes are kept small:
// at most WRITE_CONCURRENCY sheets at once, and blocks of at most WRITE_BLOCK_ROWS rows.
export const WRITE_CONCURRENCY = 2;
export const WRITE_BLOCK_ROWS = 100;

// A busy or background editor sometimes rejects one call with CoreExecTimeout; wait and retry it.
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const timing = { wait: 1500 }; // base back-off between retries (tests shorten it)
export const isTimeout = error => /CoreExecTimeout|timeout/i.test(String(error?.message || error));
export async function retrying(step, { tries = 4, wait = timing.wait } = {}) {
  for (let attempt = 1; ; attempt++) {
    try { return await step(); }
    catch (error) {
      if (attempt >= tries || !isTimeout(error)) throw error;
      await sleep(wait * attempt);
    }
  }
}
// Writes a 2-D block and waits until the editor has taken it. A block the editor cannot take
// within its 10 s limit is split in half and written in parts, down to single rows; a single row
// is retried a few more times before giving up. Writing the same values again is harmless.
export async function putValues(ws, address, values, { wait = timing.wait } = {}) {
  const [, c1, r1, c2] = address.match(/^([A-Z]+)(\d+):([A-Z]+)\d+$/) || [];
  const tryOnce = () => retrying(async () => {
    const range = await ws.Range(address);
    range.Value = values;
    await range.Value;
  }, { tries: values.length > 1 ? 2 : 6, wait });
  try { await tryOnce(); }
  catch (error) {
    if (values.length < 2 || !c1 || !isTimeout(error)) throw error;
    const half = Math.ceil(values.length / 2), top = Number(r1);
    await putValues(ws, `${c1}${top}:${c2}${top + half - 1}`, values.slice(0, half), { wait });
    await putValues(ws, `${c1}${top + half}:${c2}${top + values.length - 1}`, values.slice(half), { wait });
  }
}
const TYPED = new Set(['number', 'integer', 'boolean']);

export function columnName(index) {
  let n = index + 1, name = '';
  while (n > 0) { const r = (n - 1) % 26; name = String.fromCharCode(65 + r) + name; n = Math.floor((n - 1) / 26); }
  return name;
}

const blank = v => v === null || v === undefined || v === '';
const trimRow = row => { const r = [...row]; while (r.length && blank(r.at(-1))) r.pop(); return r; };

// Content fingerprint of a read workbook; both sides compute it the same way.
export function workbookHash(sheets) {
  const text = JSON.stringify(Object.keys(sheets).sort().map(name => [name, sheets[name].keys, sheets[name].rows]));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + '-' + text.length.toString(36);
}

// Calls to the object model are round trips; issuing them together roughly halves a full read.
async function sheetList(app) {
  const sheets = await (await app.ActiveWorkbook).Sheets;
  const count = await sheets.Count;
  const items = await Promise.all(Array.from({ length: count }, (_, i) => sheets.Item(i + 1)));
  const names = await Promise.all(items.map(ws => ws.Name));
  return items.map((ws, i) => ({ name: names[i], ws }));
}

async function usedValues(ws) {
  const used = await ws.UsedRange;
  let [first, values] = await Promise.all([used.Row, used.Value]);
  if (!Array.isArray(values)) values = [[values]];
  else if (!Array.isArray(values[0])) values = [values];
  // UsedRange may start below row 1 on a sheet whose top rows are empty.
  return [...Array.from({ length: Math.max(0, first - 1) }, () => []), ...values];
}

// Runs `work` over items with at most `limit` running at once, results in input order.
async function pooled(items, limit, work) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await work(items[i]); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
// The editor queues every call and aborts whatever is still waiting after 10 s, so reading all
// 38 sheets at once fails on a full workbook while each sheet alone takes well under a second.
export const READ_CONCURRENCY = 4;

// Reads every sheet except the guide: { [name]: { keys, rows } }.
export async function readWorkbook(app, { skip = ['00说明'] } = {}) {
  const out = {};
  const list = (await sheetList(app)).filter(s => !skip.includes(s.name));
  const all = await pooled(list, READ_CONCURRENCY, s => retrying(() => usedValues(s.ws)));
  for (const [i, { name }] of list.entries()) {
    const values = all[i];
    if (values.length < 2) continue;
    const keys = trimRow(values[1] || []).map(k => (blank(k) ? '' : String(k)));
    const rows = values.slice(DATA_ROW - 1).map(r => keys.map((_, i) => (blank(r[i]) ? null : r[i]))).filter(r => r.some(v => !blank(v)));
    out[name] = { keys, rows };
  }
  return out;
}

async function setRow(ws, rowNumber, values, lastCol) {
  await putValues(ws, `A${rowNumber}:${columnName(lastCol)}${rowNumber}`, [values]);
}

// Keeps text cells as text so values starting with "=", "+" or "@" are not turned into formulas.
async function formatTextColumns(ws, types, fromRow, toRow) {
  if (toRow < fromRow) return;
  let start = null;
  for (let c = 0; c <= types.length; c++) {
    const text = c < types.length && !TYPED.has(types[c]);
    if (text && start === null) start = c;
    if (!text && start !== null) {
      const address = `${columnName(start)}${fromRow}:${columnName(c - 1)}${toRow}`;
      await retrying(async () => { const range = await ws.Range(address); range.NumberFormat = '@'; await range.NumberFormat; });
      start = null;
    }
  }
}

// ---------- revision number and submit lock ----------
// Kept in row 1 of the SYS sheet, right of its labels (E1:I1). Row 1 is never read as data, so these
// cells change neither the project content nor the workbook hash.
//   F1 revision: +1 after every successful submit — other Apps poll this one cell to see that
//               something new arrived, instead of reading the whole workbook
//   G1 owner, H1 lease end (ms), I1 token: the submit lock. A lease ends by itself after
//               LOCK_MS, so a submit that crashed never blocks the others for long.
export const SYNC_SHEET = 'SYS系统设置';
const SYNC_RANGE = 'E1:I1';
const SYNC_LABEL = '同步控制（App 自动维护，请勿修改）';
export const LOCK_MS = 2 * 60000;
// Measured on the real cloud file (two editors, 2026-12-01): a written cell reached the other editor
// after 0.2–1.3 s. The lock is checked after 2.5 s and once more a second later.
export const lockTiming = { settle: 2500, recheck: 1000, poll: 2000, maxWait: 60000 };
const syncSheet = async app => (await sheetList(app)).find(s => s.name === SYNC_SHEET)?.ws || null;
async function readSync(ws) {
  const values = await retrying(async () => (await ws.Range(SYNC_RANGE)).Value);
  const [, revision, owner, until, token] = Array.isArray(values?.[0]) ? values[0] : Array.isArray(values) ? values : [];
  return { revision: Number(revision) || 0, owner: blank(owner) ? '' : String(owner), until: Number(until) || 0, token: blank(token) ? '' : String(token) };
}
const writeSync = (ws, s) => putValues(ws, SYNC_RANGE, [[SYNC_LABEL, s.revision || 0, s.owner || '', s.until || '', s.token || '']]);

// { revision, lock: { owner, until } | null } — one small read, cheap enough to poll.
export async function syncState(app) {
  const ws = await syncSheet(app);
  if (!ws) return { revision: 0, lock: null, ...editState() };
  const s = await readSync(ws);
  return { revision: s.revision, lock: s.token && s.until > Date.now() ? { owner: s.owner, until: s.until } : null, ...editState() };
}

// ---------- edits made anywhere in the file ----------
// The editor reports every change to the file, including ones typed directly into the cloud Excel
// by someone else (measured: ~0.6 s after the other editor wrote): Worksheet_Change for cells,
// Version_Change for a new saved version. They are counted here, so the App can notice edits
// that did not come through an App submit (those do not raise the revision number).
// Changes caused by this editor's own App writes are not counted.
const edits = { count: 0, at: 0, watching: false, quietUntil: 0 };
export const editState = () => ({ edits: edits.count, editedAt: edits.at, watching: edits.watching });
export async function watchEdits(openApi) {
  if (edits.watching || !openApi?.ApiEvent?.AddApiEventListener) return edits.watching;
  const seen = () => { if (Date.now() < edits.quietUntil) return; edits.count++; edits.at = Date.now(); };
  try {
    await openApi.ApiEvent.AddApiEventListener('Worksheet_Change', seen);
    await openApi.ApiEvent.AddApiEventListener('Version_Change', seen);
    edits.watching = true;
  } catch { /* an editor without these events: the App falls back to the revision number */ }
  return edits.watching;
}
export const editTiming = { ownWriteQuietMs: 4000 }; // tests shorten it
const quiet = ms => { edits.quietUntil = Math.max(edits.quietUntil, Date.now() + ms); };

// Takes the lock, waiting while someone else holds a live one. The cloud editor shares cells
// between everyone's editors with a short delay, so the lock is written, given time to settle,
// and read back: whoever's token is still there owns it.
export async function acquireLock(app, owner, { now = () => Date.now() } = {}) {
  const ws = await syncSheet(app);
  if (!ws) return null; // older template without the SYS sheet: no lock
  const token = `${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const deadline = now() + lockTiming.maxWait;
  for (;;) {
    const s = await readSync(ws);
    if (s.token && s.token !== token && s.until > now()) {
      if (now() > deadline) throw Object.assign(Error(`${s.owner || '其他人'} 正在提交，请稍后再试`), { locked: true });
      await sleep(lockTiming.poll);
      continue;
    }
    await writeSync(ws, { ...s, owner, until: now() + LOCK_MS, token });
    await sleep(lockTiming.settle);
    let check = await readSync(ws);
    if (check.token === token) {
      await sleep(lockTiming.recheck);
      check = await readSync(ws);
      if (check.token === token) return { ws, token };
    }
    if (now() > deadline) throw Object.assign(Error(`${check.owner || '其他人'} 正在提交，请稍后再试`), { locked: true });
  }
}
// Frees the lock; after a successful write the revision goes up by one.
export async function releaseLock(lock, { written = false } = {}) {
  if (!lock) return null;
  const s = await readSync(lock.ws);
  if (s.token !== lock.token) return s.revision; // taken over after the lease ended
  const revision = s.revision + (written ? 1 : 0);
  await writeSync(lock.ws, { revision, owner: '', until: '', token: '' });
  return revision;
}

// ---------- rows typed or copied into the cloud Excel ----------
// Every record is matched by its ID (merge, write). Rows edited directly in the cloud Excel can
// break that in two ways, and the App repairs both in the cloud file itself before using the data:
//  - a new row typed without an ID: it gets one (otherwise it is known under a position-based
//    stand-in and can end up written as a second row);
//  - a row copied from another one, ID included: the copy (the lower row) gets its own ID
//    (otherwise both rows are one record to the App and one of them disappears from it).
// specs: [{ sheet, idKey, prefix }]. Runs under the submit lock; returns
// { filled, sheets, hash, revision } with the file as it is afterwards.
export async function fillMissingIds(app, specs, who = '') {
  const sheets = new Map((await sheetList(app)).map(s => [s.name, s.ws]));
  quiet(LOCK_MS);
  const lock = await acquireLock(app, who || '其他人');
  let filled = 0, revision = null;
  try {
    for (const { sheet, idKey, prefix } of specs) {
      const ws = sheets.get(sheet);
      if (!ws) continue;
      const values = await retrying(() => usedValues(ws));
      const keys = trimRow(values[1] || []).map(k => (blank(k) ? '' : String(k)));
      const col = keys.indexOf(idKey);
      if (col < 0) continue;
      const seen = new Set();
      for (let r = DATA_ROW - 1; r < values.length; r++) {
        const row = values[r] || [];
        if (!keys.some((_, c) => !blank(row[c]))) continue;
        if (!blank(row[col]) && !seen.has(String(row[col]))) { seen.add(String(row[col])); continue; }
        const id = `${prefix}-${Math.random().toString(16).slice(2, 10)}`;
        const cell = `${columnName(col)}${r + 1}`;
        await putValues(ws, `${cell}:${cell}`, [[id]]);
        filled++;
      }
    }
  } finally {
    revision = await releaseLock(lock, { written: filled > 0 }).catch(() => null);
    edits.quietUntil = Date.now() + editTiming.ownWriteQuietMs;
  }
  const read = await readWorkbook(app);
  return { filled, sheets: read, hash: workbookHash(read), revision };
}

// Conflict check + write + read-back, shared by the desktop App and the browser bridge.
// A write the editor gave up on half way has already changed the cloud file, so its hash no longer
// matches the App's base. Writing is idempotent (rows are matched by id, new rows appended only when
// their id is missing), so the App's next attempt from the same base is let through once.
// `memory` is an object kept by the caller for the lifetime of the editor page.
const CONFLICT = '云文档已被其他人修改，请先从云文档更新再提交';
// Only one App writes at a time (acquireLock); the revision goes up once the write succeeded.
export async function writeWorkbook(app, { changes, baseHash, who = '' }, memory = {}) {
  quiet(LOCK_MS);
  const lock = await acquireLock(app, who || '其他人');
  let written = false;
  try {
    const out = await writeLocked(app, { changes, baseHash }, memory);
    written = true;
    return { ...out, revision: await releaseLock(lock, { written }).catch(() => null) };
  } finally {
    if (!written) await releaseLock(lock).catch(() => {});
    // The editor reports our own cells a moment later; those are not someone else's edits.
    edits.quietUntil = Date.now() + editTiming.ownWriteQuietMs;
  }
}
async function writeLocked(app, { changes, baseHash }, memory) {
  if (baseHash) {
    const current = workbookHash(await readWorkbook(app));
    const resumed = memory.failedBase === baseHash && memory.failedAfter === current;
    if (current !== baseHash && !resumed) throw Object.assign(Error(CONFLICT), { conflict: true });
  }
  try {
    const report = await writeChanges(app, changes);
    memory.failedBase = memory.failedAfter = null;
    const sheets = await readWorkbook(app);
    return { report, sheets, hash: workbookHash(sheets) };
  } catch (error) {
    if (baseHash && isTimeout(error)) {
      memory.failedBase = baseHash;
      memory.failedAfter = await readWorkbook(app).then(workbookHash).catch(() => null);
      throw Error('云文档编辑页长时间没有响应（可能正在保存或有其他人在编辑），本次只写入了一部分。稍等片刻再点「提交到云文档」，会从中断处继续，不会重复写入。');
    }
    throw error;
  }
}

// changes: [{ sheet, keys, types, idKey, upserts: [[...]], deletes: [id], replace? }]
// Rows are given in `keys` order; they are written in the order the cloud sheet's own row 2 lists.
export async function writeChanges(app, changes) {
  const sheets = new Map((await sheetList(app)).map(s => [s.name, s.ws]));
  for (const change of changes) if (!sheets.get(change.sheet)) throw Error(`云文档缺少工作表：${change.sheet}，请使用 cloud-workbook.v1 模板`);
  // Sheets are independent; a few are written at a time, rows within a sheet stay in order.
  const report = new Array(changes.length);
  let next = 0;
  const worker = async () => {
    while (next < changes.length) {
      const i = next++;
      report[i] = await writeSheet(sheets.get(changes[i].sheet), changes[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(WRITE_CONCURRENCY, changes.length) }, worker));
  return report;
}

async function writeSheet(ws, change) {
  {
    const values = await retrying(() => usedValues(ws));
    const cloudKeys = trimRow(values[1] || []).map(k => (blank(k) ? '' : String(k)));
    const missing = change.keys.filter(k => !cloudKeys.includes(k));
    if (missing.length) throw Error(`${change.sheet} 缺少列：${missing.join('、')}`);
    const lastCol = cloudKeys.length - 1;
    const position = change.keys.map(k => cloudKeys.indexOf(k));
    const types = cloudKeys.map(k => change.types?.[change.keys.indexOf(k)] || 'text');
    const toCloud = row => { const out = cloudKeys.map(() => null); row.forEach((v, i) => { out[position[i]] = blank(v) ? null : v; }); return out; };
    const dataRows = values.slice(DATA_ROW - 1);
    let lastRow = DATA_ROW - 1 + dataRows.length;
    while (lastRow >= DATA_ROW && !(values[lastRow - 1] || []).some(v => !blank(v))) lastRow--;

    if (change.replace) {
      if (lastRow >= DATA_ROW) await retrying(async () => { const old = await ws.Range(`A${DATA_ROW}:${columnName(lastCol)}${lastRow}`); await old.ClearContents(); });
      if (change.upserts.length) {
        const end = DATA_ROW + change.upserts.length - 1;
        await formatTextColumns(ws, types, DATA_ROW, end);
        for (let from = 0; from < change.upserts.length; from += WRITE_BLOCK_ROWS) {
          const block = change.upserts.slice(from, from + WRITE_BLOCK_ROWS).map(toCloud);
          const top = DATA_ROW + from;
          await putValues(ws, `A${top}:${columnName(lastCol)}${top + block.length - 1}`, block);
        }
      }
      return { sheet: change.sheet, written: change.upserts.length, deleted: Math.max(0, lastRow - DATA_ROW + 1), replaced: true };
    }

    const idCol = change.idKey ? cloudKeys.indexOf(change.idKey) : -1;
    const rowOf = new Map();
    if (idCol >= 0) dataRows.forEach((r, i) => { if (!blank(r[idCol])) rowOf.set(String(r[idCol]), DATA_ROW + i); });
    const deleteRows = change.deletes.map(id => rowOf.get(String(id))).filter(Boolean).sort((a, b) => b - a);
    for (const r of deleteRows) await (await ws.Range(`A${r}`)).EntireRow.Delete();
    // Rows below a deleted row moved up by one each.
    const shifted = r => r - deleteRows.filter(d => d < r).length;
    lastRow -= deleteRows.length;
    const idOf = row => String(row[change.keys.indexOf(change.idKey)]);
    const updates = idCol < 0 ? change.upserts : change.upserts.filter(row => rowOf.has(idOf(row)));
    const appends = idCol < 0 ? [] : change.upserts.filter(row => !rowOf.has(idOf(row)));
    await formatTextColumns(ws, types, DATA_ROW, lastRow + appends.length);
    for (const row of updates) await setRow(ws, idCol < 0 ? DATA_ROW : shifted(rowOf.get(idOf(row))), toCloud(row), lastCol);
    // New rows go below the last data row, in blocks (filling an empty template can mean hundreds of rows).
    for (let from = 0; from < appends.length; from += WRITE_BLOCK_ROWS) {
      const block = appends.slice(from, from + WRITE_BLOCK_ROWS).map(toCloud);
      const top = lastRow + 1 + from;
      await putValues(ws, `A${top}:${columnName(lastCol)}${top + block.length - 1}`, block);
    }
    return { sheet: change.sheet, written: updates.length + appends.length, deleted: deleteRows.length };
  }
}
