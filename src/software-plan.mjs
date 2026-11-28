import reference from '../data-model/reference/plan-template.json' with { type: 'json' };
import { uid } from './data.mjs';
import { reindexPlan } from './project-config.mjs';
import { activeTask, validDate, validatePlan } from '../data-model/engineering/rules.mjs';

// This is an explicit correction for known reference actions, never a name-based
// automatic migration of user-created tasks or PM changes to their main parent.
const GROUPS = [
  { key: 'rcs', reference_key: '7.7.1', name: 'RCS软件部署', aliases: ['RCS软件部署', 'RCS-2000软件部署', 'RCS-2000部署'] },
  { key: 'wms', reference_key: '7.7.2', name: 'WMS软件部署（iWMS）', aliases: ['WMS软件部署（iWMS）', 'iWMS软件部署', 'WMS软件部署', 'iWMS部署'] },
].map(group => ({ ...group, library_ids: new Set(reference.actions.filter(a => a.parent === group.reference_key).map(a => a.key)) }));

const referenceSoftwareParent = task => task.node_type === '小节点' &&
  (/(?:^|；)参考项 7\.7(?:；|$)/.test(task.notes || '') ||
    task.wbs === '7.7' && task.name === '软件安装' && task.major_no === 7);
const calendarFor = data => ({ exceptions: Object.fromEntries((data.calendar || []).map(r => [r.date, r.is_workday === '是'])) });

export function previewSoftwareHierarchy(data) {
  const groups = [];
  for (const parent of data.tasks.filter(t => referenceSoftwareParent(t) && activeTask(t))) {
    for (const definition of GROUPS) {
      const actions = data.tasks.filter(t => t.parent_id === parent.task_id &&
        t.node_type === '实施动作' && definition.library_ids.has(t.library_id));
      if (!actions.length) continue;
      const conflict = data.tasks.find(t => t.parent_id === parent.task_id && t.node_type !== '实施动作' && definition.aliases.includes(t.name));
      if (conflict) throw Error(`${parent.name}下已有“${conflict.name}”节点，请在编辑中核对归属后再修正，避免合并PM自定义工作`);
      if (parent.measure === '数量' || parent.actual_start || parent.actual_finish ||
        (data.quantities || []).some(e => e.task_id === parent.task_id))
        throw Error(`“${parent.name}”已有自身执行事实或数量目标，请先核对该节点，不能直接插入汇总层级`);
      const active = actions.filter(activeTask);
      // Removed work still belongs to the project history. Keep its valid dates
      // inside the parent's window recoverable; do not broaden the parent for
      // historical rows that were already outside that window or have bad dates.
      const dated = actions.filter(t => {
        if (activeTask(t)) return true;
        const begin = t.planned_start || t.planned_finish, end = t.planned_finish;
        return validDate(begin) && validDate(end) && begin <= end &&
          (!parent.planned_start || begin >= parent.planned_start) && end <= parent.planned_finish;
      });
      const starts = dated.map(t => t.planned_start || t.planned_finish).filter(validDate).sort();
      const finishes = dated.map(t => t.planned_finish).filter(validDate).sort();
      const planned_start = starts[0] || parent.planned_start || parent.planned_finish;
      const planned_finish = finishes.at(-1) || parent.planned_finish;
      if (!validDate(planned_start) || !validDate(planned_finish) || planned_start > planned_finish ||
        parent.planned_start && planned_start < parent.planned_start || planned_finish > parent.planned_finish)
        throw Error(`“${definition.name}”的动作日期超出“${parent.name}”计划窗口，请先核对排期`);
      groups.push({ key: definition.key, parent_id: parent.task_id, parent_name: parent.name,
        name: definition.name, action_ids: actions.map(t => t.task_id), action_count: actions.length,
        active_count: active.length, removed_count: actions.length - active.length, planned_start, planned_finish });
    }
  }
  if (groups.length) validatePlan(data.tasks, data.links || [], data.milestones || [], calendarFor(data));
  return { groups, actionCount: groups.reduce((n, g) => n + g.action_count, 0), newGroupCount: groups.length };
}

export function applySoftwareHierarchy(data, { role = '项目经理' } = {}) {
  if (role !== '项目经理') throw Error('软件部署层级由PM确认维护');
  const summary = previewSoftwareHierarchy(data);
  if (!summary.actionCount) return summary;
  const next = structuredClone(data);
  const groupOrder = new Map();
  for (const parent_id of new Set(summary.groups.map(g => g.parent_id))) {
    const siblings = next.tasks.filter(t => t.parent_id === parent_id);
    const first = Math.min(0, ...siblings.map(t => t.sort_order ?? 0));
    const branches = summary.groups.filter(g => g.parent_id === parent_id);
    branches.forEach((g, i) => groupOrder.set(`${parent_id}|${g.key}`, first - branches.length + i));
  }
  for (const group of summary.groups) {
    const parent = next.tasks.find(t => t.task_id === group.parent_id);
    const node = { task_id: uid('TASK'), parent_id: parent.task_id, parent_name: parent.name,
      name: group.name, node_type: '小节点', major_no: parent.major_no,
      sort_order: groupOrder.get(`${parent.task_id}|${group.key}`),
      planned_start: group.planned_start, planned_finish: group.planned_finish,
      status: '未开始', applicability: group.active_count ? '适用' : '不适用', measure: '完成确认',
      owner_name: '', stat_role: '按有效叶子判定',
      notes: `软件部署归类 software.plan.v1；${group.key}；仅归类原参考动作；执行事实仍保存在原task_id` };
    next.tasks.push(node);
    for (const action of next.tasks.filter(t => group.action_ids.includes(t.task_id))) {
      action.parent_id = node.task_id;
      // Dates, title, owners, descriptions, applicability and execution facts stay as entered.
    }
  }
  reindexPlan(next);
  validatePlan(next.tasks, next.links || [], next.milestones || [], calendarFor(next));
  next.project.current_plan_version = (next.project.current_plan_version || 0) + 1;
  // Publish only after every check passed; unrelated arrays keep their identity and contents.
  data.tasks = next.tasks;
  data.project = next.project;
  return summary;
}
