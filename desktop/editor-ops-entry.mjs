// Runs inside the cloud editor frame (docs-*.hikvision.com …/weboffice/office/s/…), injected by the
// desktop main process. Same work as the Tampermonkey bridge's editor part, without GM storage:
// every call returns { ok, result } or { ok: false, error, conflict }.
import { fillMissingIds, readWorkbook, syncState, watchEdits, workbookHash, writeWorkbook } from '../src/cloud-editor-ops.mjs';

const memory = {};

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function application() {
  for (let i = 0; i < 120 && !window.WPSOpenApi; i++) await sleep(500);
  if (!window.WPSOpenApi) throw Error('编辑器接口未加载');
  await window.WPSOpenApi.ready();
  await watchEdits(window.WPSOpenApi);
  return window.WPSOpenApi.Application;
}
const wrap = fn => async arg => {
  try { return { ok: true, result: await fn(arg) }; }
  catch (error) { return { ok: false, error: error?.message || String(error), conflict: !!error?.conflict }; }
};

window.__piOps = {
  // null while the editor is still loading; never waits long (status is polled every few seconds).
  async probe() {
    if (!window.WPSOpenApi) return null;
    const app = await Promise.race([application(), sleep(2500).then(() => null)]).catch(() => null);
    if (!app) return null;
    const workbook = await app.ActiveWorkbook;
    return { readOnly: !!(await workbook.ReadOnly), visible: document.visibilityState === 'visible' };
  },
  read: wrap(async () => {
    const app = await application();
    const { revision, edits } = await syncState(app);
    const sheets = await readWorkbook(app);
    return { sheets, hash: workbookHash(sheets), revision, edits };
  }),
  // Revision number and lock holder only: one small read, polled by the App.
  revision: wrap(async () => syncState(await application())),
  write: wrap(async payload => writeWorkbook(await application(), payload, memory)),
  fillIds: wrap(async payload => fillMissingIds(await application(), payload.specs, payload.who)),
};
