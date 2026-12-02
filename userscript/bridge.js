// Tampermonkey bridge between the 项目实施 App page and the cloud document editor.
// Built into userscripts/项目实施云文档桥接.user.js by `npm run build:userscript`.
//
// Pages and roles:
//   App page (file:// or localhost)  — relays App requests (window.postMessage) to GM storage.
//   docs.hikvision.com file page     — opens the requested file in edit mode.
//   cloud editor (docs-*.hikvision.com:567 …/weboffice/office/s/…) — runs reads/writes with
//                                      WPSOpenApi.Application and answers through GM storage.
import { fillMissingIds, readWorkbook, syncState, watchEdits, workbookHash, writeWorkbook } from '../src/cloud-editor-ops.mjs';

const writeMemory = {};

const VERSION = '__BRIDGE_VERSION__';
const REQ = 'pi:req', RES = 'pi:res:', EDITOR = 'pi:editor:', WANT_EDIT = 'pi:want-edit:';
// Background tabs run timers slowly, so a page counts as open for a while after its last beat.
const HEARTBEAT_MS = 4000, ALIVE_MS = 75000, TIMEOUT_MS = 15 * 60000;
const host = location.host;
const isEditor = /weboffice\/office\/s\//.test(location.pathname) && /hikvision\.com/.test(host);
const isDocsPage = host === 'docs.hikvision.com';
const isAppPage = location.protocol === 'file:' || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
const now = () => Date.now();
const log = (...args) => console.info('[项目实施桥接]', ...args);
// Each editor page keeps its own heartbeat key, so pages never overwrite each other.
const editorsOf = fileToken => GM_listValues().filter(k => k.startsWith(EDITOR + fileToken + ':'))
  .map(k => [k.slice((EDITOR + fileToken + ':').length), GM_getValue(k, null)])
  .filter(([k, v]) => { if (v && now() - v.at < ALIVE_MS) return true; GM_deleteValue(EDITOR + fileToken + ':' + k); return false; });
const uid = () => now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- App page ----------
if (isAppPage) {
  // Tampermonkey runs this script in a sandbox: its `window` is not the page's window object,
  // so messages are matched by their content and answers go to the real page window.
  const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const reply = (id, body) => pageWindow.postMessage({ source: 'pi-bridge', id, ...body }, '*');
  window.addEventListener('message', event => {
    const msg = event.data;
    if (!msg || msg.source !== 'pi-app' || (event.source && event.source !== pageWindow && event.source !== window)) return;
    const { id, op, fileToken, payload } = msg;
    if (op === 'hello') return reply(id, { ok: true, result: { version: VERSION } });
    if (op === 'whoami') {
      const seen = GM_getValue('pi:account', null);
      return reply(id, { ok: true, result: seen && now() - seen.at < 7 * 86400000 ? { uid: seen.uid } : null });
    }
    if (op === 'status') {
      const editors = editorsOf(fileToken).map(([, v]) => v);
      const writable = editors.some(e => !e.readOnly);
      return reply(id, { ok: true, result: { editorOpen: editors.length > 0, readOnly: editors.length ? !writable : null, editors: editors.length } });
    }
    if (op === 'open') {
      GM_setValue(WANT_EDIT + fileToken, now());
      GM_openInTab(`https://docs.hikvision.com/#/file/${fileToken}`, { active: true, insert: true, setParent: true });
      return reply(id, { ok: true, result: true });
    }
    if (op === 'read' || op === 'write' || op === 'revision' || op === 'fillIds') {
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
        reply(id, { ok: false, error: '云文档编辑页没有响应：请确认该文件已用「在线编辑」打开，且页面没有被关闭' });
      }, TIMEOUT_MS);
      GM_setValue(REQ, { id: requestId, fileToken, op, payload, at: now() });
      log('relayed', op, requestId);
      return undefined;
    }
    return reply(id, { ok: false, error: '不支持的操作：' + op });
  });
  pageWindow.postMessage({ source: 'pi-bridge', id: 'announce', ok: true, result: { version: VERSION } }, '*');
  // Announce again once the App has loaded and is listening.
  window.addEventListener('load', () => pageWindow.postMessage({ source: 'pi-bridge', id: 'announce', ok: true, result: { version: VERSION } }, '*'));
}

