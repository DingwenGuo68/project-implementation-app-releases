import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import { migrateProject } from '../src/project-config.mjs';
import { projectToWorkbook } from '../src/cloud-workbook.mjs';
import { readWorkbook, writeChanges, workbookHash } from '../src/cloud-editor-ops.mjs';
import { pullPreview, submitChanges } from '../src/cloud-live-sync.mjs';
import { pendingChanges } from '../src/cloud-connection.mjs';
import { applyImportedProject } from '../src/cloud-sync.mjs';
import { mockApplication } from './helpers/mock-weboffice.mjs';

const demo = () => migrateProject(seedDeploymentDemo(makeDemo(), '2026-11-24'));
// What the bridge does in the editor, against the mock object model.
function connectorFor(app) {
  return {
    async read() { const sheets = await readWorkbook(app); return { sheets, hash: workbookHash(sheets) }; },
    async write(changes, baseHash) {
      if (baseHash && workbookHash(await readWorkbook(app)) !== baseHash) throw Object.assign(Error('云文档已被其他人修改'), { conflict: true });
      const report = await writeChanges(app, changes);
      const sheets = await readWorkbook(app);
      return { report, sheets, hash: workbookHash(sheets) };
    },
  };
}
const syncFrom = (data, base) => { data.cloud = { ...(data.cloud || {}), base }; };

test('first connection: read the cloud file, apply it, then nothing is pending', async () => {
  const cloudData = demo();
  const app = mockApplication(projectToWorkbook(cloudData));
  const local = { project: {}, journal: [] };
  const preview = await pullPreview(local, connectorFor(app));
  assert.ok(preview.diff.total > 0);
  applyImportedProject(local, preview.incoming);
  const { markSynced } = await import('../src/cloud-connection.mjs');
  markSynced(local, { version: preview.hash });
  assert.equal(pendingChanges(local).count, 0);
});

test('edit, submit, verify: the cloud matches and the next submit has nothing to do', async () => {
  const data = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  const first = await submitChanges(structuredClone(data), connectorFor(app), { full: true });
  assert.equal(first.mismatch, null);
  syncFrom(data, first.base);
  data.risks[0].response = '现场已复测';
  data.staffing.push({ record_id: 'NEW-1', work: '入网', person: '新同事', arrival: '2026-11-25' });
  const second = await submitChanges(structuredClone(data), connectorFor(app));
  assert.equal(second.mismatch, null);
  assert.deepEqual(second.report.map(r => r.sheet).sort(), ['17风险台账', '20人员投入计划', '37操作动态'].filter(s => second.report.some(r => r.sheet === s)).sort());
  syncFrom(data, second.base);
  assert.equal(pendingChanges(data).count, 0);
});

test('a change made in the cloud since the last sync blocks the submit', async () => {
  const data = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(data, (await submitChanges(structuredClone(data), connectorFor(app), { full: true })).base);
  app.sheets.find(s => s.Name === '17风险台账').grid[3][1] = '别人在云端改了';
  data.risks[0].response = '我也改了';
  await assert.rejects(() => submitChanges(structuredClone(data), connectorFor(app)), e => e.conflict === true);
});

test('first connection: an empty project loads the cloud, an empty template keeps local work pending', async () => {
  const { firstConnection, markEmptyCloud, hasRecords } = await import('../src/cloud-connection.mjs');
  const { blankProject } = await import('../src/project-config.mjs');
  const cloudData = demo();
  const app = mockApplication(projectToWorkbook(cloudData));
  const fresh = blankProject('云文档项目（读取中）');
  fresh.modules = [{ module_id: 'M1', capability: 'overview', name: '项目总览', active: true, order: 0, task_ids: [], scope_ids: [] }];
  const preview = await pullPreview(fresh, connectorFor(app));
  assert.equal(firstConnection(fresh, preview.incoming, preview.diff), 'load');
  const keptId = fresh.project.project_id;
  applyImportedProject(fresh, preview.incoming);
  assert.equal(fresh.project.name, cloudData.project.name);
  assert.equal(fresh.version, 1, 'data version kept');
  assert.ok(hasRecords(fresh));
  assert.ok(fresh.project.project_id === cloudData.project.project_id || fresh.project.project_id === keptId);

  const template = mockApplication(projectToWorkbook({ project: {} }));
  const local = demo();
  const empty = await pullPreview(local, connectorFor(template));
  assert.equal(firstConnection(local, empty.incoming, empty.diff), 'fill');
  markEmptyCloud(local, empty.hash);
  assert.ok(pendingChanges(local).count > 700);
  const out = await submitChanges(structuredClone(local), connectorFor(template));
  assert.equal(out.mismatch, null);
});

test('loading an empty template keeps the project id, modules and data version', async () => {
  const local = demo();
  const id = local.project.project_id, modules = local.modules.length;
  const app = mockApplication(projectToWorkbook({ project: { name: '模板项目' } }));
  const { incoming } = await pullPreview(local, connectorFor(app));
  applyImportedProject(local, incoming);
  assert.equal(local.project.project_id, id);
  assert.equal(local.modules.length, modules);
  assert.equal(local.version, 1);
});

test('after a submit that stopped half way, the next submit finishes it instead of reporting a conflict', async () => {
  const data = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(data, (await submitChanges(structuredClone(data), connectorFor(app), { full: true })).base);
  data.risks[0].response = '现场已复测';
  data.staffing.push({ record_id: 'NEW-1', work: '入网', person: '新同事', arrival: '2026-11-25' });
  // Only the risk reached the cloud before the editor gave up.
  const { changeSet } = await import('../src/cloud-connection.mjs');
  await writeChanges(app, changeSet(data).filter(c => c.sheet === '17风险台账'));
  const out = await submitChanges(structuredClone(data), connectorFor(app));
  assert.equal(out.mismatch, null);
  syncFrom(data, out.base);
  assert.equal(pendingChanges(data).count, 0);
});

test('someone else\'s cloud edit to a record this project did not change still blocks the submit', async () => {
  const data = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(data, (await submitChanges(structuredClone(data), connectorFor(app), { full: true })).base);
  app.sheets.find(s => s.Name === '07问题清单').grid[3][2] = '别人在云端改了一个问题';
  data.risks[0].response = '我改了第一条';
  await assert.rejects(() => submitChanges(structuredClone(data), connectorFor(app)), e => e.conflict === true);
});

test('a sheet left empty by an interrupted submit is written again on the next submit', async () => {
  const data = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(data, (await submitChanges(structuredClone(data), connectorFor(app), { full: true })).base);
  data.project.name = '改名后的项目';
  const sheet = app.sheets.find(s => s.Name === '01项目信息');
  for (const row of sheet.grid.slice(3)) row.fill('');
  const out = await submitChanges(structuredClone(data), connectorFor(app));
  assert.equal(out.mismatch, null);
  assert.equal((await readWorkbook(app))['01项目信息'].rows.length, 1);
});
