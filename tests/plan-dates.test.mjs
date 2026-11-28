import test from 'node:test';
import assert from 'node:assert/strict';
import { expandPlanDates } from '../src/plan-dates.mjs';

const task = (id, parent_id = null, extra = {}) => ({
  task_id: id, parent_id, name: id, applicability: '适用', status: '未开始',
  planned_start: '2026-10-05', planned_finish: '2026-10-12', ...extra,
});
const get = (result, id) => result.tasks.find(row => row.task_id === id);

test('earlier start and later finish expand every ancestor using parent IDs, not WBS or input order', () => {
  const rows = [
    task('action', 'group', { wbs: 'custom', planned_start: '2026-10-01', planned_finish: '2026-10-20' }),
    task('root', null, { wbs: '9' }), task('sibling', 'root'),
    task('group', 'root', { wbs: '1.2' }), task('other-root'),
  ];
  const before = structuredClone(rows), result = expandPlanDates(rows);
  for (const id of ['group', 'root']) {
    assert.equal(get(result, id).planned_start, '2026-10-01');
    assert.equal(get(result, id).planned_finish, '2026-10-20');
  }
  assert.deepEqual(get(result, 'sibling'), before[2]);
  assert.deepEqual(get(result, 'other-root'), before[4]);
  assert.deepEqual(result.changes.map(row => row.task_id), ['root', 'group']);
  assert.deepEqual(result.changes[0], {
    task_id: 'root', name: 'root',
    before: { planned_start: '2026-10-05', planned_finish: '2026-10-12' },
    after: { planned_start: '2026-10-01', planned_finish: '2026-10-20' },
  });
  assert.deepEqual(rows, before);
});

test('earlier-only and later-only changes keep the other parent boundary', () => {
  const earlier = expandPlanDates([task('root'), task('child', 'root', { planned_start: '2026-10-01' })]);
  assert.equal(get(earlier, 'root').planned_start, '2026-10-01');
  assert.equal(get(earlier, 'root').planned_finish, '2026-10-12');
  const later = expandPlanDates([task('root'), task('child', 'root', { planned_finish: '2026-10-20' })]);
  assert.equal(get(later, 'root').planned_start, '2026-10-05');
  assert.equal(get(later, 'root').planned_finish, '2026-10-20');
});

test('a parent shrinks to its children when they move back inside its window, and repeated expansion is a no-op', () => {
  const parent = task('root', null, { planned_start: '2026-10-01', planned_finish: '2026-10-20' });
  const result = expandPlanDates([parent, task('child', 'root')]);
  assert.equal(get(result, 'root').planned_start, '2026-10-05');
  assert.equal(get(result, 'root').planned_finish, '2026-10-12');
  assert.deepEqual(result.changes.map(row => row.task_id), ['root']);
  assert.deepEqual(expandPlanDates(result.tasks).changes, []);
});

test('a manually shortened summary expands back to contain valid child dates', () => {
  const result = expandPlanDates([
    task('root', null, { planned_start: '2026-10-07', planned_finish: '2026-10-09' }),
    task('child', 'root'),
  ]);
  assert.equal(get(result, 'root').planned_start, '2026-10-05');
  assert.equal(get(result, 'root').planned_finish, '2026-10-12');
  assert.deepEqual(result.changes.map(row => row.task_id), ['root']);
});

test('inactive and canceled children do not expand a parent, including invalid historical dates', () => {
  const result = expandPlanDates([
    task('root'), task('active', 'root'),
    task('removed', 'root', { applicability: '不适用', planned_start: 'invalid', planned_finish: '' }),
    task('canceled', 'root', { status: '已取消', planned_start: '2026-01-01', planned_finish: '2026-12-31' }),
  ]);
  assert.deepEqual(result.changes, []);
  assert.equal(get(result, 'removed').planned_start, 'invalid');
});

test('moving a branch expands its new ancestors without shortening the old parent', () => {
  const old = task('old', null, { planned_start: '2026-10-01', planned_finish: '2026-10-25' });
  const result = expandPlanDates([
    old, task('new-root'), task('new-group', 'new-root'),
    task('moved', 'new-group', { planned_start: '2026-10-02', planned_finish: '2026-10-22' }),
  ]);
  assert.deepEqual(get(result, 'old'), old);
  for (const id of ['new-root', 'new-group']) {
    assert.equal(get(result, id).planned_start, '2026-10-02');
    assert.equal(get(result, id).planned_finish, '2026-10-22');
  }
});

