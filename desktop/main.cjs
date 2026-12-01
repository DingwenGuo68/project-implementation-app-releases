// 项目实施App desktop shell. The App runs in its own window; cloud documents open in in-app
// windows signed in with the user's own SSO, and the App reads/writes the cloud Excel through
// the WebOffice object model of those windows (no browser extension or userscript needed).
const { app, BrowserWindow, ipcMain, shell, webContents, Menu, session, net } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const VERSION = `${app.getVersion()}-desktop`;
// Overridable for automated tests against a local stand-in of the docs site.
const DOCS_FILE_URL = process.env.PI_DOCS_FILE_URL || 'https://docs.hikvision.com/#/file/';
const DOCS_HOST = new URL(DOCS_FILE_URL).host;
const EDITOR_HOST = new RegExp(process.env.PI_EDITOR_HOST || '(^|\\.)hikvision\\.com$');
const WANT_EDIT_MS = 10 * 60000;
const OPS = fs.readFileSync(path.join(__dirname, 'build', 'editor-ops.js'), 'utf8');
const APP_PAGE = path.join(__dirname, 'app', 'index.html');

if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId('com.dingwenguo.project-implementation');

let mainWindow = null;
const docsWindows = new Map(); // fileToken → BrowserWindow
const wantEdit = new Map(); // fileToken → time the App asked to open it for editing

