import { projectBusinessDay } from "./project-time.mjs";
import { taskState, leafTasks, blocks } from './domain.mjs';
import { percentProgress, describePercentProgress } from "./percent-progress.mjs";
import { currentTaskFinish, currentTaskStatus } from './progress-impact.mjs';
import { activeTask, quantityState, validDate } from '../data-model/engineering/rules.mjs';
import { exportText, exportMessage, exportStatus, exportUnit } from './gantt-export-locale.mjs';

const DAY = 86400000;
const stamp = value => Date.parse(value + 'T00:00:00Z');
const iso = value => new Date(value).toISOString().slice(0, 10);
const plus = (value, days) => iso(stamp(value) + days * DAY);
const fieldDate = (value, label) => {
  if (value === undefined || value === null || value === '') return null;
  if (!validDate(value)) throw Error(`${label}不是有效日期，请先核对项目排期`);
  return value;
};

// The export view follows real parent identities. It does not normalize or edit
// WBS, applicability, source records, execution events or the current plan.
function planIndex(data) {
  if (!Array.isArray(data?.tasks)) throw Error('项目计划数据不可用');
  const byId = new Map(), children = new Map();
  data.tasks.forEach((task, index) => {
    if (!task?.task_id || byId.has(task.task_id)) throw Error('计划节点ID缺失或重复');
    byId.set(task.task_id, { task, index });
    const parent = task.parent_id || null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(task);
  });
  for (const task of data.tasks)
    if (task.parent_id && !byId.has(task.parent_id)) throw Error('计划节点的上级不存在');
  const compare = (a, b) => (a.sort_order ?? Infinity) - (b.sort_order ?? Infinity) ||
    String(a.wbs || '').localeCompare(String(b.wbs || ''), 'en', { numeric: true }) ||
    byId.get(a.task_id).index - byId.get(b.task_id).index;
  for (const siblings of children.values()) siblings.sort(compare);
  const ordered = [], depths = new Map(), enabled = new Set();
  const stack = [...(children.get(null) || [])].reverse().map(task => ({ task, depth: 0, parentEnabled: true }));
  while (stack.length) {
    const { task, depth, parentEnabled } = stack.pop();
    ordered.push(task); depths.set(task.task_id, depth);
    const isEnabled = parentEnabled && activeTask(task);
    if (isEnabled) enabled.add(task.task_id);
    const own = children.get(task.task_id) || [];
    for (let i = own.length - 1; i >= 0; i--)
      stack.push({ task: own[i], depth: depth + 1, parentEnabled: isEnabled });
  }
  if (ordered.length !== data.tasks.length) throw Error('计划节点存在父子循环');
  return { byId, children, ordered, depths, enabled };
}

export function activeExportTasks(data) {
  const index = planIndex(data);
  return index.ordered.filter(task => index.enabled.has(task.task_id));
}

function checkedSelection(index, ids) {
  if (!Array.isArray(ids)) throw Error('请使用明确的条目选择列表');
  const selected = new Set(ids);
  for (const id of selected)
    if (!index.enabled.has(id)) throw Error('所选条目不存在或已停用，请重新核对导出范围');
  return selected;
}

export function selectExportBranch(data, selectedIds, id, checked) {
  const index = planIndex(data), selected = checkedSelection(index, selectedIds);
  if (!index.enabled.has(id)) throw Error('所选节点不存在或已停用');
  const stack = [id];
  while (stack.length) {
    const current = stack.pop();
    if (!index.enabled.has(current)) continue;
    if (checked) selected.add(current); else selected.delete(current);
    for (const child of index.children.get(current) || []) stack.push(child.task_id);
  }
  return index.ordered.filter(task => selected.has(task.task_id)).map(task => task.task_id);
}

