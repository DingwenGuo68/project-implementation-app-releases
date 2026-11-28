import { leafTasks } from './domain.mjs';
import { currentTaskFinish } from './progress-impact.mjs';
import { planRoots, rootOf } from './project-config.mjs';
import { validDate } from '../data-model/engineering/rules.mjs';

export const dayNumber = value => Date.parse(value + 'T00:00:00Z') / 86400000;

// Per major node: planned window, actual window (first actual start to last finish, or to the
// business day while unfinished) and the cumulative counts that the snapshot already froze.
export function nodeGanttRows(data, snap) {
  const day = snap.date;
  const leaves = leafTasks(data);
  const counts = new Map((snap.nodes || []).map(node => [node.node_id, node]));
  return planRoots(data).map(root => {
    const own = leaves.filter(task => rootOf(data, task)?.task_id === root.task_id);
    const finishes = own.map(task => currentTaskFinish(task, data, day)).filter(validDate).sort();
    const starts = own.map(task => task.actual_start).filter(validDate).sort();
    const done = own.length > 0 && finishes.length === own.length;
    const actualStart = starts[0] || null;
    return {
      id: root.task_id,
      wbs: root.wbs,
      name: root.name,
      plannedStart: validDate(root.planned_start) ? root.planned_start : null,
      plannedFinish: validDate(root.planned_finish) ? root.planned_finish : null,
      actualStart,
      actualEnd: actualStart ? (done ? finishes.at(-1) : day) : null,
      done,
      planned: counts.get(root.task_id)?.planned ?? null,
      completed: counts.get(root.task_id)?.completed ?? null,
      leafCount: own.length,
      // Delay: tasks due by today but not done, and days past the node's planned finish while unfinished.
      behind: Math.max(0, (counts.get(root.task_id)?.planned ?? 0) - (counts.get(root.task_id)?.completed ?? 0)),
      overdueDays: !done && validDate(root.planned_finish) && root.planned_finish < day ? dayNumber(day) - dayNumber(root.planned_finish) : 0,
    };
  });
}

// Shared time axis for all rows, in calendar days, so bars line up across nodes.
export function ganttAxis(rows, day) {
  const dates = rows.flatMap(row => [row.plannedStart, row.plannedFinish, row.actualStart, row.actualEnd])
    .concat(day).filter(validDate).sort();
  const first = dayNumber(dates[0]);
  const span = Math.max(1, dayNumber(dates.at(-1)) - first);
  const at = value => (dayNumber(value) - first) / span * 100;
  const bar = (start, end) => start && end && validDate(start) && validDate(end)
    ? { left: at(start), width: Math.max(0.6, at(end) - at(start)) } : null;
  return { first: dates[0], last: dates.at(-1), today: at(day), bar };
}
