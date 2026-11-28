// In the task form the actual dates follow the plan by default, so marking a task as started or done
// needs no date typing; the operator only corrects the dates that differ. Dates never pass the
// project's business day (the save check refuses future actual dates).
const valid = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const notAfter = (date, today) => (valid(today) && date > today ? today : date);

export function withActualDefaults(task, today) {
  const status = task.status;
  if (status !== '进行中' && status !== '已完成') return task;
  const out = { ...task };
  if (!valid(out.actual_start) && valid(out.planned_start)) out.actual_start = notAfter(out.planned_start, today);
  if (status === '已完成' && !valid(out.actual_finish)) {
    const finish = valid(out.planned_finish) ? notAfter(out.planned_finish, today) : valid(today) ? today : null;
    if (finish) out.actual_finish = valid(out.actual_start) && finish < out.actual_start ? out.actual_start : finish;
  }
  if (!valid(out.actual_start) && valid(out.actual_finish)) out.actual_start = out.actual_finish;
  return out;
}