test('restored children participate again while removing a branch does not shorten existing ancestors', () => {
  const rows = [task('root'), task('child', 'root', {
    applicability: '不适用', planned_start: '2026-10-01', planned_finish: '2026-10-20',
  })];
  assert.deepEqual(expandPlanDates(rows).changes, []);
  rows[1].applicability = '适用';
  const restored = expandPlanDates(rows);
  assert.equal(get(restored, 'root').planned_finish, '2026-10-20');
  restored.tasks[1].applicability = '不适用';
  const removed = expandPlanDates(restored.tasks);
  assert.deepEqual(removed.changes, []);
  assert.equal(get(removed, 'root').planned_start, '2026-10-01');
});

test('a parent with no start receives the earliest child start, falling back to a child finish', () => {
  const result = expandPlanDates([
    task('root', null, { planned_start: null }),
    task('undated-start', 'root', { planned_start: '', planned_finish: '2026-10-04' }),
    task('dated', 'root', { planned_start: '2026-10-06' }),
  ]);
  assert.equal(get(result, 'root').planned_start, '2026-10-04');
  assert.equal(get(result, 'undated-start').planned_start, '');
});

test('finished tasks retain all execution and custom data and the candidate is independent of the input', () => {
  const rows = [
    task('root', null, { status: '已完成', actual_start: '2026-09-20', actual_finish: '2026-09-25', metadata: { baseline: 'retained' } }),
    task('child', 'root', { planned_finish: '2026-10-25', status: '已完成', actual_finish: '2026-09-24', records: [{ quantity: 7 }] }),
  ];
  const before = structuredClone(rows), result = expandPlanDates(rows);
  for (let index = 0; index < rows.length; index++) {
    const { planned_start, planned_finish, ...rest } = result.tasks[index];
    const { planned_start: oldStart, planned_finish: oldFinish, ...originalRest } = before[index];
    assert.deepEqual(rest, originalRest);
    assert.notStrictEqual(result.tasks[index], rows[index]);
  }
  result.tasks[0].metadata.baseline = 'candidate edit';
  result.tasks[1].records[0].quantity = 100;
  assert.deepEqual(rows, before);
});

test('invalid active dates and reversed parent ranges are rejected before expansion without mutating input', () => {
  for (const invalid of [
    { planned_finish: '' }, { planned_finish: '2026-02-30' },
    { planned_start: 'invalid' }, { planned_start: 0 },
    { planned_start: '2026-10-13', planned_finish: '2026-10-12' },
  ]) {
    const rows = [task('root', null, invalid), task('child', 'root', { planned_start: '2026-10-01', planned_finish: '2026-10-20' })];
    const before = structuredClone(rows);
    assert.throws(() => expandPlanDates(rows), /日期/);
    assert.deepEqual(rows, before);
  }
});

test('cycles, missing parents and duplicate task identities are rejected without changing input', () => {
  const invalidTrees = [
    [task('self', 'self')],
    [task('a', 'b'), task('b', 'a')],
    [task('a', 'b', { applicability: '不适用' }), task('b', 'a', { applicability: '不适用' })],
    [task('child', 'missing')],
    [task('same'), task('same')],
    [task('')],
  ];
  for (const rows of invalidTrees) {
    const before = structuredClone(rows);
    assert.throws(() => expandPlanDates(rows), /父子循环|父节点不存在|任务ID/);
    assert.deepEqual(rows, before);
  }
});

test('an active child under an inactive parent is rejected instead of reviving or editing historical parents', () => {
  const rows = [task('root', null, { applicability: '不适用' }), task('child', 'root')];
  const before = structuredClone(rows);
  assert.throws(() => expandPlanDates(rows), /父节点须启用/);
  assert.deepEqual(rows, before);
});

test('empty plans are supported and deep trees are processed without recursive stack growth', () => {
  assert.deepEqual(expandPlanDates([]), { tasks: [], changes: [] });
  const rows = Array.from({ length: 5000 }, (_, index) => task(String(index), index ? String(index - 1) : null));
  rows.at(-1).planned_finish = '2026-10-25';
  const result = expandPlanDates(rows);
  assert.equal(get(result, '0').planned_finish, '2026-10-25');
  assert.equal(result.changes.length, 4999);
  assert.equal(rows[0].planned_finish, '2026-10-12');
});
