import { isDirectRoot } from '../data-model/engineering/rules.mjs';

// View-only state: folding never changes the task tree, applicability or metrics.
export function planBranches(tasks) {
  const ids = new Set(tasks.map(t => t.task_id));
  return new Set(tasks.filter(t => ids.has(t.parent_id)).map(t => t.parent_id));
}

// Completion filtering only changes leaf visibility. Summary rows keep their
// context even when their children are filtered or no longer applicable.
export function filterCompletedPlanRows(tasks, completedIds = new Set(), allTasks = tasks) {
  const parents = new Set(allTasks.map(t => t.parent_id).filter(Boolean));
  const rows = tasks.filter(t => !completedIds.has(t.task_id) ||
    (t.node_type === '大节点' && !isDirectRoot(t)) || parents.has(t.task_id));
  return { rows, hiddenCount: tasks.length - rows.length };
}

export function collapsePlanToDepth(tasks, depth = Infinity) {
  const branches = planBranches(tasks), byId = new Map(tasks.map(t => [t.task_id, t]));
  const level = t => {
    let n = 1, p = t.parent_id; const seen = new Set([t.task_id]);
    while (p && byId.has(p) && !seen.has(p)) { seen.add(p); n++; p = byId.get(p).parent_id; }
    return n;
  };
  return new Set(tasks.filter(t => branches.has(t.task_id) && level(t) >= depth).map(t => t.task_id));
}

export function visiblePlanRows(tasks, collapsed = new Set()) {
  const byId = new Map(tasks.map(t => [t.task_id, t]));
  return tasks.filter(t => {
    let p = t.parent_id; const seen = new Set([t.task_id]);
    while (p && byId.has(p) && !seen.has(p)) {
      if (collapsed.has(p)) return false;
      seen.add(p); p = byId.get(p).parent_id;
    }
    return true;
  });
}

export function expandPlanPath(tasks, collapsed, id) {
  const next = new Set(collapsed), byId = new Map(tasks.map(t => [t.task_id, t]));
  const seen = new Set();
  while (id && byId.has(id) && !seen.has(id)) { seen.add(id); next.delete(id); id = byId.get(id).parent_id; }
  return next;
}
