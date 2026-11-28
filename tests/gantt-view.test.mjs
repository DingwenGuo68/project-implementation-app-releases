import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGanttTimeline, ganttAlignmentCandidates, ganttBarPosition, ganttDatePosition, ganttDraggedDates, ganttFitWindow, ganttGridBackground, ganttVisibleRows, ganttWindowCoverage, nearestGanttAlignment,
} from '../src/gantt-view.mjs';
import { filterCompletedPlanRows } from '../src/plan-view.mjs';

const timelineBuckets = timeline => timeline.buckets.map(({ start, end, days }) => [start, end, days]);

const planned = (task_id, planned_start, planned_finish, parent_id = null) => ({
  task_id, name: task_id, parent_id, applicability: '适用', status: '未开始', planned_start, planned_finish,
});

test('Gantt edges can meet before or after a peer while a whole drag preserves duration', () => {
  const a = planned('A', '2026-11-10', '2026-11-14');
  const b = planned('B', '2026-11-17', '2026-11-20');
  const rows = [a, b];
  const index = new Map(rows.map(task => [task.task_id, task]));
  const timeline = buildGanttTimeline('2026-11-01', 30, 'day');
  const before = nearestGanttAlignment(ganttAlignmentCandidates(a, 'move', rows, index, timeline), 2.5, 0.1);
  assert.deepEqual(before.dates, { planned_start: '2026-11-12', planned_finish: '2026-11-16' });
  assert.equal(before.direction, 'before');
  assert.equal(before.position, 16 / 30 * 100);
  const afterChoices = ganttAlignmentCandidates(b, 'start', rows, index, timeline);
  const after = nearestGanttAlignment(afterChoices, -2.5, 0.1);
  assert.deepEqual(after.dates, { planned_start: '2026-11-15', planned_finish: '2026-11-20' });
  assert.equal(after.direction, 'after');
  assert.equal(nearestGanttAlignment(afterChoices, -3, 0.1), null);
});

test('Gantt alignment excludes a node’s own ancestry, hidden rows and edges outside child bounds', () => {
  const node = planned('根节点', '2026-11-10', '2026-11-22');
  const child = planned('下级', '2026-11-15', '2026-11-21', node.task_id);
  const peer = planned('相邻节点', '2026-11-20', '2026-11-26');
  const index = new Map([node, child, peer].map(task => [task.task_id, task]));
  const timeline = buildGanttTimeline('2026-11-01', 30, 'day');
  assert.deepEqual(ganttAlignmentCandidates(child, 'move', [node, child], index, timeline), []);
  // Only edges that keep the node around its children: finishing with the peer (later) is allowed.
  assert.deepEqual(ganttAlignmentCandidates(node, 'finish', [node, child, peer], index, timeline).map(c => [c.direction, c.date]), [['finish', '2026-11-26']]);
  const allowed = ganttAlignmentCandidates(child, 'start', [node, child, peer], index, timeline);
  assert.deepEqual(allowed.map(c => [c.direction, c.date]), [['start', '2026-11-20']]);
});

test('Gantt bars can also start or finish together with another bar', () => {
  const a = planned('A', '2026-11-10', '2026-11-14');
  const b = planned('B', '2026-11-12', '2026-11-20');
  const index = new Map([a, b].map(task => [task.task_id, task]));
  const timeline = buildGanttTimeline('2026-11-01', 30, 'day');
  const choices = ganttAlignmentCandidates(a, 'move', [a, b], index, timeline);
  const together = nearestGanttAlignment(choices, 1.8, 0.1);
  assert.equal(together.direction, 'start');
  assert.deepEqual(together.dates, { planned_start: '2026-11-12', planned_finish: '2026-11-16' });
  const finish = nearestGanttAlignment(ganttAlignmentCandidates(a, 'finish', [a, b], index, timeline), 5.6, 0.1);
  assert.equal(finish.direction, 'finish');
  assert.deepEqual(finish.dates, { planned_start: '2026-11-10', planned_finish: '2026-11-20' });
});

