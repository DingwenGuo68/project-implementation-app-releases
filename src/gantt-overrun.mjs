// Where a task runs past its planned finish: still open after the deadline,
// or completed later than planned. Days are calendar days past planned_finish.
const DAY = 86400000;
const stamp = date => Date.parse(`${date}T00:00:00Z`);
const valid = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(stamp(date));
const next = date => new Date(stamp(date) + DAY).toISOString().slice(0, 10);

export function ganttOverrun(task, state, today) {
  const due = task?.planned_finish;
  if (!valid(due) || !valid(today) || !state) return null;
  if (state.status === '已完成') {
    const end = state.recordedFinish || state.finish;
    if (!valid(end) || end <= due) return null;
    return { kind: 'late', days: Math.round((stamp(end) - stamp(due)) / DAY), from: next(due), to: end };
  }
  if (today <= due) return null;
  return { kind: 'overdue', days: Math.round((stamp(today) - stamp(due)) / DAY), from: next(due), to: today, started: !!state.start };
}

export const overrunText = o => o.kind === 'late' ? `延期 ${o.days} 天完成` : `超期 ${o.days} 天`;
