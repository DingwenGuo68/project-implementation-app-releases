import { activeTask, validDate } from '../data-model/engineering/rules.mjs';
import { collapsePlanToDepth, planBranches, visiblePlanRows } from './plan-view.mjs';

const DAY = 86400000;
const stamp = date => Date.parse(`${date}T00:00:00Z`);
const dayName = ['日', '一', '二', '三', '四', '五', '六'];
const shortDate = date => date.slice(5).replace('-', '/');

export function addGanttDays(date, amount) {
  return new Date(stamp(date) + amount * DAY).toISOString().slice(0, 10);
}

export const GANTT_WINDOW_DAYS = [7, 14, 20, 30, 60, 90, 180, 365, 730, 1460];

export function ganttScaleForDays(days) {
  if (days <= 21) return 'day';
  if (days <= 105) return 'week';
  if (days <= 450) return 'month';
  return days <= 1460 ? 'quarter' : 'year';
}

export function ganttFitWindow(tasks, milestones = []) {
  let start, end;
  function include(first, last) {
    if (!validDate(first) || !validDate(last) || first > last) return;
    if (!start || first < start) start = first;
    if (!end || last > end) end = last;
  }
  for (const t of tasks) include(t.planned_start || t.planned_finish, t.planned_finish || t.planned_start);
  for (const m of milestones)
    if (m.status !== '已取消') include(m.planned_date, m.planned_date);
  if (!start) return null;
  const days = (stamp(end) - stamp(start)) / DAY + 1;
  return { start, days, scale: ganttScaleForDays(days) };
}

export function ganttDraggedDates(item, part, days) {
  if (part === 'milestone') return { planned_date: addGanttDays(item.planned_date, days) };
  const { planned_start, planned_finish } = item;
  const nextStart = planned_start ? addGanttDays(planned_start, days) : planned_start;
  const nextFinish = addGanttDays(planned_finish, days);
  if (part === 'start')
    return { planned_start: nextStart > planned_finish ? planned_finish : nextStart, planned_finish };
  if (part === 'finish')
    return { planned_start, planned_finish: nextFinish < planned_start ? planned_start : nextFinish };
  return { planned_start: nextStart, planned_finish: nextFinish };
}

export function ganttAlignmentCandidates(item, part, visible, tasksById, timeline) {
  const parentsOf = task => {
    const ids = new Set([task.task_id]);
    let parent = task.parent_id;
    while (parent && !ids.has(parent)) {
      ids.add(parent);
      parent = tasksById.get(parent)?.parent_id;
    }
    return ids;
  };
  const ownBranch = parentsOf(item);
  const children = [...tasksById.values()].filter(t => t.parent_id === item.task_id && activeTask(t));
  const firstChild = children.map(t => t.planned_start || t.planned_finish).filter(validDate).sort()[0];
  const lastChild = children.map(t => t.planned_finish).filter(validDate).sort().at(-1);
  const dayAfterWindow = addGanttDays(timeline.end, 1);
  const origin = stamp(timeline.start);
  const candidates = [];
  function add(target, key, date, boundary, direction) {
    if (!validDate(item[key]) || boundary < timeline.start || boundary > dayAfterWindow) return;
    const delta = (stamp(date) - stamp(item[key])) / DAY;
    const dates = ganttDraggedDates(item, part, delta);
    if (dates[key] !== date) return;
    if (key === 'planned_start' && firstChild && date > firstChild) return;
    if (key === 'planned_finish' && lastChild && date < lastChild) return;
    candidates.push({
      delta, dates, date, direction, task: [target.wbs, target.name].filter(Boolean).join(' '),
      position: (stamp(boundary) - origin) / DAY / timeline.days * 100,
    });
  }
  for (const row of visible) {
    if (!activeTask(row) || ownBranch.has(row.task_id) || parentsOf(row).has(item.task_id)) continue;
    const { planned_start: start, planned_finish: finish } = row;
    if (!validDate(finish) || (start && (!validDate(start) || start > finish)) || !ganttBarPosition(timeline, start, finish)) continue;
    if (part !== 'finish' && validDate(item.planned_start)) {
      const next = addGanttDays(finish, 1);
      add(row, 'planned_start', next, next, 'after');
    }
    if (part !== 'start' && validDate(start))
      add(row, 'planned_finish', addGanttDays(start, -1), start, 'before');
    // Line up with the other bar's edges: start together, or finish together.
    if (part !== 'finish' && validDate(item.planned_start) && validDate(start))
      add(row, 'planned_start', start, start, 'start');
    if (part !== 'start') add(row, 'planned_finish', finish, addGanttDays(finish, 1), 'finish');
  }
  return candidates;
}