test('fit covers distant plans and milestones while keeping calendar-scale buckets', () => {
  const tasks = [{ planned_start: '2024-02-29', planned_finish: '2028-04-01' }, { planned_finish: '2022-01-01' }];
  const fit = ganttFitWindow(tasks, [{ planned_date: '2029-05-17' }, { status: '已取消', planned_date: '2045-01-01' }]);
  assert.equal(fit.start, '2022-01-01');
  assert.equal(fit.scale, 'year');
  const timeline = buildGanttTimeline(fit.start, fit.days, fit.scale);
  assert.equal(timeline.end, '2029-05-17');
  assert.equal(timeline.buckets.length, 8);
  assert.equal(timeline.buckets.find(b => b.label === '2024').days, 366);
  assert.deepEqual(timelineBuckets(buildGanttTimeline('2026-12-30', 94, 'quarter')),
    [['2026-12-30', '2026-12-31', 2], ['2027-01-01', '2027-03-31', 90], ['2027-04-01', '2027-04-02', 2]]);
  assert.equal(ganttFitWindow([{}]), null);
});

test('dragging dates shifts by calendar day, preserves missing starts and clamps reversed endpoints', () => {
  const task = { planned_start: '2024-02-27', planned_finish: '2024-02-29' };
  assert.deepEqual(ganttDraggedDates(task, 'move', 2), { planned_start: '2024-02-29', planned_finish: '2024-03-02' });
  assert.deepEqual(ganttDraggedDates(task, 'start', 5), { planned_start: '2024-02-29', planned_finish: '2024-02-29' });
  assert.deepEqual(ganttDraggedDates(task, 'finish', -5), { planned_start: '2024-02-27', planned_finish: '2024-02-27' });
  assert.equal(ganttDraggedDates({ planned_finish: '2024-02-29' }, 'move', 1).planned_start, undefined);
  assert.deepEqual(ganttDraggedDates({ planned_date: '2024-02-29' }, 'milestone', 1), { planned_date: '2024-03-01' });
});

test('week and month views use calendar boundaries without changing the selected 20-day window', () => {
  const day = buildGanttTimeline('2026-12-30', 20, 'day');
  const week = buildGanttTimeline(day.start, day.days, 'week');
  const month = buildGanttTimeline(day.start, day.days, 'month');
  assert.equal(day.buckets.length, 20);
  assert.equal(day.end, '2027-01-18');
  assert.equal(week.end, day.end);
  assert.equal(month.end, day.end);
  assert.deepEqual(timelineBuckets(week), [
    ['2026-12-30', '2027-01-03', 5], ['2027-01-04', '2027-01-10', 7],
    ['2027-01-11', '2027-01-17', 7], ['2027-01-18', '2027-01-18', 1],
  ]);
  assert.deepEqual(timelineBuckets(month), [['2026-12-30', '2026-12-31', 2], ['2027-01-01', '2027-01-18', 18]]);
  assert.match(ganttGridBackground(month), /10%/);
});

test('leap day and DST use continuous UTC day cells and retain exact point coordinates at all scales', () => {
  const start = '2024-02-28';
  const day = buildGanttTimeline(start, 34, 'day');
  const week = buildGanttTimeline(start, 34, 'week');
  const month = buildGanttTimeline(start, 34, 'month');
  assert.equal(day.buckets[1].start, '2024-02-29');
  assert.deepEqual(timelineBuckets(month), [
    [start, '2024-02-29', 2], ['2024-03-01', '2024-03-31', 31], ['2024-04-01', '2024-04-01', 1],
  ]);
  for (const timeline of [day, week, month]) {
    const actual = ganttDatePosition(timeline, '2024-03-31');
    assert.equal(actual, 32.5 / 34 * 100);
    assert.equal(ganttDatePosition(timeline, '2024-04-02'), null);
    assert.deepEqual(ganttBarPosition(timeline, '', '2024-03-31'), { left: actual, point: true });
    assert.deepEqual(ganttBarPosition(timeline, '2024-03-30', '2024-03-31'), { left: 31 / 34 * 100, width: 2 / 34 * 100 });
  }
});