const isAllowedDocsUrl = url => { try { const u = new URL(url); return /(^|\.)hikvision\.com$/.test(u.hostname) || u.host === DOCS_HOST; } catch { return false; } };
const fileTokenOf = url => (String(url).match(/#\/file\/([A-Za-z0-9_-]+)/) || [])[1] || null;

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1024, minHeight: 680, show: false, title: '项目实施App',
    icon: path.join(__dirname, 'build', 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload-app.cjs'), contextIsolation: true, sandbox: true },
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadFile(APP_PAGE);
  // Links: cloud files open in the in-app docs window, everything else in the default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const token = fileTokenOf(url);
    if (token && isAllowedDocsUrl(url)) openDocs(token, false);
    else if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => { if (!url.startsWith('file:')) { event.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  // Closing the App closes every cloud document window too, including ones a docs page opened
  // itself (those are not in docsWindows); a page asking "leave this page?" must not keep it running.
  mainWindow.on('closed', () => { mainWindow = null; for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.destroy(); });
}

const docsPreferences = () => ({
  preload: path.join(__dirname, 'preload-docs.cjs'), contextIsolation: true, sandbox: true,
  // Reads and writes run in this window while it is in the background: never slow it down.
  backgroundThrottling: false,
});

function watchDocsWindow(win, token) {
  let reloads = 0;
  // After the SSO sign-in the docs site may land on its home page: go back to the file.
  win.webContents.on('did-finish-load', () => {
    const url = win.webContents.getURL();
    if (token && wantEdit.has(token) && new URL(url).host === DOCS_HOST && fileTokenOf(url) !== token && reloads < 3) {
      reloads++;
      win.loadURL(DOCS_FILE_URL + token);
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => (isAllowedDocsUrl(url)
    ? { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: docsPreferences() } }
    : (shell.openExternal(url), { action: 'deny' })));
  win.webContents.on('did-create-window', child => watchDocsWindow(child, null));
}

// `background`: opened by the App itself at start so it can read the cloud file — minimized,
// without taking the focus. An existing window is left as it is.
function openDocs(token, forEdit, background = false) {
  if (forEdit) wantEdit.set(token, Date.now());
  const existing = docsWindows.get(token);
  if (existing && !existing.isDestroyed()) {
    if (background) return;
    if (existing.isMinimized()) existing.restore();
    existing.show(); existing.focus();
    return;
  }
  const win = new BrowserWindow({
    width: 1400, height: 900, title: '云文档', autoHideMenuBar: true, show: !background,
    icon: path.join(__dirname, 'build', 'icon.png'), webPreferences: docsPreferences(),
  });
  if (background) { win.showInactive(); win.minimize(); }
  docsWindows.set(token, win);
  win.on('closed', () => { if (docsWindows.get(token) === win) docsWindows.delete(token); });
  watchDocsWindow(win, token);
  win.loadURL(DOCS_FILE_URL + token);
}

// The docs page opens a file for editing when its localStorage says so (what 「在线编辑」 does).
ipcMain.on('pi-want-edit', (event, href) => {
  const token = fileTokenOf(href);
  let host = '';
  try { host = new URL(href).host; } catch { /* ignore */ }
  const at = token && wantEdit.get(token);
  event.returnValue = !!(host === DOCS_HOST && at && Date.now() - at < WANT_EDIT_MS);
});

// ---------- cloud editor frames ----------
function editorFrames(token) {
  const out = [];
  for (const wc of webContents.getAllWebContents()) {
    if (wc.isDestroyed() || wc === mainWindow?.webContents) continue;
    let frames = [];
    try { frames = wc.mainFrame.framesInSubtree; } catch { continue; }
    for (const frame of frames) {
      try {
        const u = new URL(frame.url);
        if (EDITOR_HOST.test(u.hostname) && /weboffice\/office\/s\//.test(u.pathname) && u.searchParams.get('token') === token) out.push(frame);
      } catch { /* frame gone */ }
    }
  }
  return out;
}

const withTimeout = (promise, ms, message) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(Error(message)), ms))]);
const run = (frame, call, ms) => withTimeout(frame.executeJavaScript(`(()=>{if(!window.__piOps){${OPS}}return window.__piOps.${call};})()`), ms, '云文档编辑页没有响应');

async function editors(token) {
  const found = await Promise.all(editorFrames(token).map(async frame => {
    try { const state = await run(frame, 'probe()', 4000); return state ? { frame, ...state } : null; } catch { return null; }
  }));
  return found.filter(Boolean);
}

// Writable editors first, then visible ones.
function choose(list, op) {
  const writable = list.filter(e => !e.readOnly);
  let pool = writable.length ? writable : (op === 'write' ? [] : list);
  if (pool.some(e => e.visible)) pool = pool.filter(e => e.visible);
  return pool[0] || null;
}

const NO_EDITOR = '云文档编辑页没有打开：请点「打开云文档编辑页」，登录后等待表格加载完成';

ipcMain.handle('pi-bridge', async (_event, { op, fileToken, payload }) => {
  try {
    if (op === 'hello') return { ok: true, result: { version: VERSION, desktop: true } };
    if (op === 'open') { openDocs(fileToken, true, !!payload?.background); return { ok: true, result: true }; }
    const list = await editors(fileToken);
    if (op === 'status') {
      const writable = list.some(e => !e.readOnly);
      return { ok: true, result: { editorOpen: list.length > 0, readOnly: list.length ? !writable : null, editors: list.length } };
    }
    if (op === 'read' || op === 'write' || op === 'revision') {
      const editor = choose(list, op);
      if (!editor) return { ok: false, error: op === 'write' && list.length ? '云文档当前为只读，无法写入：需要该文件的编辑权限' : NO_EDITOR };
      const call = op === 'write' ? `write(${JSON.stringify(payload)})` : `${op}()`;
      return await run(editor.frame, call, 15 * 60000);
    }
    return { ok: false, error: '不支持的操作：' + op };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.on('pi-version', event => { event.returnValue = VERSION; });

// ---------- self-update ----------
// The App finds a newer release on GitHub (src/update-check.mjs) and asks for its installer to be
// downloaded here; then the installer runs silently and starts the new version. Only installers
// published in this project's release repository are accepted.
const RELEASE_DOWNLOADS = 'https://github.com/DingwenGuo68/project-implementation-app-releases/releases/download/';
const RELEASE_ASSETS_API = 'https://api.github.com/repos/DingwenGuo68/project-implementation-app-releases/releases/assets/';
const UPDATE_DIR = path.join(app.getPath('temp'), 'pi-app-update');
const UPDATE_LOG = path.join(UPDATE_DIR, 'update-log.txt');
let updateFile = null;

// Every failed download attempt is written to %TEMP%\pi-app-update\update-log.txt (status, server,
// the first part of its answer), so a failure can be traced afterwards.
function logUpdate(line) {
  try { fs.mkdirSync(UPDATE_DIR, { recursive: true }); fs.appendFileSync(UPDATE_LOG, `${new Date().toISOString()} ${app.getVersion()} ${line}\n`); } catch { /* logging never blocks the update */ }
}
// Right after a release is published, GitHub's download servers can refuse its installer for a few
// minutes (seen: HTTP 400 on every attempt within ~15 s). So attempts are spread over ~3 minutes,
// and from the second one on they alternate with the API download address of the same file,
// which goes through a different redirect.
const RETRY_WAITS = [3, 8, 15, 30, 45, 60]; // seconds before attempts 2…7
const pause = ms => new Promise(r => setTimeout(r, ms));
async function fetchInstaller(url, apiUrl, onRetry) {
  let last;
  for (let attempt = 1; attempt <= RETRY_WAITS.length + 1; attempt++) {
    const viaApi = !!apiUrl && attempt % 2 === 0;
    const target = viaApi ? apiUrl : url;
    const via = viaApi ? 'api' : 'download';
    try {
      const response = await net.fetch(target, { redirect: 'follow', cache: 'no-store', headers: viaApi ? { Accept: 'application/octet-stream' } : {} });
      if (response.ok) { if (attempt > 1) logUpdate(`attempt ${attempt} ok via ${via}`); return response; }
      const body = await response.text().catch(() => '');
      let host = '';
      try { host = new URL(response.url || target).host; } catch { /* keep empty */ }
      logUpdate(`attempt ${attempt} via ${via}: HTTP ${response.status} from ${host} ${body.replace(/\s+/g, ' ').slice(0, 300)}`);
      last = Error(`下载失败（HTTP ${response.status}）`);
      if (response.status === 404 && !apiUrl) break; // no such file: repeating will not help
    } catch (error) {
      logUpdate(`attempt ${attempt} via ${via}: ${error.message}`);
      last = Error(`下载失败（${error.message}）`);
    }
    const wait = RETRY_WAITS[attempt - 1];
    if (wait === undefined) break;
    onRetry({ retry: attempt + 1, wait });
    await pause(wait * 1000);
  }
  throw Error(`${last.message}：GitHub 下载服务器暂时不可用，请过几分钟再点「重试」`);
}

ipcMain.handle('pi-update-download', async (event, { url, size, apiUrl }) => {
  if (!String(url).startsWith(RELEASE_DOWNLOADS) || !/\.exe$/i.test(url)) throw Error('只接受本项目发布页的安装包');
  if (apiUrl && !String(apiUrl).startsWith(RELEASE_ASSETS_API)) apiUrl = null;
  fs.mkdirSync(UPDATE_DIR, { recursive: true });
  const file = path.join(UPDATE_DIR, decodeURIComponent(url.split('/').pop()).replace(/[^\w.-]/g, '_'));
  // An installer already downloaded completely (e.g. before a failed install) is used as it is.
  if (size && fs.existsSync(file) && fs.statSync(file).size === size) {
    if (!event.sender.isDestroyed()) event.sender.send('pi-update-progress', { received: size, total: size });
    updateFile = file;
    return { file, size };
  }
  const response = await fetchInstaller(url, apiUrl, info => { if (!event.sender.isDestroyed()) event.sender.send('pi-update-progress', { received: 0, total: size || 0, ...info }); });
  const total = Number(response.headers.get('content-length')) || size || 0;
  const out = fs.createWriteStream(file);
  let received = 0, lastSent = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (!out.write(Buffer.from(value))) await new Promise(r => out.once('drain', r));
      const now = Date.now();
      if (now - lastSent > 200 && !event.sender.isDestroyed()) { lastSent = now; event.sender.send('pi-update-progress', { received, total }); }
    }
  } finally { await new Promise(r => out.end(r)); }
  if ((size && received !== size) || (total && received !== total)) { fs.rmSync(file, { force: true }); throw Error('下载不完整，请重试'); }
  if (!event.sender.isDestroyed()) event.sender.send('pi-update-progress', { received, total: received });
  updateFile = file;
  return { file, size: received };
});

// Silent install over the current installation (same folder, same shortcuts), then start the App.
ipcMain.handle('pi-update-install', () => {
  if (!updateFile || !fs.existsSync(updateFile)) throw Error('请先下载更新');
  spawn(updateFile, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => app.quit(), 300);
  return true;
});

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

// The company SSO and the docs site use session cookies, which Electron drops on exit. Cookies of
// hikvision.com hosts are kept for 7 days instead (like 「记住我」), so a restart needs no new sign-in.
const KEEP_LOGIN_DAYS = 7;
function keepLogins() {
  const cookies = session.defaultSession.cookies;
  cookies.on('changed', (_event, cookie, _cause, removed) => {
    if (removed || cookie.expirationDate || !/(^|\.)hikvision\.com$/.test(cookie.domain.replace(/^\./, ''))) return;
    const host = cookie.domain.replace(/^\./, '');
    cookies.set({
      url: `${cookie.secure ? 'https' : 'http'}://${host}${cookie.path || '/'}`,
      name: cookie.name, value: cookie.value, path: cookie.path,
      domain: cookie.hostOnly ? undefined : cookie.domain,
      secure: cookie.secure, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite,
      expirationDate: Date.now() / 1000 + KEEP_LOGIN_DAYS * 86400,
    }).catch(() => {});
  });
  app.on('before-quit', () => { cookies.flushStore().catch(() => {}); });
}

app.whenReady().then(() => {
  keepLogins();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '文件', submenu: [{ role: 'reload', label: '重新加载' }, { type: 'separator' }, { role: 'quit', label: '退出' }] },
    { label: '编辑', submenu: [{ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' }, { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' }] },
    { label: '视图', submenu: [{ role: 'resetZoom', label: '实际大小' }, { role: 'zoomIn', label: '放大' }, { role: 'zoomOut', label: '缩小' }, { type: 'separator' }, { role: 'togglefullscreen', label: '全屏' }, { role: 'toggleDevTools', label: '开发者工具' }] },
  ]));
  createMainWindow();
});
app.on('window-all-closed', () => app.quit());
