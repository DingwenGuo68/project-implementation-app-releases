import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { makeDemo, TODAY } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import { migrateProject } from '../src/project-config.mjs';
import { makeSiteDemo, siteBootstrap } from '../scripts/site-demo.mjs';

test('the thousand-device preview preserves original deployment scope and execution facts', () => {
  const source = migrateProject(seedDeploymentDemo(makeDemo(), TODAY));
  const before = structuredClone(source);
  const d = makeSiteDemo(source);
  assert.deepEqual(source, before);
  assert.equal(d.workspace_kind, 'demo');
  assert.equal(d.devices.length, 1000);
  for (const key of ['device_id', 'vehicle_no', 'equipment_no', 'sn'])
    assert.equal(new Set(d.devices.map(v => v[key])).size, 1000);
  for (const key of ['tasks', 'tests', 'quantities', 'materials', 'deliveries'])
    assert.deepEqual(d[key], before[key]);
  assert.deepEqual(d.scopes.slice(0, before.scopes.length), before.scopes);
  assert.equal(d.devices.filter(v => v.scope_id === 'SITE-DEMO-SCALE').length, 900);
  assert.deepEqual(d.links.slice(0, before.links.length), before.links);
  const issue = d.issues.find(i => i.issue_id === 'SITE-DEMO-ISSUE-1000');
  const links = d.links.filter(l => l.source_id === issue.issue_id);
  assert.equal(links.length, 1);
  assert.equal(links[0].relation, '关联');
  assert.equal(d.devices.find(v => v.device_id === links[0].target_id).sn, 'DEMO-SN-1000');
});

test('Site initialization seeds an empty browser once and retains existing project records and selection', () => {
  const key = 'hik-project-B-prototype-v1';
  const script = siteBootstrap(makeSiteDemo());
  const run = storage => vm.runInNewContext(script, {
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    console,
  });
  const empty = new Map();
  run(empty);
  const active = empty.get(key + '-active');
  const d = JSON.parse(empty.get(active));
  assert.equal(d.devices.length, 1000);
  d.project.name = '用户试用后修改';
  empty.set(active, JSON.stringify(d));
  for (const existing of [empty, new Map([[key, JSON.stringify({ version: 1, project: { name: '旧项目' } })]]),
    new Map([[key + '-active', 'user-project'], ['user-project', JSON.stringify({ version: 1, project: { name: '已有项目' } })]])]) {
    const before = [...existing];
    run(existing);
    assert.deepEqual([...existing], before);
  }
});
