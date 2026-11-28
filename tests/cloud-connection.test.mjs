import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import { migrateProject } from '../src/project-config.mjs';
import { projectToWorkbook, workbookToProject, workbookTables } from '../src/cloud-workbook.mjs';
import { normalizeRecord, applyImportedProject } from '../src/cloud-sync.mjs';
import { parseCloudLink, pendingChanges, markSynced, submitToCloud, saveCloudLink, CloudConflictError, PLATFORM_CONNECTOR } from '../src/cloud-connection.mjs';

const demo = () => migrateProject(seedDeploymentDemo(makeDemo(), '2026-11-24'));
const readable = book => Object.fromEntries(book.sheets.map(s => [s.name, { keys: s.header[1], rows: s.rows.map(r => [...r]) }]));

// A stand-in for the platform: holds sheets in memory and enforces the version check of the contract.
function memoryCloud(data) {
  const sheets = readable(projectToWorkbook(data));
  let version = 1;
  const ids = new Map(workbookTables().map(t => [t.sheet, t.key === 'project' ? null : t.id_key]));
  return {
    id: 'memory', available: true, sheets,
    bump() { version++; },
    async version() { return String(version); },
    async readSheets() { return structuredClone(sheets); },
    async writeChanges(changes, { baseVersion }) {
      if (baseVersion !== String(version)) throw new CloudConflictError(String(version), baseVersion);
      for (const c of changes) {
        const sheet = sheets[c.sheet], idKey = ids.get(c.sheet), col = idKey ? sheet.keys.indexOf(idKey) : -1;
        if (col < 0) { sheet.rows = c.upserts; continue; }
        const del = new Set(c.deletes);
        sheet.rows = sheet.rows.filter(r => !del.has(r[col]));
        for (const row of c.upserts) {
          const i = sheet.rows.findIndex(r => r[col] === row[col]);
          if (i >= 0) sheet.rows[i] = row; else sheet.rows.push(row);
        }
      }
      return String(++version);
    },
  };
}
const strip = d => { const c = normalizeRecord(d); delete c.cloud; delete c.project?.updated_at; return c; };

test('cloud links are checked and reduced to the file token', () => {
  assert.equal(parseCloudLink('https://docs.hikvision.com/#/file/fil1234567890abc').fileToken, 'fil1234567890abc');
  assert.throws(() => parseCloudLink('https://docs.hikvision.com/#/folder/fldDemoFolder000000000000000'), /文件夹/);
  assert.throws(() => parseCloudLink('https://example.com/#/file/fil1234567890abc'), /docs\.hikvision\.com/);
  assert.throws(() => parseCloudLink(''), /粘贴/);
});

test('pending changes start from the last sync and list only real edits', () => {
  const data = demo();
  assert.equal(pendingChanges(data).synced, false);
  markSynced(data, { version: '1' });
  assert.equal(pendingChanges(data).count, 0);
  data.risks[0].response = '已改';
  data.issues.pop();
  data.staffing.push({ record_id: 'NEW', work: '入网', person: '新同事', arrival: '2026-11-25' });
  data.journal.unshift({ id: 'LOG-X', time: 't', text: '保存' });
  const p = pendingChanges(data);
  assert.equal(p.count, 3);
  assert.equal(p.logCount, 1);
  assert.deepEqual(p.rows.filter(r => !r.log).map(r => [r.key, r.added.length, r.changed.length, r.removed.length]),
    [['issues', 0, 0, 1], ['risks', 0, 1, 0], ['staffing', 1, 0, 0]]);
});

test('submitting writes only the changes and the cloud then reads back as the local project', async () => {
  const data = demo();
  const cloud = memoryCloud(data);
  markSynced(data, { version: await cloud.version() });
  data.risks[0].response = '已改';
  data.issues.pop();
  data.staffing.push({ record_id: 'NEW', work: '入网', person: '新同事', arrival: '2026-11-25' });
  const version = await submitToCloud(data, cloud);
  assert.equal(version, '2');
  assert.equal(pendingChanges(data).count, 0);
  assert.deepEqual(strip(workbookToProject(await cloud.readSheets())), strip(data));
});

test('a submit is refused when someone else changed the cloud file first', async () => {
  const data = demo();
  const cloud = memoryCloud(data);
  markSynced(data, { version: await cloud.version() });
  cloud.bump();
  data.risks[0].response = '已改';
  await assert.rejects(() => submitToCloud(data, cloud), CloudConflictError);
  assert.equal(pendingChanges(data).count, 1);
});

test('the platform connector stays closed until the API exists', async () => {
  await assert.rejects(() => submitToCloud(demo(), PLATFORM_CONNECTOR), /平台开放接口/);
});

test('link and sync state stay local: not exported, kept on import', () => {
  const data = demo();
  saveCloudLink(data, 'https://docs.hikvision.com/#/file/fil1234567890abc');
  markSynced(data, { version: '1' });
  const book = projectToWorkbook(data);
  assert.ok(!JSON.stringify(book).includes('fil1234567890abc'));
  const incoming = workbookToProject(readable(book));
  const target = structuredClone(data);
  applyImportedProject(target, incoming);
  assert.equal(target.cloud.fileToken, 'fil1234567890abc');
});
