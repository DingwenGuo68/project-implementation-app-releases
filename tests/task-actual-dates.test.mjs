import test from 'node:test';
import assert from 'node:assert/strict';
import { withActualDefaults } from '../src/task-actual-dates.mjs';

const plan = { planned_start: '2026-06-06', planned_finish: '2026-08-28', actual_start: null, actual_finish: null };

test('a finished task takes its actual dates from the plan', () => {
  const t = withActualDefaults({ ...plan, status: '已完成' }, '2026-11-27');
  assert.equal(t.actual_start, '2026-06-06');
  assert.equal(t.actual_finish, '2026-08-28');
});

test('a started task gets only the actual start', () => {
  const t = withActualDefaults({ ...plan, status: '进行中' }, '2026-11-27');
  assert.equal(t.actual_start, '2026-06-06');
  assert.equal(t.actual_finish, null);
});

test('dates the operator entered are kept, and defaults never pass the business day', () => {
  assert.equal(withActualDefaults({ ...plan, status: '已完成', actual_finish: '2026-08-30' }, '2026-11-27').actual_finish, '2026-08-30');
  const early = withActualDefaults({ ...plan, status: '已完成' }, '2026-07-01');
  assert.deepEqual([early.actual_start, early.actual_finish], ['2026-06-06', '2026-07-01']);
  const future = withActualDefaults({ ...plan, status: '进行中' }, '2026-05-01');
  assert.equal(future.actual_start, '2026-05-01');
  assert.equal(withActualDefaults({ ...plan, status: '未开始' }, '2026-11-27').actual_start, null);
});
