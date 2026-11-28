import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import { migrateProject } from '../src/project-config.mjs';
import { projectToWorkbook, workbookToProject } from '../src/cloud-workbook.mjs';
import { normalizeRecord } from '../src/cloud-sync.mjs';
import { readWorkbook, writeChanges, workbookHash } from '../src/cloud-editor-ops.mjs';
import { changeSet, markSynced, pendingChanges } from '../src/cloud-connection.mjs';
import { mockApplication } from './helpers/mock-weboffice.mjs';

const demo = () => migrateProject(seedDeploymentDemo(makeDemo(), '2026-11-24'));
// Cell storage may turn numbers in text columns into strings; compare loosely on that, strictly on content.
const loose = v => Array.isArray(v) ? v.map(loose) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(normalizeRecord(v)).filter(([k]) => k !== 'cloud').map(([k, x]) => [k, loose(x)])) : typeof v === 'number' || typeof v === 'boolean' ? String(v) : v;
const strip = d => { const c = loose(d); delete c.project?.updated_at; return c; };

test('reading the cloud workbook gives back the project', async () => {
  const data = demo();
  const app = mockApplication(projectToWorkbook(data));
  const sheets = await readWorkbook(app);
  assert.ok(!('00说明' in sheets));
  assert.deepEqual(strip(workbookToProject(sheets)), strip(data));
});

test('incremental writes change, add and delete rows and leave the rest alone', async () => {
  const data = demo();
  const app = mockApplication(projectToWorkbook(data));
  markSynced(data, { version: workbookHash(await readWorkbook(app)) });
  data.risks[0].response = '=云端不应把它当公式';
  data.issues.splice(1, 1);
  data.staffing.push({ record_id: 'NEW-1', work: '入网', person: '新同事', arrival: '2026-11-25' });
  data.project.name = '改名后的项目';
  const before = (await readWorkbook(app))['04设备台账'];
  const report = await writeChanges(app, changeSet(data));
  assert.ok(report.find(r => r.sheet === '07问题清单').deleted === 1);
  const after = await readWorkbook(app);
  assert.deepEqual(after['04设备台账'], before);
  assert.deepEqual(strip(workbookToProject(after)), strip(data));
});

test('a full write fills an empty template', async () => {
  const data = demo();
  const empty = projectToWorkbook({ project: {} });
  const app = mockApplication(empty);
  await writeChanges(app, changeSet(data, pendingChanges(data), { full: true }));
  assert.deepEqual(strip(workbookToProject(await readWorkbook(app))), strip(data));
});

test('a missing column is refused before anything is written', async () => {
  const data = demo();
  const app = mockApplication(projectToWorkbook(data));
  const ws = app.sheets.find(s => s.Name === '17风险台账');
  ws.grid[1] = ws.grid[1].map(k => (k === 'response' ? '' : k));
  markSynced(data, { version: '1' });
  data.risks[0].response = '改';
  await assert.rejects(() => writeChanges(app, changeSet(data)), /缺少列：response/);
});

test('the workbook hash changes when any cell changes', async () => {
  const data = demo();
  const app = mockApplication(projectToWorkbook(data));
  const a = workbookHash(await readWorkbook(app));
  app.sheets.find(s => s.Name === '17风险台账').grid[3][1] = '被别人改了';
  assert.notEqual(workbookHash(await readWorkbook(app)), a);
});

test('booleans returned by the cloud editor as "1" / "0" read back as booleans', async () => {
  const data = demo();
  const app = mockApplication(projectToWorkbook(data));
  const modules = app.sheets.find(s => s.Name === '31项目模块');
  const col = modules.grid[1].indexOf('active');
  modules.grid.slice(3).forEach(r => { r[col] = r[col] === true ? '1' : r[col] === false ? '0' : r[col]; });
  const back = workbookToProject(await readWorkbook(app));
  assert.deepEqual(back.modules.map(m => m.active), data.modules.map(m => m.active));
});

test('a write that times out once in the editor core is retried', async () => {
  const { retrying } = await import('../src/cloud-editor-ops.mjs');
  let calls = 0;
  const value = await retrying(async () => { calls++; if (calls === 1) throw Error('Range.Value >>> CoreExecTimeout: >10000ms'); return 'ok'; }, { wait: 1 });
  assert.equal(value, 'ok');
  assert.equal(calls, 2);
  await assert.rejects(() => retrying(async () => { throw Error('缺少列'); }, { wait: 1 }), /缺少列/);
});

test('a block the editor cannot take in time is written in smaller parts', async () => {
  const { putValues, timing } = await import('../src/cloud-editor-ops.mjs');
  const saved = timing.wait; timing.wait = 1;
  try {
    const writes = [];
    const ws = { Range: async addr => ({
      set Value(v) { if (v.length > 2) throw Error('Range.Value >>> CoreExecTimeout: >10000ms'); writes.push([addr, v.length]); },
      get Value() { return null; },
    }) };
    await putValues(ws, 'A4:C8', [[1], [2], [3], [4], [5]]);
    assert.deepEqual(writes, [['A4:C5', 2], ['A6:C6', 1], ['A7:C8', 2]]);
  } finally { timing.wait = saved; }
});

test('after a write stopped half way, the next submit from the same base continues without a conflict', async () => {
  const { writeWorkbook, timing } = await import('../src/cloud-editor-ops.mjs');
  const saved = timing.wait; timing.wait = 1;
  try {
    const app = mockApplication(projectToWorkbook(demo()));
    const before = await readWorkbook(app);
    const name = Object.keys(before).find(n => before[n].rows.length > 3 && before[n].keys[0]);
    const { keys, rows } = before[name];
    const extra = [0, 1, 2].map(i => keys.map((k, j) => (j === 0 ? `X-${i}` : rows[0][j])));
    const change = { sheet: name, keys, types: keys.map(() => 'text'), idKey: keys[0], upserts: extra, deletes: [] };
    const baseHash = workbookHash(before);
    const memory = {};
    // The editor gives up on the third new row.
    const book = await app.ActiveWorkbook, sheets = await book.Sheets;
    const ws = (await Promise.all(Array.from({ length: await sheets.Count }, (_, i) => sheets.Item(i + 1)))).find(s => s.Name === name);
    const original = ws.Range; let broken = true;
    ws.Range = addr => { const r = original(addr); return broken ? new Proxy(r, { set(t, p, v) { if (p === 'Value' && JSON.stringify(v).includes('X-2')) throw Error('Range.Value >>> CoreExecTimeout: >10000ms'); t[p] = v; return true; } }) : r; };
    await assert.rejects(() => writeWorkbook(app, { changes: [change], baseHash }, memory), /从中断处继续/);
    broken = false;
    const { sheets: after } = await writeWorkbook(app, { changes: [change], baseHash }, memory);
    assert.deepEqual(after[name].rows.map(r => r[0]).filter(v => String(v).startsWith('X-')), ['X-0', 'X-1', 'X-2']);
    assert.equal(after[name].rows.length, rows.length + 3);
    // Without a failed write first, a changed cloud file is still a conflict.
    await assert.rejects(() => writeWorkbook(app, { changes: [change], baseHash }, memory), e => e.conflict === true);
  } finally { timing.wait = saved; }
});