function timeline(start, end, requested) {
  const length = Math.round((stamp(end) - stamp(start)) / DAY) + 1;
  const granularity = requested === 'auto' ? length <= 45 ? 'day' : length <= 730 ? 'week' : 'month' : requested;
  if (!['day', 'week', 'month'].includes(granularity)) throw Error('请选择按日、按周或按月的时间轴');
  const buckets = [];
  for (let current = start; current <= end;) {
    let next;
    if (granularity === 'day') next = plus(current, 1);
    else if (granularity === 'week') next = plus(current, 7);
    else {
      const date = new Date(stamp(current));
      next = iso(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
    }
    const finish = [plus(next, -1), end].sort()[0];
    const label = granularity === 'day' ? current.slice(5).replace('-', '/') :
      granularity === 'month' ? current.slice(0, 7) : `${current.slice(5).replace('-', '/')}–${finish.slice(5).replace('-', '/')}`;
    buckets.push({ start: current, end: finish, label });
    if (buckets.length > 120) throw Error('时间轴最多120列，请缩小时间范围或改为按周、按月导出');
    current = next;
  }
  return { granularity, buckets };
}

function progressFor(task, state, data, stats, language) {
  const t = exportText(language);
  if (state.group) {
    const { total, completed, held } = stats.get(task.task_id);
    return { progress: total ? completed / total : null,
      progressLabel: total ? `${completed}/${total} ${t.actions}${held ? t.withPendingReview : ''}` : t.noActiveActions };
  }
  if (state.status === '待复核') return { progress: null, progressLabel: t.pendingReview };
  const registered = percentProgress(data, task)?.event;
  if (registered) {
    const { ratio, label } = describePercentProgress(registered, language);
    return { progress: ratio, progressLabel: label };
  }
  if (task.measure === '数量') {
    try {
      const result = quantityState(task, data.quantities || [], data.tests || []);
      if (!Number.isFinite(result.ratio) || result.ratio < 0 || result.ratio > 1)
        throw Error('确认量超出有效目标，请先核对执行记录');
      return { progress: result.ratio, progressLabel: `${result.completed}/${result.planned}${task.unit ? ' ' + exportUnit(language, task.unit) : ''}` };
    } catch (error) {
      throw Error(`“${task.name || task.wbs || '所选任务'}”的完成数量不可用：${error.message}`);
    }
  }
  if (currentTaskFinish(task, data)) return { progress: 1, progressLabel: t.completed };
  if (state.status === '未开始') return { progress: 0, progressLabel: t.notStarted };
  return { progress: null, progressLabel: state.status === '已完成' ? t.unconfirmedFinish : exportStatus(language, state.status) || t.unknown };
}

export function buildGanttExport(data, {
  selectedIds = [], includeAncestors = true, includeActual = true,
  includeBaseline = false, includeOwner = false, includeStatus = true,
  includeProgress = true, granularity = 'auto', start = '', end = '', title = '',
  language = 'zh', nameOverrides = {},
} = {}) {
  const now = new Date();
  const asOf = projectBusinessDay(data, now);
  const text = exportText(language);
  if (!nameOverrides || typeof nameOverrides !== 'object' || Array.isArray(nameOverrides)) throw Error('导出名称须为节点ID与名称的对应表');
  const index = planIndex(data), selected = checkedSelection(index, selectedIds);
  if (!selected.size) throw Error('请先选择需要导出的计划条目');
  const included = new Set(selected);
  if (includeAncestors)
    for (const id of selected) {
      let parent = index.byId.get(id).task.parent_id;
      while (parent) { included.add(parent); parent = index.byId.get(parent).task.parent_id; }
    }

  // Summary counts are computed on the complete source plan, never on the
  // selected subset. A hardware unit and a test unit are not summed together.
  const executable = new Set(leafTasks(data).filter(t => index.enabled.has(t.task_id)).map(t => t.task_id));
  const stats = new Map(index.ordered.map(t => [t.task_id, { total: 0, completed: 0, held: 0 }]));
  for (let i = index.ordered.length - 1; i >= 0; i--) {
    const task = index.ordered[i], own = stats.get(task.task_id);
    if (!index.enabled.has(task.task_id)) continue;
    if (executable.has(task.task_id)) {
      own.total = 1;
      own.completed = currentTaskFinish(task, data) ? 1 : 0;
      own.held = currentTaskStatus(task, data) === '待复核' ? 1 : 0;
    }
    if (task.parent_id) {
      const parent = stats.get(task.parent_id);
      parent.total += own.total; parent.completed += own.completed; parent.held += own.held;
    }
  }

  const baseline = new Map((data.baseline || []).map(t => [t.task_id, t]));
  const blockedTasks = new Set(blocks(data).filter(link => link.target_type === 'tasks').map(link => link.target_id));
  const rows = index.ordered.filter(task => included.has(task.task_id)).map(task => {
    const contextOnly = !selected.has(task.task_id);
    const state = contextOnly ? null : taskState(task, data);
    const plannedStart = contextOnly ? null : fieldDate(task.planned_start, `“${task.name}”计划开始`);
    const plannedFinish = contextOnly ? null : fieldDate(task.planned_finish, `“${task.name}”计划完成`);
    if (!contextOnly && !plannedFinish) throw Error(`“${task.name}”缺少计划完成日期，请先核对排期`);
    if (plannedStart && plannedStart > plannedFinish) throw Error(`“${task.name}”计划起止日期倒置`);
    const actualStart = !contextOnly && includeActual ? fieldDate(state.start, `“${task.name}”实际开始`) : null;
    // An unfinished bar can extend to asOf when rendered, but its actual finish
    // field remains empty: the export must not manufacture a completion date.
    const actualFinish = !contextOnly && includeActual ? fieldDate(state.recordedFinish || state.finish, `“${task.name}”实际完成`) : null;
    if (actualStart && actualFinish && actualStart > actualFinish) throw Error(`“${task.name}”实际起止日期倒置`);
    const old = baseline.get(task.task_id);
    const baselineStart = !contextOnly && includeBaseline ? fieldDate(old?.planned_start, `“${task.name}”基线开始`) : null;
    const baselineFinish = !contextOnly && includeBaseline ? fieldDate(old?.planned_finish, `“${task.name}”基线完成`) : null;
    if (baselineStart && baselineFinish && baselineStart > baselineFinish) throw Error(`“${task.name}”基线起止日期倒置`);
    const progress = !contextOnly && includeProgress ? progressFor(task, state, data, stats, language) : { progress: null, progressLabel: '' };
    const override = Object.hasOwn(nameOverrides, task.task_id) && typeof nameOverrides[task.task_id] === 'string' ? nameOverrides[task.task_id].trim() : '';
    return {
      id: task.task_id, wbs: String(task.wbs || ''), name: override || String(task.name || text.unnamed),
      depth: index.depths.get(task.task_id), contextOnly,
      group: contextOnly || state.group,
      owner: !contextOnly && includeOwner ? String(task.owner_name || '') : '',
      plannedStart, plannedFinish, actualStart, actualFinish, baselineStart, baselineFinish,
      status: !contextOnly && includeStatus
        ? [state.status, ...(blockedTasks.has(task.task_id) ? ['受阻'] : [])].map(status => exportStatus(language, status)).join(' · ')
        : '',
      ...progress,
    };
  });

  const boundaries = rows.flatMap(row => row.contextOnly ? [] : [
    row.plannedStart || row.plannedFinish, row.plannedFinish,
    row.actualStart, row.actualFinish,
    row.actualStart && !row.actualFinish ? asOf : null,
    row.baselineStart || row.baselineFinish, row.baselineFinish,
  ]).filter(Boolean).sort();
  const rangeStart = start ? fieldDate(start, '导出开始') : boundaries[0];
  const rangeEnd = end ? fieldDate(end, '导出结束') : boundaries.at(-1);
  if (!rangeStart || !rangeEnd || rangeStart > rangeEnd) throw Error('导出时间范围无效，请填写开始不晚于结束的日期');
  const result = timeline(rangeStart, rangeEnd, granularity);
  const contextCount = rows.length - selected.size;
  const outside = rows.filter(row => !row.contextOnly && ((row.plannedStart || row.plannedFinish) < rangeStart || row.plannedFinish > rangeEnd));
  const notes = [
    text.snapshotNote,
    exportMessage(language, 'businessDateNote', { asOf }),
    text.progressSnapshotNote,
    text.appRulesNote,
    text.summaryProgressNote,
    text.progressRulesNote,
  ];
  if (contextCount) notes.push(exportMessage(language, 'contextOnlyNote', { count: contextCount }));
  if (includeActual) notes.push(exportMessage(language, 'actualNote', { asOf }));
  if (outside.length) notes.push(exportMessage(language, 'partialWindowNote', { count: outside.length }));
  const projectName = String(data.project?.name || text.project);
  return {
    title: String(title || '').trim() || `${projectName} · ${text.ganttTitle}`,
    projectName, planVersion: data.project?.current_plan_version ?? null, language,
    asOf, generatedAt: now.toISOString(), range: { start: rangeStart, end: rangeEnd },
    ...result, columns: { includeOwner: !!includeOwner, includeStatus: !!includeStatus, includeProgress: !!includeProgress },
    includeActual: !!includeActual, includeBaseline: !!includeBaseline, rows, notes,
    selectedCount: selected.size, contextCount,
  };
}