export function nearestGanttAlignment(candidates, dayOffset, daysPerPixel, tolerance = 9) {
  let best = null, distance = tolerance;
  for (const candidate of candidates) {
    const pixels = Math.abs(candidate.delta - dayOffset) / daysPerPixel;
    if (pixels > tolerance || (best && pixels >= distance)) continue;
    best = candidate;
    distance = pixels;
  }
  return best;
}

export function ganttVisibleRows(tasks, depth, collapsed) {
  const withinDepth = depth === Infinity ? tasks : visiblePlanRows(tasks, collapsePlanToDepth(tasks, depth));
  return { rows: visiblePlanRows(withinDepth, collapsed), branches: planBranches(withinDepth) };
}

export function buildGanttTimeline(start, days, scale) {
  if (!validDate(start) || !Number.isInteger(days) || days < 1) throw Error('甘特时间窗口无效');
  if (!['day', 'week', 'month', 'quarter', 'year'].includes(scale)) throw Error('甘特时间尺度无效');
  const buckets = [];
  for (let offset = 0; offset < days;) {
    const first = addGanttDays(start, offset);
    const date = new Date(stamp(first));
    const weekday = date.getUTCDay();
    let length = 1;
    if (scale === 'week') length = 7 - (weekday + 6) % 7;
    if (['month', 'quarter', 'year'].includes(scale)) {
      const boundary = new Date(date);
      const step = { month: 1, quarter: 3, year: 12 }[scale];
      boundary.setUTCMonth((Math.floor(date.getUTCMonth() / step) + 1) * step, 1);
      length = (boundary - date) / DAY;
    }
    length = Math.min(length, days - offset);
    const last = addGanttDays(first, length - 1);
    buckets.push({
      start: first,
      end: last,
      days: length,
      label: scale === 'year' ? first.slice(0, 4)
        : scale === 'quarter' ? `${first.slice(0, 4)} Q${Math.floor(date.getUTCMonth() / 3) + 1}`
        : scale === 'month' ? first.slice(0, 7) : shortDate(first),
      detail: scale === 'week' ? `至 ${shortDate(last)}` : scale === 'day' ? dayName[weekday] : '',
      weekend: scale === 'day' && (weekday === 0 || weekday === 6),
    });
    offset += length;
  }
  return { start, end: buckets.at(-1).end, days, buckets };
}

export function ganttDatePosition(timeline, date) {
  if (!validDate(date)) return null;
  const offset = (stamp(date) - stamp(timeline.start)) / DAY;
  return offset >= 0 && offset < timeline.days ? (offset + 0.5) / timeline.days * 100 : null;
}

export function ganttBarPosition(timeline, start, finish) {
  if (!start || !finish) {
    const left = ganttDatePosition(timeline, start || finish);
    return left === null ? null : { left, point: true };
  }
  if (!validDate(start) || !validDate(finish)) return null;
  const origin = stamp(timeline.start);
  const from = (stamp(start) - origin) / DAY;
  const to = (stamp(finish) - origin) / DAY;
  if (to < from || to < 0 || from >= timeline.days) return null;
  const first = Math.max(0, from);
  const last = Math.min(timeline.days, to + 1);
  return { left: first / timeline.days * 100, width: (last - first) / timeline.days * 100 };
}

export function ganttWindowCoverage(timeline, rows) {
  const coverage = { before: 0, after: 0, inWindow: 0, undated: 0, firstOutside: null };
  for (const { planned_start, planned_finish } of rows) {
    const first = planned_start || planned_finish;
    const last = planned_finish || planned_start;
    if (!validDate(first) || !validDate(last) || last < first) {
      coverage.undated++;
      continue;
    }
    if (last < timeline.start) coverage.before++;
    else if (first > timeline.end) coverage.after++;
    else {
      coverage.inWindow++;
      continue;
    }
    if (!coverage.firstOutside || first < coverage.firstOutside) coverage.firstOutside = first;
  }
  return coverage;
}

export function ganttGridBackground({ days, buckets }) {
  if (buckets.length < 2) return 'none';
  if (buckets.every(bucket => bucket.days === buckets[0].days)) {
    const at = `${100 / buckets.length}%`;
    return `repeating-linear-gradient(to right, transparent 0, transparent calc(${at} - 1px), #eceff5 calc(${at} - 1px), #eceff5 ${at})`;
  }
  let offset = 0;
  const borders = buckets.slice(0, -1).map(bucket => {
    offset += bucket.days;
    const at = `${offset / days * 100}%`;
    const edge = `calc(${at} - 1px)`;
    return `transparent ${edge}, #eceff5 ${edge}, #eceff5 ${at}, transparent ${at}`;
  });
  return `linear-gradient(to right, transparent 0%, ${borders.join(', ')})`;
}