// ---------- docs.hikvision.com: open the requested file in edit mode ----------
if (isDocsPage) {
  // The signed-in account, from the docs page's own state (no request is made).
  const remember = () => { try { const s = (typeof unsafeWindow !== 'undefined' ? unsafeWindow : window).document.querySelector('#app')?.__vue_app__?.config?.globalProperties?.$store?.state; if (s?.userUid) GM_setValue('pi:account', { uid: String(s.userUid), at: now() }); } catch { /* not ready */ } };
  setTimeout(remember, 4000); setInterval(remember, 60000);
  const m = location.hash.match(/#\/file\/([A-Za-z0-9_-]+)/);
  const wanted = m && GM_getValue(WANT_EDIT + m[1], 0);
  if (wanted && now() - wanted < 60000) {
    localStorage.setItem('fileOpenType', 'edit'); // what 「在线编辑」 sets before opening a file
    GM_deleteValue(WANT_EDIT + m[1]);
  }
}

// ---------- cloud editor: execute reads and writes ----------
if (isEditor) {
  const fileToken = new URLSearchParams(location.search).get('token');
  const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const waitForApi = async () => {
    for (let i = 0; i < 120 && !page.WPSOpenApi; i++) await new Promise(r => setTimeout(r, 500));
    if (!page.WPSOpenApi) throw Error('编辑器接口未加载');
    await page.WPSOpenApi.ready();
    await watchEdits(page.WPSOpenApi);
    return page.WPSOpenApi.Application;
  };
  if (fileToken) waitForApi().then(async app => {
    const workbook = await app.ActiveWorkbook;
    const instance = uid();
    // Every open editor page reports under its own id, so a read-only tab cannot hide a writable one.
    const key = EDITOR + fileToken + ':' + instance;
    const beat = async () => GM_setValue(key, { at: now(), readOnly: !!(await workbook.ReadOnly), visible: document.visibilityState === 'visible' });
    document.addEventListener('visibilitychange', () => { beat(); });
    window.addEventListener('pagehide', () => GM_deleteValue(key));
    await beat();
    setInterval(beat, HEARTBEAT_MS);
    // One editor answers each request. All editors derive the same choice from the shared
    // heartbeat table (writable first, then the lowest id), so no claim race is needed.
    const chosen = op => {
      const all = editorsOf(fileToken);
      const writable = all.filter(([, v]) => !v.readOnly);
      let pool = writable.length ? writable : (op === 'write' ? [] : all);
      // A visible editor page is not slowed down by the browser, so it answers first.
      if (pool.some(([, v]) => v.visible)) pool = pool.filter(([, v]) => v.visible);
      return pool.map(([k]) => k).sort()[0] || instance;
    };
    GM_addValueChangeListener(REQ, async (_name, _old, req) => {
      if (!req || req.fileToken !== fileToken || now() - req.at > TIMEOUT_MS) return;
      const writes = req.op === 'write' || req.op === 'fillIds';
      if (writes && await workbook.ReadOnly) return;
      const owner = chosen(writes ? 'write' : req.op);
      log('request', req.op, req.id, owner === instance ? 'handling' : 'left to ' + owner);
      if (owner !== instance) return;
      const started = now();
      let answer;
      try {
        if (req.op === 'read') {
          const { revision, edits } = await syncState(app);
          const sheets = await readWorkbook(app);
          answer = { ok: true, result: { sheets, hash: workbookHash(sheets), revision, edits } };
        } else if (req.op === 'revision') {
          answer = { ok: true, result: await syncState(app) };
        } else if (req.op === 'fillIds') {
          answer = { ok: true, result: await fillMissingIds(app, req.payload.specs, req.payload.who) };
        } else {
          answer = { ok: true, result: await writeWorkbook(app, req.payload, writeMemory) };
        }
      } catch (error) {
        answer = { ok: false, error: error.message, conflict: !!error.conflict };
      }
      log('answered', req.op, req.id, answer.ok ? 'ok' : answer.error, (now() - started) + 'ms');
      GM_setValue(RES + req.id, answer);
    });
  }).catch(error => console.warn('[项目实施桥接]', error.message));
}
