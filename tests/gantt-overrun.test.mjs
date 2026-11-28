import test from 'node:test';
import assert from 'node:assert/strict';
import { ganttOverrun, overrunText } from '../src/gantt-overrun.mjs';

test('open task past planned finish is overdue up to today', () => {
  const o = ganttOverrun({ planned_finish: '2026-11-20' }, { status: '进行中', start: '2026-11-15' }, '2026-11-23');
  assert.deepEqual(o, { kind: 'overdue', days: 3, from: '2026-11-21', to: '2026-11-23', started: true });
  assert.equal(overrunText(o), '超期 3 天');
});

test('not started past deadline is still overdue', () => {
  const o = ganttOverrun({ planned_finish: '2026-11-22' }, { status: '未开始' }, '2026-11-23');
  assert.equal(o.days, 1);
  assert.equal(o.started, false);
});

test('on time or due today is not flagged', () => {
  assert.equal(ganttOverrun({ planned_finish: '2026-11-23' }, { status: '进行中', start: '2026-11-20' }, '2026-11-23'), null);
  assert.equal(ganttOverrun({ planned_finish: '2026-11-20' }, { status: '已完成', finish: '2026-11-19' }, '2026-11-23'), null);
});

test('completed after the deadline counts as late', () => {
  const o = ganttOverrun({ planned_finish: '2026-11-18' }, { status: '已完成', recordedFinish: '2026-11-21' }, '2026-11-23');
  assert.equal(overrunText(o), '延期 3 天完成');
  assert.equal(o.to, '2026-11-21');
});

test('missing planned finish is ignored', () => {
  assert.equal(ganttOverrun({}, { status: '进行中' }, '2026-11-23'), null);
});
