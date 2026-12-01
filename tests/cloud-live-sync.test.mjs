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
const issueSheet = app => app.sheets.find(s => s.Name === '07问题清单');
const issueCol = (app, key) => issueSheet(app).grid[1].indexOf(key);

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

test('different fields of the same record changed on both sides are merged, not a conflict', async () => {
  const data = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(data, (await submitChanges(structuredClone(data), connectorFor(app), { full: true })).base);
  const sheet = app.sheets.find(s => s.Name === '17风险台账');
  const col = sheet.grid[1].indexOf('description');
  assert.ok(col >= 0);
  sheet.grid[3][col] = '别人在云端改了风险描述';
  data.risks[0].response = '我改了应对措施';
  const out = await submitChanges(structuredClone(data), connectorFor(app));
  assert.equal(out.mismatch, null);
  assert.equal(out.merged.risks[0].description, '别人在云端改了风险描述');
  assert.equal(out.merged.risks[0].response, '我改了应对措施');
  const row = (await readWorkbook(app))['17风险台账'].rows.find(r => r.includes('我改了应对措施'));
  assert.ok(row?.includes('别人在云端改了风险描述'));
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

test('someone else\'s edit to another record is merged in, and both changes end up in the cloud', async () => {
  const data = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(data, (await submitChanges(structuredClone(data), connectorFor(app), { full: true })).base);
  issueSheet(app).grid[3][issueCol(app, 'title')] = '别人在云端改了一个问题';
  data.risks[0].response = '我改了第一条';
  const out = await submitChanges(structuredClone(data), connectorFor(app));
  assert.equal(out.mismatch, null);
  assert.ok(out.merged && out.fromCloud >= 1);
  const cloud = await readWorkbook(app);
  assert.ok(cloud['07问题清单'].rows.some(r => r.includes('别人在云端改了一个问题')));
  assert.ok(cloud['17风险台账'].rows.some(r => r.includes('我改了第一条')));
  assert.ok(out.merged.issues.some(i => i.title === '别人在云端改了一个问题'));
});

// Two people with their own copy of the project: A plans in the Gantt, B records issues.
test('one person editing the Gantt and another recording issues never lose each other\'s work', async () => {
  const start = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(start, (await submitChanges(structuredClone(start), connectorFor(app), { full: true })).base);
  const a = structuredClone(start), b = structuredClone(start);
  const task = a.tasks.find(t => t.node_type === '实施动作' && t.planned_finish);
  task.planned_finish = '2026-12-31';
  b.issues.push({ ...structuredClone(b.issues[0]), issue_id: 'ISSUE-B-NEW', title: 'B 新记录的问题' });
  const outA = await submitChanges(structuredClone(a), connectorFor(app));
  assert.equal(outA.mismatch, null);
  // B submits second: the cloud changed, A's task change is merged in, B's issue is written.
  const outB = await submitChanges(structuredClone(b), connectorFor(app));
  assert.equal(outB.mismatch, null);
  assert.equal(outB.merged.tasks.find(t => t.task_id === task.task_id).planned_finish, '2026-12-31');
  assert.ok(outB.merged.issues.some(i => i.issue_id === 'ISSUE-B-NEW'));
  const { workbookToProject } = await import('../src/cloud-workbook.mjs');
  const cloud = workbookToProject(await readWorkbook(app));
  assert.equal(cloud.tasks.find(t => t.task_id === task.task_id).planned_finish, '2026-12-31');
  assert.ok(cloud.issues.some(i => i.issue_id === 'ISSUE-B-NEW'));
});

test('the same record changed on both sides is a conflict until the operator chooses a version', async () => {
  const start = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(start, (await submitChanges(structuredClone(start), connectorFor(app), { full: true })).base);
  const a = structuredClone(start), b = structuredClone(start);
  a.risks[0].response = 'A 的应对措施';
  b.risks[0].response = 'B 的应对措施';
  await submitChanges(structuredClone(a), connectorFor(app));
  const error = await submitChanges(structuredClone(b), connectorFor(app)).catch(e => e);
  assert.equal(error.conflicts?.length, 1);
  assert.equal(error.conflicts[0].table, 'risks');
  const out = await submitChanges(structuredClone(b), connectorFor(app), { choices: { [error.conflicts[0].key]: 'local' } });
  assert.equal(out.mismatch, null);
  assert.ok((await readWorkbook(app))['17风险台账'].rows.some(r => r.includes('B 的应对措施')));
});

test('update from the cloud merges other people\'s changes and keeps changes not submitted yet', async () => {
  const { mergePulled } = await import('../src/cloud-live-sync.mjs');
  const start = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(start, (await submitChanges(structuredClone(start), connectorFor(app), { full: true })).base);
  const a = structuredClone(start), b = structuredClone(start);
  a.risks[0].response = 'A 已提交';
  await submitChanges(structuredClone(a), connectorFor(app));
  b.issues.push({ ...structuredClone(b.issues[0]), issue_id: 'ISSUE-B-LOCAL', title: 'B 尚未提交' });
  const preview = await pullPreview(b, connectorFor(app));
  const result = mergePulled(b, preview);
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.merged.risks[0].response, 'A 已提交');
  assert.ok(result.merged.issues.some(i => i.issue_id === 'ISSUE-B-LOCAL'));
  // Only B's own change is still pending.
  const pending = pendingChanges(result.merged);
  assert.deepEqual(pending.rows.filter(r => !r.log).map(r => [r.key, r.added.length + r.changed.length + r.removed.length]), [['issues', 1]]);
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

// ---------- several people on one cloud file (project manager + technical support) ----------
const leafTask = data => data.tasks.find(t => t.node_type === '实施动作' && t.planned_finish && !data.tasks.some(c => c.parent_id === t.task_id));

test('the project manager re-plans a task while support records its progress: both changes are kept', async () => {
  const start = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(start, (await submitChanges(structuredClone(start), connectorFor(app), { full: true })).base);
  const support = structuredClone(start), pm = structuredClone(start);
  const id = leafTask(start).task_id;
  Object.assign(support.tasks.find(t => t.task_id === id), { status: '进行中', actual_start: '2026-11-20', updated_at: '2026-11-20' });
  Object.assign(pm.tasks.find(t => t.task_id === id), { planned_finish: '2026-12-31', updated_at: '2026-11-21' });
  await submitChanges(structuredClone(support), connectorFor(app));
  const out = await submitChanges(structuredClone(pm), connectorFor(app));
  assert.equal(out.mismatch, null);
  const { workbookToProject } = await import('../src/cloud-workbook.mjs');
  const task = workbookToProject(await readWorkbook(app)).tasks.find(t => t.task_id === id);
  assert.equal(task.planned_finish, '2026-12-31');
  assert.equal(task.status, '进行中');
  assert.equal(task.actual_start, '2026-11-20');
  Object.assign(pm, out.merged);
  syncFrom(pm, out.base);
  assert.equal(pendingChanges(pm).count, 0);
});

test('the same field changed differently on both sides lists both values for the operator', async () => {
  const start = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(start, (await submitChanges(structuredClone(start), connectorFor(app), { full: true })).base);
  const a = structuredClone(start), b = structuredClone(start);
  const id = leafTask(start).task_id;
  a.tasks.find(t => t.task_id === id).planned_finish = '2026-12-20';
  b.tasks.find(t => t.task_id === id).planned_finish = '2026-12-31';
  b.tasks.find(t => t.task_id === id).owner_name = 'B 指定的负责人';
  await submitChanges(structuredClone(a), connectorFor(app));
  const error = await submitChanges(structuredClone(b), connectorFor(app)).catch(e => e);
  assert.equal(error.conflicts?.length, 1);
  assert.deepEqual(error.conflicts[0].values.map(v => [v.local, v.cloud]), [['2026-12-31', '2026-12-20']]);
  // Choosing the cloud value for the clashing field still keeps B's other change.
  const out = await submitChanges(structuredClone(b), connectorFor(app), { choices: { [error.conflicts[0].key]: 'cloud' } });
  const task = out.merged.tasks.find(t => t.task_id === id);
  assert.equal(task.planned_finish, '2026-12-20');
  assert.equal(task.owner_name, 'B 指定的负责人');
});

test('a record someone deleted in the cloud while it was changed here is a conflict', async () => {
  const start = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(start, (await submitChanges(structuredClone(start), connectorFor(app), { full: true })).base);
  const a = structuredClone(start), b = structuredClone(start);
  const riskId = start.risks[0].record_id;
  a.risks = a.risks.filter(r => r.record_id !== riskId);
  await submitChanges(structuredClone(a), connectorFor(app));
  b.risks[0].response = 'B 还在更新这条风险';
  const error = await submitChanges(structuredClone(b), connectorFor(app)).catch(e => e);
  assert.equal(error.conflicts?.[0].cloudDeleted, true);
  const kept = await submitChanges(structuredClone(b), connectorFor(app), { choices: { [error.conflicts[0].key]: 'local' } });
  assert.equal(kept.mismatch, null);
  assert.ok((await readWorkbook(app))['17风险台账'].rows.some(r => r.includes('B 还在更新这条风险')));
});

test('a task deleted by the project manager comes back when support recorded new work on it', async () => {
  const start = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(start, (await submitChanges(structuredClone(start), connectorFor(app), { full: true })).base);
  const pm = structuredClone(start), support = structuredClone(start);
  const task = start.tasks.find(t => t.node_type === '实施动作' && !start.tasks.some(c => c.parent_id === t.task_id)
    && !Object.entries(start).some(([k, rows]) => Array.isArray(rows) && !['tasks', 'journal', 'baseline', 'baselines'].includes(k) && rows.some(r => r?.task_id === t.task_id)));
  assert.ok(task, 'a task nothing points to yet');
  support.risks.push({ ...structuredClone(support.risks[0]), record_id: 'RISK-SUPPORT', task_id: task.task_id, task_name: task.name, description: '现场发现的新风险' });
  await submitChanges(structuredClone(support), connectorFor(app));
  pm.tasks = pm.tasks.filter(t => t.task_id !== task.task_id);
  pm.baseline = (pm.baseline || []).filter(r => r.task_id !== task.task_id);
  const out = await submitChanges(structuredClone(pm), connectorFor(app));
  assert.deepEqual(out.restored.map(r => r.id), [task.task_id]);
  assert.ok(out.merged.tasks.some(t => t.task_id === task.task_id));
  assert.ok(out.merged.risks.some(r => r.record_id === 'RISK-SUPPORT'));
});

test('the submit lock lets one App write at a time and counts revisions', async () => {
  const ops = await import('../src/cloud-editor-ops.mjs');
  Object.assign(ops.lockTiming, { settle: 5, recheck: 2, poll: 5, maxWait: 2000 });
  const data = demo();
  const app = mockApplication(projectToWorkbook(data));
  assert.equal((await ops.syncState(app)).revision, 0);
  const baseHash = workbookHash(await readWorkbook(app));
  const { changeSet } = await import('../src/cloud-connection.mjs');
  const a = structuredClone(data), b = structuredClone(data);
  a.risks[0].response = 'A'; b.risks[0].description = 'B';
  const write = (d, who) => ops.writeWorkbook(app, { changes: changeSet(d, { rows: [{ key: 'risks', sheet: '17风险台账', added: [], changed: [d.risks[0].record_id], removed: [] }] }), baseHash, who }).then(r => r, e => e);
  const [ra, rb] = await Promise.all([write(a, 'A'), write(b, 'B')]);
  // One wrote; the other waited for the lock, then found the file changed and was refused.
  const results = [ra, rb];
  assert.equal(results.filter(r => r.revision === 1).length, 1);
  assert.equal(results.filter(r => r.conflict).length, 1);
  const state = await ops.syncState(app);
  assert.equal(state.revision, 1);
  assert.equal(state.lock, null);
  // The lock and revision cells are not project data: the workbook hash ignores them.
  assert.equal(workbookHash(await readWorkbook(app)), (results.find(r => r.revision === 1)).hash);
});

// Seen on a real cloud file: a task counted by test cases still had target 100 while 10 of its
// cases had been deactivated (two copies merged record by record). Loading was refused outright.
test('a case-counted target that disagrees with its active cases is recomputed on load and written back', async () => {
  const { repairDerived } = await import('../src/derived-repair.mjs');
  const { validateExecutions } = await import('../data-model/engineering/rules.mjs');
  const cloudData = demo();
  const task = cloudData.tasks.find(t => t.quantity_source === '逐项用例');
  const cases = cloudData.tests.filter(c => c.task_id === task.task_id);
  cases.slice(0, 3).forEach(c => { c.active = '否'; });
  assert.throws(() => validateExecutions(cloudData.tasks, cloudData.quantities, cloudData.tests), /逐项模式总量须等于有效用例数/);
  const app = mockApplication(projectToWorkbook(cloudData));
  const local = { project: {}, journal: [] };
  const preview = await pullPreview(local, connectorFor(app), project => {
    const { migrateProject: migrate } = { migrateProject };
    const checked = migrate(project);
    const repairs = repairDerived(checked);
    validateExecutions(checked.tasks, checked.quantities, checked.tests);
    return Object.assign(checked, { __repairs: repairs });
  });
  assert.deepEqual(preview.incoming.__repairs.map(r => [r.id, r.from, r.to]), [[task.task_id, cases.length, cases.length - 3]]);
});

test('a merge leaves derived targets consistent with the merged cases', async () => {
  const start = demo();
  const app = mockApplication(projectToWorkbook({ project: {} }));
  syncFrom(start, (await submitChanges(structuredClone(start), connectorFor(app), { full: true })).base);
  const task = start.tasks.find(t => t.quantity_source === '逐项用例');
  const a = structuredClone(start), b = structuredClone(start);
  // A deactivates two cases (its own copy of the task keeps the old target, as an older App could).
  a.tests.filter(c => c.task_id === task.task_id).slice(0, 2).forEach(c => { c.active = '否'; });
  await writeChanges(app, (await import('../src/cloud-connection.mjs')).changeSet(a));
  // B re-plans the same task meanwhile.
  b.tasks.find(t => t.task_id === task.task_id).planned_finish = '2026-12-31';
  const out = await submitChanges(structuredClone(b), connectorFor(app));
  assert.equal(out.mismatch, null);
  const merged = out.merged.tasks.find(t => t.task_id === task.task_id);
  assert.equal(merged.planned_quantity, out.merged.tests.filter(c => c.task_id === task.task_id && c.active === '是').length);
  assert.equal(merged.planned_finish, '2026-12-31');
  assert.equal(out.repaired.length, 1);
  const { workbookToProject } = await import('../src/cloud-workbook.mjs');
  assert.equal(workbookToProject(await readWorkbook(app)).tasks.find(t => t.task_id === task.task_id).planned_quantity, merged.planned_quantity);
});
