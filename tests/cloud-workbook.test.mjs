import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import { migrateProject } from '../src/project-config.mjs';
import { projectToWorkbook, workbookToProject, CHUNK_SHEET, CELL_TEXT_LIMIT, WORKBOOK_VERSION, SYS_SHEET } from '../src/cloud-workbook.mjs';

// Empty values are not distinguishable in a cell, so compare without them.
export function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)).map(([k, v]) => [k, normalize(v)]));
  return value;
}
// What a reader gets back: row-2 keys and the data rows.
export const asRead = book => Object.fromEntries(book.sheets.map(s => [s.name, { keys: s.header[1], rows: s.rows }]));

const demo = () => migrateProject(seedDeploymentDemo(makeDemo(), '2026-11-24'));

test('demo project survives a workbook round trip', () => {
  const data = demo();
  const back = workbookToProject(asRead(projectToWorkbook(data)));
  assert.deepEqual(normalize(back), normalize(data));
});

test('long text is split into chunk rows and joined back', () => {
  const data = demo();
  const long = 'x'.repeat(CELL_TEXT_LIMIT * 2 + 5);
  data.reports = [{ id: 'R1', date: '2026-11-24', revision: 1, payload: { note: long } }];
  const book = projectToWorkbook(data);
  const chunks = book.sheets.find(s => s.name === CHUNK_SHEET).rows;
  assert.equal(chunks.length, 3);
  assert.ok(book.sheets.every(s => s.rows.every(r => r.every(v => typeof v !== 'string' || v.length <= CELL_TEXT_LIMIT))));
  assert.equal(workbookToProject(asRead(book)).reports[0].payload.note, long);
});

test('wrong structure version and missing columns are refused', () => {
  const read = asRead(projectToWorkbook(demo()));
  const old = structuredClone(read);
  old[SYS_SHEET].rows[0][1] = 'cloud-workbook.v0';
  assert.throws(() => workbookToProject(old), /结构版本不符/);
  const cut = structuredClone(read);
  const tasks = Object.keys(cut).find(n => n.startsWith('05'));
  cut[tasks].keys = cut[tasks].keys.filter(k => k !== 'planned_finish');
  assert.throws(() => workbookToProject(cut), /缺少列：planned_finish/);
  assert.equal(projectToWorkbook(demo()).version, WORKBOOK_VERSION);
});

test('unknown record lists are not silently dropped', () => {
  const data = demo();
  data.unplanned_list = [{ id: 'A' }];
  assert.throws(() => projectToWorkbook(data), /没有对应工作表/);
});
