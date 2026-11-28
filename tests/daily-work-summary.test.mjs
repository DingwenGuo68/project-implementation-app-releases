import test from 'node:test';
import assert from 'node:assert/strict';
import { compositionFromCounts, dailyWorkComposition } from '../src/daily-work-summary.mjs';

test('daily composition counts grouped entries by stable identity and preserves distinct verification attempts', () => {
  const composition = dailyWorkComposition({
    implementation: [{ id: 'T1', details: ['20 台', '3 套'] }, { id: 'T1' }, { id: 'T2' }],
    issues: [{ id: 'I1', detail: '登记、2条进展、解决' }, { id: 'I1' }],
    verification: [{ id: 'RUN1', result: '失败' }, { id: 'RUN1' }, { id: 'RUN2', result: '通过' }],
    completedTasks: [{ task_id: 'T1' }],
  }, [{ record_id: 'N1' }, { record_id: 'N1' }]);
  assert.equal(composition.total, 6);
  assert.deepEqual(composition.segments.map(({ key, count }) => [key, count]), [
    ['implementation', 2], ['issues', 1], ['verification', 2], ['supplements', 1],
  ]);
  assert.equal(composition.segments[0].unit, '项任务');
  assert.ok(Math.abs(composition.segments[0].percent - 100 / 3) < 1e-10);
  assert.ok(Math.abs(composition.segments[3].percent - 100 / 6) < 1e-10);
});

test('old supplement rows without ids remain individually countable', () => {
  const shared = { work_note: '同名补充' };
  const result = dailyWorkComposition({}, [shared, shared, { id: '' }, { record_id: 'N1' }, { record_id: 'N1' }]);
  assert.equal(result.total, 4);
  assert.equal(result.segments[3].count, 4);
  assert.equal(result.segments[3].percent, 100);
});

test('empty days have zero counts and no invented completed share', () => {
  const result = dailyWorkComposition();
  assert.equal(result.total, 0);
  assert.ok(result.segments.every(segment => segment.count === 0 && segment.percent === 0));
});

test('archived count composition is independent of later source edits and missing counts remain unknown', () => {
  const rows = [{ id: 'RUN1' }];
  const archived = dailyWorkComposition({ verification: rows });
  rows.push({ id: 'RUN2' });
  assert.equal(archived.total, 1);
  assert.equal(dailyWorkComposition({ verification: rows }).total, 2);
  const legacy = compositionFromCounts({ implementation: 2, issues: 1, verification: 3 });
  assert.equal(legacy.total, null);
  assert.equal(legacy.segments[3].count, null);
  assert.equal(legacy.segments[0].count, 2);
  assert.ok(legacy.segments.every(segment => segment.percent === null));
});

test('unavailable and malformed archive counts never become zero or a percentage', () => {
  for (const value of [undefined, null, -1, 1.5, Infinity, NaN, '3']) {
    const result = compositionFromCounts({ implementation: value, issues: 1, verification: 0, supplements: 0 });
    assert.equal(result.total, null);
    assert.equal(result.segments[0].count, null);
    assert.ok(result.segments.every(segment => segment.percent === null));
  }
});
