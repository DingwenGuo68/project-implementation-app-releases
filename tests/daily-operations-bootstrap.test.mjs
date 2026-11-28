import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { installDailyOperationsDemo, dailyOperationsDemoBootstrap } from '../scripts/daily-operations-bootstrap.mjs';

const base = 'example', key = base + '-daily-operations-v0468';
const demo = { version: 1, project: { project_id: 'DAILY-OPERATIONS-DEMO-V0468', name: '日报闭环演示（合成数据）' }, tasks: [], reports: [] };
function memory(initial = {}, failAt = 0) {
  const values = new Map(Object.entries(initial));
  let writes = 0;
  return { values, get writes() { return writes; }, storage: {
    getItem: name => values.has(name) ? values.get(name) : null,
    setItem: (name, value) => { if (++writes === failAt) throw Error('quota'); values.set(name, value); },
    removeItem: name => values.delete(name),
  } };
}
test('the standalone example registers separately and leaves the selected project and facts intact', () => {
  const original = { 'example-active': 'customer', customer: '{original facts}',
    'example-projects': JSON.stringify([{ key: 'customer', name: '原有项目' }]) };
  const state = memory(original);
  installDailyOperationsDemo(state.storage, demo, base);
  assert.equal(state.values.get('customer'), original.customer);
  assert.equal(state.values.get('example-active'), 'customer');
  assert.equal(JSON.parse(state.values.get('example-projects')).length, 2);
  const writes = state.writes;
  const edited = { ...demo, reports: [{ id: 'USER-ARCHIVE', note: 'user edit' }] };
  state.values.set(key, JSON.stringify(edited));
  installDailyOperationsDemo(state.storage, demo, base, true);
  assert.equal(state.writes, writes);
  assert.deepEqual(JSON.parse(state.values.get(key)), edited);
  assert.equal(state.values.get('example-active'), 'customer');
});
test('first visit may select the independent example and all partial quota failures roll back', () => {
  const state = memory();
  installDailyOperationsDemo(state.storage, demo, base, true);
  assert.equal(state.values.get('example-active'), key);
  for (const failAt of [1, 2, 3]) {
    const failed = memory({}, failAt);
    assert.throws(() => installDailyOperationsDemo(failed.storage, demo, base, true), /quota/);
    assert.deepEqual([...failed.values], []);
  }
});
test('malformed registry or unrelated data in the reserved key is preserved', () => {
  for (const initial of [{ 'example-projects': '{bad' }, { [key]: JSON.stringify({ ...demo, project: { project_id: 'OTHER' } }) },
    ...['null', 'false', '0'].map(value => ({ [key]: value }))]) {
    const state = memory(initial);
    assert.throws(() => installDailyOperationsDemo(state.storage, demo, base));
    assert.deepEqual(Object.fromEntries(state.values), initial);
  }
});
test('embedded bootstrap escapes HTML and obeys the first-visit condition without other dependencies', () => {
  const state = memory();
  const source = dailyOperationsDemoBootstrap({ ...demo, project: { ...demo.project, name: '</script><b>合成</b>' } }, base, 'dailyOperationsFirstVisit');
  assert.equal(source.includes('</script>'), false);
  vm.runInNewContext(source, { localStorage: state.storage, dailyOperationsFirstVisit: true });
  assert.equal(state.values.get('example-active'), key);
  assert.equal(JSON.parse(state.values.get(key)).project.name, '</script><b>合成</b>');
  assert.throws(() => dailyOperationsDemoBootstrap(demo, base, 'anything()'), /条件/);
});