test('bar clipping preserves known dates, does not invent a start or finish, and omits invalid dates', () => {
  const timeline = buildGanttTimeline('2026-10-01', 20, 'week');
  assert.deepEqual(ganttBarPosition(timeline, '2026-09-15', '2026-10-05'), { left: 0, width: 25 });
  assert.deepEqual(ganttBarPosition(timeline, '2026-10-16', '2026-10-24'), { left: 75, width: 25 });
  assert.deepEqual(ganttBarPosition(timeline, '', '2026-10-20'), { left: 97.5, point: true });
  assert.deepEqual(ganttBarPosition(timeline, '2026-10-01', ''), { left: 2.5, point: true });
  assert.equal(ganttBarPosition(timeline, '', ''), null);
  assert.equal(ganttBarPosition(timeline, '2026-09-30', '2026-09-30'), null);
  assert.equal(ganttBarPosition(timeline, '2026-10-21', '2026-10-21'), null);
  assert.equal(ganttBarPosition(timeline, '2026-10-10', '2026-10-09'), null);
  assert.equal(ganttDatePosition(timeline, '2026-09-31'), null);
});

test('Gantt window finds a target only among valid plans fully outside the visible range', () => {
  const timeline = buildGanttTimeline('2026-10-01', 20, 'week');
  const rows = [
    { planned_start: '2026-11-01', planned_finish: '2026-11-10' },
    { planned_finish: '2026-09-28' },
    { planned_start: '2026-09-15', planned_finish: '2026-09-18' },
    { planned_start: '2026-09-12', planned_finish: timeline.start },
    { planned_finish: timeline.end },
    { planned_start: timeline.end, planned_finish: '2026-11-07' },
    { planned_start: '2026-10-20', planned_finish: '2026-10-10' },
    { planned_start: '2026-09-31', planned_finish: '2026-10-02' },
    {},
  ];
  const before = structuredClone(rows);
  assert.deepEqual(ganttWindowCoverage(timeline, rows), {
    before: 2, after: 1, inWindow: 3, undated: 3, firstOutside: '2026-09-15',
  });
  assert.deepEqual(ganttWindowCoverage(timeline, rows.slice(3)), {
    before: 0, after: 0, inWindow: 3, undated: 3, firstOutside: null,
  });
  const later = ganttWindowCoverage(timeline, rows.slice(0, 1));
  assert.equal(later.firstOutside, '2026-11-01');
  assert.equal(ganttWindowCoverage(buildGanttTimeline(later.firstOutside, timeline.days, 'week'), rows.slice(0, 1)).inWindow, 1);
  assert.deepEqual(rows, before);
});

test('depth presets follow real parents and retain manual folds when switched back', () => {
  const tasks = [
    { task_id: 'A', parent_id: null, node_type: '大节点', wbs: '1' },
    { task_id: 'A1', parent_id: 'A', node_type: '小节点', wbs: '5.1.7' },
    { task_id: 'A2', parent_id: 'A1', node_type: '小节点', wbs: '3' },
    { task_id: 'A3', parent_id: 'A2', node_type: '实施动作', wbs: '2' },
    { task_id: 'B', parent_id: null, node_type: '大节点', wbs: '1.9' },
    { task_id: 'B1', parent_id: 'B', node_type: '实施动作', wbs: '4' },
  ];
  const before = structuredClone(tasks);
  const collapsed = new Set(['A2']);
  const completed = new Set(['A', 'A3', 'B1']);
  const source = filterCompletedPlanRows(tasks, completed, tasks).rows;
  const ids = rows => rows.map(t => t.task_id);
  const root = ganttVisibleRows(source, 1, collapsed);
  assert.deepEqual(ids(root.rows), ['A', 'B']);
  assert.equal(root.branches.size, 0);
  const two = ganttVisibleRows(source, 2, collapsed);
  assert.deepEqual(ids(two.rows), ['A', 'A1', 'B']);
  assert.deepEqual([...two.branches], ['A']);
  assert.deepEqual(ids(ganttVisibleRows(source, Infinity, collapsed).rows), ['A', 'A1', 'A2', 'B']);
  assert.deepEqual(ids(ganttVisibleRows(tasks, Infinity, collapsed).rows), ['A', 'A1', 'A2', 'B', 'B1']);
  assert.deepEqual([...collapsed], ['A2']);
  assert.deepEqual(tasks, before);
});
