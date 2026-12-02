// ==UserScript==
// @name         项目实施云文档桥接
// @namespace    project-implementation-app
// @version      0.4.85.14
// @description  让项目实施 App 通过云文档在线编辑页读写项目 Excel（cloud-workbook.v1）。只在你自己的浏览器里、以你的云文档权限运行。
// @match        file:///*
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @match        https://docs.hikvision.com/*
// @match        https://docs-blue.hikvision.com/*
// @match        https://docs-red.hikvision.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_listValues
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM_openInTab
// @grant        unsafeWindow
// @run-at       document-start
// @downloadURL  http://127.0.0.1:5174/userscripts/bridge.user.js
// @updateURL    http://127.0.0.1:5174/userscripts/bridge.user.js
// ==/UserScript==

(() => {
  // src/cloud-editor-ops.mjs
  var DATA_ROW = 4;
  var WRITE_CONCURRENCY = 2;
  var WRITE_BLOCK_ROWS = 100;
  var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  var timing = { wait: 1500 };
  var isTimeout = (error) => /CoreExecTimeout|timeout/i.test(String(error?.message || error));
  async function retrying(step, { tries = 4, wait = timing.wait } = {}) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await step();
      } catch (error) {
        if (attempt >= tries || !isTimeout(error)) throw error;
        await sleep(wait * attempt);
      }
    }
  }
  async function putValues(ws, address, values, { wait = timing.wait } = {}) {
    const [, c1, r1, c2] = address.match(/^([A-Z]+)(\d+):([A-Z]+)\d+$/) || [];
    const tryOnce = () => retrying(async () => {
      const range = await ws.Range(address);
      range.Value = values;
      await range.Value;
    }, { tries: values.length > 1 ? 2 : 6, wait });
    try {
      await tryOnce();
    } catch (error) {
      if (values.length < 2 || !c1 || !isTimeout(error)) throw error;
      const half = Math.ceil(values.length / 2), top = Number(r1);
      await putValues(ws, `${c1}${top}:${c2}${top + half - 1}`, values.slice(0, half), { wait });
      await putValues(ws, `${c1}${top + half}:${c2}${top + values.length - 1}`, values.slice(half), { wait });
    }
  }
  var TYPED = /* @__PURE__ */ new Set(["number", "integer", "boolean"]);
  function columnName(index) {
    let n = index + 1, name = "";
    while (n > 0) {
      const r = (n - 1) % 26;
      name = String.fromCharCode(65 + r) + name;
      n = Math.floor((n - 1) / 26);
    }
    return name;
  }
  var blank = (v) => v === null || v === void 0 || v === "";
  var trimRow = (row) => {
    const r = [...row];
    while (r.length && blank(r.at(-1))) r.pop();
    return r;
  };
  function workbookHash(sheets) {
    const text = JSON.stringify(Object.keys(sheets).sort().map((name) => [name, sheets[name].keys, sheets[name].rows]));
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36) + "-" + text.length.toString(36);
  }
  async function sheetList(app) {
    const sheets = await (await app.ActiveWorkbook).Sheets;
    const count = await sheets.Count;
    const items = await Promise.all(Array.from({ length: count }, (_, i) => sheets.Item(i + 1)));
    const names = await Promise.all(items.map((ws) => ws.Name));
    return items.map((ws, i) => ({ name: names[i], ws }));
  }
  async function usedValues(ws) {
    const used = await ws.UsedRange;
    let [first, values] = await Promise.all([used.Row, used.Value]);
    if (!Array.isArray(values)) values = [[values]];
    else if (!Array.isArray(values[0])) values = [values];
    return [...Array.from({ length: Math.max(0, first - 1) }, () => []), ...values];
  }
  async function pooled(items, limit, work) {
    const out = new Array(items.length);
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await work(items[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
  }
  var READ_CONCURRENCY = 4;
  async function readWorkbook(app, { skip = ["00说明"] } = {}) {
    const out = {};
    const list = (await sheetList(app)).filter((s) => !skip.includes(s.name));
    const all = await pooled(list, READ_CONCURRENCY, (s) => retrying(() => usedValues(s.ws)));
    for (const [i, { name }] of list.entries()) {
      const values = all[i];
      if (values.length < 2) continue;
      const keys = trimRow(values[1] || []).map((k) => blank(k) ? "" : String(k));
      const rows = values.slice(DATA_ROW - 1).map((r) => keys.map((_, i2) => blank(r[i2]) ? null : r[i2])).filter((r) => r.some((v) => !blank(v)));
      out[name] = { keys, rows };
    }
    return out;
  }
  async function setRow(ws, rowNumber, values, lastCol) {
    await putValues(ws, `A${rowNumber}:${columnName(lastCol)}${rowNumber}`, [values]);
  }
  async function formatTextColumns(ws, types, fromRow, toRow) {
    if (toRow < fromRow) return;
    let start = null;
    for (let c = 0; c <= types.length; c++) {
      const text = c < types.length && !TYPED.has(types[c]);
      if (text && start === null) start = c;
      if (!text && start !== null) {
        const address = `${columnName(start)}${fromRow}:${columnName(c - 1)}${toRow}`;
        await retrying(async () => {
          const range = await ws.Range(address);
          range.NumberFormat = "@";
          await range.NumberFormat;
        });
        start = null;
      }
    }
  }
  var SYNC_SHEET = "SYS系统设置";
  var SYNC_RANGE = "E1:I1";
  var SYNC_LABEL = "同步控制（App 自动维护，请勿修改）";
  var LOCK_MS = 2 * 6e4;
  var lockTiming = { settle: 2500, recheck: 1e3, poll: 2e3, maxWait: 6e4 };
  var syncSheet = async (app) => (await sheetList(app)).find((s) => s.name === SYNC_SHEET)?.ws || null;
  async function readSync(ws) {
    const values = await retrying(async () => (await ws.Range(SYNC_RANGE)).Value);
    const [, revision, owner, until, token] = Array.isArray(values?.[0]) ? values[0] : Array.isArray(values) ? values : [];
    return { revision: Number(revision) || 0, owner: blank(owner) ? "" : String(owner), until: Number(until) || 0, token: blank(token) ? "" : String(token) };
  }
  var writeSync = (ws, s) => putValues(ws, SYNC_RANGE, [[SYNC_LABEL, s.revision || 0, s.owner || "", s.until || "", s.token || ""]]);
  async function syncState(app) {
    const ws = await syncSheet(app);
    if (!ws) return { revision: 0, lock: null, ...editState() };
    const s = await readSync(ws);
    return { revision: s.revision, lock: s.token && s.until > Date.now() ? { owner: s.owner, until: s.until } : null, ...editState() };
  }
  var edits = { count: 0, at: 0, watching: false, quietUntil: 0 };
  var editState = () => ({ edits: edits.count, editedAt: edits.at, watching: edits.watching });
  async function watchEdits(openApi) {
    if (edits.watching || !openApi?.ApiEvent?.AddApiEventListener) return edits.watching;
    const seen = () => {
      if (Date.now() < edits.quietUntil) return;
      edits.count++;
      edits.at = Date.now();
    };
    try {
      await openApi.ApiEvent.AddApiEventListener("Worksheet_Change", seen);
      await openApi.ApiEvent.AddApiEventListener("Version_Change", seen);
      edits.watching = true;
    } catch {
    }
    return edits.watching;
  }
  var editTiming = { ownWriteQuietMs: 4e3 };
  var quiet = (ms) => {
    edits.quietUntil = Math.max(edits.quietUntil, Date.now() + ms);
  };
  async function acquireLock(app, owner, { now: now2 = () => Date.now() } = {}) {
    const ws = await syncSheet(app);
    if (!ws) return null;
    const token = `${now2().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const deadline = now2() + lockTiming.maxWait;
    for (; ; ) {
      const s = await readSync(ws);
      if (s.token && s.token !== token && s.until > now2()) {
        if (now2() > deadline) throw Object.assign(Error(`${s.owner || "其他人"} 正在提交，请稍后再试`), { locked: true });
        await sleep(lockTiming.poll);
        continue;
      }
      await writeSync(ws, { ...s, owner, until: now2() + LOCK_MS, token });
      await sleep(lockTiming.settle);
      let check = await readSync(ws);
      if (check.token === token) {
        await sleep(lockTiming.recheck);
        check = await readSync(ws);
        if (check.token === token) return { ws, token };
      }
      if (now2() > deadline) throw Object.assign(Error(`${check.owner || "其他人"} 正在提交，请稍后再试`), { locked: true });
    }
  }
  async function releaseLock(lock, { written = false } = {}) {
    if (!lock) return null;
    const s = await readSync(lock.ws);
    if (s.token !== lock.token) return s.revision;
    const revision = s.revision + (written ? 1 : 0);
    await writeSync(lock.ws, { revision, owner: "", until: "", token: "" });
    return revision;
  }
  async function fillMissingIds(app, specs, who = "") {
    const sheets = new Map((await sheetList(app)).map((s) => [s.name, s.ws]));
    quiet(LOCK_MS);
    const lock = await acquireLock(app, who || "其他人");
    let filled = 0, revision = null;
    try {
      for (const { sheet, idKey, prefix } of specs) {
        const ws = sheets.get(sheet);
        if (!ws) continue;
        const values = await retrying(() => usedValues(ws));
        const keys = trimRow(values[1] || []).map((k) => blank(k) ? "" : String(k));
        const col = keys.indexOf(idKey);
        if (col < 0) continue;
        const seen = /* @__PURE__ */ new Set();
        for (let r = DATA_ROW - 1; r < values.length; r++) {
          const row = values[r] || [];
          if (!keys.some((_, c) => !blank(row[c]))) continue;
          if (!blank(row[col]) && !seen.has(String(row[col]))) {
            seen.add(String(row[col]));
            continue;
          }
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
  var CONFLICT = "云文档已被其他人修改，请先从云文档更新再提交";
  async function writeWorkbook(app, { changes, baseHash, who = "" }, memory = {}) {
    quiet(LOCK_MS);
    const lock = await acquireLock(app, who || "其他人");
    let written = false;
    try {
      const out = await writeLocked(app, { changes, baseHash }, memory);
      written = true;
      return { ...out, revision: await releaseLock(lock, { written }).catch(() => null) };
    } finally {
      if (!written) await releaseLock(lock).catch(() => {
      });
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
        throw Error("云文档编辑页长时间没有响应（可能正在保存或有其他人在编辑），本次只写入了一部分。稍等片刻再点「提交到云文档」，会从中断处继续，不会重复写入。");
      }
      throw error;
    }
  }
  async function writeChanges(app, changes) {
    const sheets = new Map((await sheetList(app)).map((s) => [s.name, s.ws]));
    for (const change of changes) if (!sheets.get(change.sheet)) throw Error(`云文档缺少工作表：${change.sheet}，请使用 cloud-workbook.v1 模板`);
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
      const cloudKeys = trimRow(values[1] || []).map((k) => blank(k) ? "" : String(k));
      const missing = change.keys.filter((k) => !cloudKeys.includes(k));
      if (missing.length) throw Error(`${change.sheet} 缺少列：${missing.join("、")}`);
      const lastCol = cloudKeys.length - 1;
      const position = change.keys.map((k) => cloudKeys.indexOf(k));
      const types = cloudKeys.map((k) => change.types?.[change.keys.indexOf(k)] || "text");
      const toCloud = (row) => {
        const out = cloudKeys.map(() => null);
        row.forEach((v, i) => {
          out[position[i]] = blank(v) ? null : v;
        });
        return out;
      };
      const dataRows = values.slice(DATA_ROW - 1);
      let lastRow = DATA_ROW - 1 + dataRows.length;
      while (lastRow >= DATA_ROW && !(values[lastRow - 1] || []).some((v) => !blank(v))) lastRow--;
      if (change.replace) {
        if (lastRow >= DATA_ROW) await retrying(async () => {
          const old = await ws.Range(`A${DATA_ROW}:${columnName(lastCol)}${lastRow}`);
          await old.ClearContents();
        });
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
      const rowOf = /* @__PURE__ */ new Map();
      if (idCol >= 0) dataRows.forEach((r, i) => {
        if (!blank(r[idCol])) rowOf.set(String(r[idCol]), DATA_ROW + i);
      });
      const deleteRows = change.deletes.map((id) => rowOf.get(String(id))).filter(Boolean).sort((a, b) => b - a);
      for (const r of deleteRows) await (await ws.Range(`A${r}`)).EntireRow.Delete();
      const shifted = (r) => r - deleteRows.filter((d) => d < r).length;
      lastRow -= deleteRows.length;
      const idOf = (row) => String(row[change.keys.indexOf(change.idKey)]);
      const updates = idCol < 0 ? change.upserts : change.upserts.filter((row) => rowOf.has(idOf(row)));
      const appends = idCol < 0 ? [] : change.upserts.filter((row) => !rowOf.has(idOf(row)));
      await formatTextColumns(ws, types, DATA_ROW, lastRow + appends.length);
      for (const row of updates) await setRow(ws, idCol < 0 ? DATA_ROW : shifted(rowOf.get(idOf(row))), toCloud(row), lastCol);
      for (let from = 0; from < appends.length; from += WRITE_BLOCK_ROWS) {
        const block = appends.slice(from, from + WRITE_BLOCK_ROWS).map(toCloud);
        const top = lastRow + 1 + from;
        await putValues(ws, `A${top}:${columnName(lastCol)}${top + block.length - 1}`, block);
      }
      return { sheet: change.sheet, written: updates.length + appends.length, deleted: deleteRows.length };
    }
  }

  // userscript/bridge.js
  var writeMemory = {};
  var VERSION = "0.4.85.14";
  var REQ = "pi:req";
  var RES = "pi:res:";
  var EDITOR = "pi:editor:";
  var WANT_EDIT = "pi:want-edit:";
  var HEARTBEAT_MS = 4e3;
  var ALIVE_MS = 75e3;
  var TIMEOUT_MS = 15 * 6e4;
  var host = location.host;
  var isEditor = /weboffice\/office\/s\//.test(location.pathname) && /hikvision\.com/.test(host);
  var isDocsPage = host === "docs.hikvision.com";
  var isAppPage = location.protocol === "file:" || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  var now = () => Date.now();
  var log = (...args) => console.info("[项目实施桥接]", ...args);
  var editorsOf = (fileToken) => GM_listValues().filter((k) => k.startsWith(EDITOR + fileToken + ":")).map((k) => [k.slice((EDITOR + fileToken + ":").length), GM_getValue(k, null)]).filter(([k, v]) => {
    if (v && now() - v.at < ALIVE_MS) return true;
    GM_deleteValue(EDITOR + fileToken + ":" + k);
    return false;
  });
  var uid = () => now().toString(36) + Math.random().toString(36).slice(2, 8);
  if (isAppPage) {
    const pageWindow = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
    const reply = (id, body) => pageWindow.postMessage({ source: "pi-bridge", id, ...body }, "*");
    window.addEventListener("message", (event) => {
      const msg = event.data;
      if (!msg || msg.source !== "pi-app" || event.source && event.source !== pageWindow && event.source !== window) return;
      const { id, op, fileToken, payload } = msg;
      if (op === "hello") return reply(id, { ok: true, result: { version: VERSION } });
      if (op === "whoami") {
        const seen = GM_getValue("pi:account", null);
        return reply(id, { ok: true, result: seen && now() - seen.at < 7 * 864e5 ? { uid: seen.uid } : null });
      }
      if (op === "status") {
        const editors = editorsOf(fileToken).map(([, v]) => v);
        const writable = editors.some((e) => !e.readOnly);
        return reply(id, { ok: true, result: { editorOpen: editors.length > 0, readOnly: editors.length ? !writable : null, editors: editors.length } });
      }
      if (op === "open") {
        GM_setValue(WANT_EDIT + fileToken, now());
        GM_openInTab(`https://docs.hikvision.com/#/file/${fileToken}`, { active: true, insert: true, setParent: true });
        return reply(id, { ok: true, result: true });
      }
      if (op === "read" || op === "write" || op === "revision" || op === "fillIds") {
        const requestId = uid();
        let done = false;
        const listener = GM_addValueChangeListener(RES + requestId, (_name, _old, value) => {
          if (done || !value) return;
          done = true;
          GM_removeValueChangeListener(listener);
          GM_deleteValue(RES + requestId);
          reply(id, value);
        });
        setTimeout(() => {
          if (done) return;
          done = true;
          GM_removeValueChangeListener(listener);
          reply(id, { ok: false, error: "云文档编辑页没有响应：请确认该文件已用「在线编辑」打开，且页面没有被关闭" });
        }, TIMEOUT_MS);
        GM_setValue(REQ, { id: requestId, fileToken, op, payload, at: now() });
        log("relayed", op, requestId);
        return void 0;
      }
      return reply(id, { ok: false, error: "不支持的操作：" + op });
    });
    pageWindow.postMessage({ source: "pi-bridge", id: "announce", ok: true, result: { version: VERSION } }, "*");
    window.addEventListener("load", () => pageWindow.postMessage({ source: "pi-bridge", id: "announce", ok: true, result: { version: VERSION } }, "*"));
  }
  if (isDocsPage) {
    const remember = () => {
      try {
        const s = (typeof unsafeWindow !== "undefined" ? unsafeWindow : window).document.querySelector("#app")?.__vue_app__?.config?.globalProperties?.$store?.state;
        if (s?.userUid) GM_setValue("pi:account", { uid: String(s.userUid), at: now() });
      } catch {
      }
    };
    setTimeout(remember, 4e3);
    setInterval(remember, 6e4);
    const m = location.hash.match(/#\/file\/([A-Za-z0-9_-]+)/);
    const wanted = m && GM_getValue(WANT_EDIT + m[1], 0);
    if (wanted && now() - wanted < 6e4) {
      localStorage.setItem("fileOpenType", "edit");
      GM_deleteValue(WANT_EDIT + m[1]);
    }
  }
  if (isEditor) {
    const fileToken = new URLSearchParams(location.search).get("token");
    const page = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
    const waitForApi = async () => {
      for (let i = 0; i < 120 && !page.WPSOpenApi; i++) await new Promise((r) => setTimeout(r, 500));
      if (!page.WPSOpenApi) throw Error("编辑器接口未加载");
      await page.WPSOpenApi.ready();
      await watchEdits(page.WPSOpenApi);
      return page.WPSOpenApi.Application;
    };
    if (fileToken) waitForApi().then(async (app) => {
      const workbook = await app.ActiveWorkbook;
      const instance = uid();
      const key = EDITOR + fileToken + ":" + instance;
      const beat = async () => GM_setValue(key, { at: now(), readOnly: !!await workbook.ReadOnly, visible: document.visibilityState === "visible" });
      document.addEventListener("visibilitychange", () => {
        beat();
      });
      window.addEventListener("pagehide", () => GM_deleteValue(key));
      await beat();
      setInterval(beat, HEARTBEAT_MS);
      const chosen = (op) => {
        const all = editorsOf(fileToken);
        const writable = all.filter(([, v]) => !v.readOnly);
        let pool = writable.length ? writable : op === "write" ? [] : all;
        if (pool.some(([, v]) => v.visible)) pool = pool.filter(([, v]) => v.visible);
        return pool.map(([k]) => k).sort()[0] || instance;
      };
      GM_addValueChangeListener(REQ, async (_name, _old, req) => {
        if (!req || req.fileToken !== fileToken || now() - req.at > TIMEOUT_MS) return;
        const writes = req.op === "write" || req.op === "fillIds";
        if (writes && await workbook.ReadOnly) return;
        const owner = chosen(writes ? "write" : req.op);
        log("request", req.op, req.id, owner === instance ? "handling" : "left to " + owner);
        if (owner !== instance) return;
        const started = now();
        let answer;
        try {
          if (req.op === "read") {
            const { revision, edits: edits2 } = await syncState(app);
            const sheets = await readWorkbook(app);
            answer = { ok: true, result: { sheets, hash: workbookHash(sheets), revision, edits: edits2 } };
          } else if (req.op === "revision") {
            answer = { ok: true, result: await syncState(app) };
          } else if (req.op === "fillIds") {
            answer = { ok: true, result: await fillMissingIds(app, req.payload.specs, req.payload.who) };
          } else {
            answer = { ok: true, result: await writeWorkbook(app, req.payload, writeMemory) };
          }
        } catch (error) {
          answer = { ok: false, error: error.message, conflict: !!error.conflict };
        }
        log("answered", req.op, req.id, answer.ok ? "ok" : answer.error, now() - started + "ms");
        GM_setValue(RES + req.id, answer);
      });
    }).catch((error) => console.warn("[项目实施桥接]", error.message));
  }
})();
