import test from 'node:test';
import assert from 'node:assert/strict';
import readExcelFile from 'read-excel-file/node';
import { makeDemo } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import { migrateProject } from '../src/project-config.mjs';
import { workbookToProject } from '../src/cloud-workbook.mjs';
import { buildCloudWorkbookXlsx, sheetsFromRead, columnName, CLOUD_READ_OPTIONS } from '../src/cloud-xlsx.mjs';
import { compareProjects, applyImportedProject, normalizeRecord } from '../src/cloud-sync.mjs';

const demo = () => migrateProject(seedDeploymentDemo(makeDemo(), '2026-11-24'));
const readBack = async bytes => workbookToProject(sheetsFromRead(await readExcelFile(Buffer.from(bytes), CLOUD_READ_OPTIONS)));
const strip = d => { const c = normalizeRecord(d); delete c.project?.updated_at; return c; };

test('column names follow Excel lettering', () => {
  assert.deepEqual([0, 25, 26, 27, 51, 52, 701, 702].map(columnName), ['A', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
});

test('app-built workbook reads back to the same project', async () => {
  const data = demo();
  data.risks[0].response = '含特殊字符 <&> "引号" 与\n换行，以及 前后空格 ';
  data.reports = [{ id: 'R1', date: '2026-11-24', revision: 1, payload: { note: 'x'.repeat(70000) } }];
  const back = await readBack(buildCloudWorkbookXlsx(data, { generatedAt: '2026-11-24T10:00:00Z' }));
  assert.deepEqual(strip(back), strip(data));
});

test('comparison lists only what changed', async () => {
  const data = demo();
  const incoming = await readBack(buildCloudWorkbookXlsx(data));
  assert.equal(compareProjects(data, incoming).total, 0);
  incoming.risks[0].response += '（云端编辑）';
  incoming.issues.pop();
  incoming.staffing.push({ record_id: 'NEW-1', person: '新同事', work: '入网', arrival: '2026-11-25' });
  const diff = compareProjects(data, incoming);
  assert.deepEqual(diff.rows.map(r => [r.key, r.added, r.changed, r.removed]), [['issues', 0, 0, 1], ['risks', 0, 1, 0], ['staffing', 1, 0, 0]]);
  assert.ok(diff.rows.find(r => r.key === 'risks').examples[0].includes('应对措施'));
  assert.equal(diff.sameProject, true);
});

test('a file from another project is flagged', async () => {
  const data = demo();
  data.project.project_id = 'P1';
  const incoming = await readBack(buildCloudWorkbookXlsx(data));
  assert.equal(compareProjects(data, incoming).sameProject, true);
  incoming.project.project_id = 'OTHER';
  assert.equal(compareProjects(data, incoming).sameProject, false);
});

test('applying an import replaces the content in place', async () => {
  const data = demo();
  const incoming = await readBack(buildCloudWorkbookXlsx(data));
  incoming.risks[0].response = '已更新';
  const target = structuredClone(data);
  target.local_only = 1;
  applyImportedProject(target, incoming);
  assert.equal(target.risks[0].response, '已更新');
  assert.equal(target.local_only, 1, 'settings the file does not carry are kept');
});

test('local operation-log entries survive an import and are not reported as deletions', async () => {
  const data = demo();
  data.journal = [{ id: 'L1', time: '2026-11-24 09:00', text: '旧记录' }];
  const incoming = await readBack(buildCloudWorkbookXlsx(data));
  const local = structuredClone(data);
  local.journal.unshift({ id: 'L2', time: '2026-11-24 10:00', text: '导出后新增' });
  assert.equal(compareProjects(local, incoming).total, 0);
  applyImportedProject(local, incoming);
  assert.deepEqual(local.journal.map(e => e.id), ['L2', 'L1']);
});
