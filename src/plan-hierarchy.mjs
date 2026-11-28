import reference from '../data-model/reference/plan-template.json' with { type: 'json' };
import { uid } from './data.mjs';
import { reindexPlan } from './project-config.mjs';
import { activeTask, validDate, validatePlan } from '../data-model/engineering/rules.mjs';
import { previewSoftwareHierarchy, applySoftwareHierarchy } from './software-plan.mjs';

const definitions = reference.nodes.filter(n => n.hierarchy_group);
// One historical source row used a slash for an applicability note. Match both
// its stable library key and exact old title; never reinterpret PM-created work.
const legacyTitleCompatibility = new Map([['LIB-X493', '通道 / 可选']]);
const normalize = value => String(value || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '');
const calendarFor = data => ({ exceptions: Object.fromEntries((data.calendar || []).map(r => [r.date, r.is_workday === '是'])) });
const aliases = definition => [definition.name, definition.hierarchy_group.prefix,
  ...(definition.hierarchy_group.key === 'rcs' ? ['RCS软件部署', 'RCS-2000软件部署'] : []),
  ...(definition.hierarchy_group.key === 'wms' ? ['iWMS软件部署', 'WMS软件部署'] : [])];
const definitionFor = prefix => definitions.find(d => aliases(d).some(a => normalize(a) === normalize(prefix)));

// Only a spaced separator denotes hierarchy. Slashes inside names such as
// 亮/灭灯 or 货架/围栏 remain part of the leaf name.
const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const knownPrefix = new RegExp(`^(${definitions.flatMap(aliases).sort((a, b) => b.length - a.length).map(escaped).join('|')})\\s*[\/／]\\s*(.+)$`, 'i');
const partsFor = name => {
  const parts = [];
  let rest = String(name || '').trim();
  while (rest) {
    const spaced = /\s+[\/／]\s+/.exec(rest);
    if (spaced) {
      parts.push(rest.slice(0, spaced.index).trim());
      rest = rest.slice(spaced.index + spaced[0].length).trim();
      continue;
    }
    const known = knownPrefix.exec(rest);
    if (known) { parts.push(known[1]); rest = known[2].trim(); continue; }
    parts.push(rest); break;
  }
  return parts;
};
const referenceKey = task => /(?:^|；)参考项 ([^；]+)(?:；|$)/.exec(task.notes || '')?.[1];
const markerFor = task => task.hierarchy_group ||
  definitions.find(d => d.key === referenceKey(task))?.hierarchy_group ||
  (() => {
    const key = /软件部署归类 software\.plan\.v1；(rcs|wms)；/.exec(task.notes || '')?.[1];
    return definitions.find(d => d.hierarchy_group.key === key)?.hierarchy_group;
  })();
const isMarkedAs = (task, prefix) => {
  const marker = markerFor(task), definition = definitionFor(prefix);
  if (!marker) return false;
  return normalize(marker.prefix) === normalize(prefix) ||
    !!definition && marker.key === definition.hierarchy_group.key;
};
const activePath = (tasks, parent) => {
  const seen = new Set();
  while (parent && !seen.has(parent.task_id)) {
    if (!activeTask(parent)) return false;
    seen.add(parent.task_id);
    parent = tasks.find(t => t.task_id === parent.parent_id);
  }
  return !parent;
};
function assertSummary(data, task) {
  if (task.node_type === '实施动作' || task.measure === '数量' || task.actual_start || task.actual_finish ||
    (data.quantities || []).some(e => e.task_id === task.task_id))
    throw Error(`“${task.name}”已有自身执行事实或数量目标，请保留原动作并人工核对汇总层级`);
}
function datesFor(actions, parent) {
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
    throw Error(`分类动作日期超出“${parent.name}”计划窗口，请先核对排期`);
  return { planned_start, planned_finish };
}

function planCorrection(data) {
  const next = structuredClone(data), originals = new Map(data.tasks.map(t => [t.task_id, t]));
  const groups = new Map(), changed = new Set(), renamed = new Set();
  const register = (node, action, created = false) => {
    let group = groups.get(node.task_id);
    if (!group) {
      group = { node, created, action_ids: new Set(), moved: false };
      groups.set(node.task_id, group);
    }
    group.created ||= created;
    group.action_ids.add(action.task_id);
    return group;
  };

  // A PM may already have applied one software branch, or added another known
  // reference step later. Reuse only the marked branch at the original parent.
  // This avoids the legacy helper's deliberate same-name conflict protection
  // rejecting a group that this correction itself created in an earlier run.
  for (const definition of definitions.filter(d => ['rcs', 'wms'].includes(d.hierarchy_group.key))) {
    const knownIds = new Set(reference.actions.filter(a => a.parent === definition.key).map(a => a.key));
    for (const parent of next.tasks.filter(t => t.node_type === '小节点' && activeTask(t) &&
      (referenceKey(t) === definition.hierarchy_group.legacy_parent || t.wbs === '7.7' && t.name === '软件安装' && t.major_no === 7))) {
      if (!activePath(next.tasks, parent)) continue;
      const marked = next.tasks.filter(t => t.parent_id === parent.task_id && t.node_type !== '实施动作' && isMarkedAs(t, definition.hierarchy_group.prefix));
      if (marked.length > 1) throw Error(`“${parent.name}”下存在重复来源分类“${definition.name}”，请人工核对后修正`);
      const node = marked[0];
      if (!node) continue;
      const actions = next.tasks.filter(t => t.parent_id === parent.task_id && t.node_type === '实施动作' && knownIds.has(t.library_id));
      if (!actions.length) continue;
      assertSummary(next, parent); assertSummary(next, node);
      for (const action of actions) {
        if (!activeTask(node) && activeTask(action)) throw Error(`分类“${node.name}”已移除，请先恢复或人工核对归属`);
        action.parent_id = node.task_id;
        register(node, action).moved = true;
        changed.add(action.task_id);
      }
    }
  }

  // Keep the old stable-library correction for v0.4.5. It recognizes only the
  // original software parent; PM-moved and renamed work is never moved back.
  const legacy = previewSoftwareHierarchy(next);
  if (legacy.actionCount) {
    applySoftwareHierarchy(next);
    for (const g of legacy.groups) {
      const action = next.tasks.find(t => t.task_id === g.action_ids[0]);
      const node = next.tasks.find(t => t.task_id === action.parent_id);
      node.hierarchy_group = { ...definitions.find(d => d.hierarchy_group.key === g.key).hierarchy_group };
      for (const id of g.action_ids) {
        const leaf = next.tasks.find(t => t.task_id === id);
        register(node, leaf, true).moved = true;
        changed.add(id);
      }
    }
  }

  for (const action of next.tasks.filter(t => t.node_type === '实施动作')) {
    let parent = next.tasks.find(t => t.task_id === action.parent_id);
    if (!parent || !activePath(next.tasks, parent)) continue;
    const oldName = action.name;
    let structuralName = oldName;
    if (legacyTitleCompatibility.get(action.library_id) === oldName) {
      const origin = reference.actions.find(a => a.key === action.library_id);
      const category = definitions.find(d => d.key === origin?.parent);
      if (category) structuralName = `${category.hierarchy_group.prefix} / ${origin.name}`;
    }
    const parts = partsFor(structuralName);
    if (parts.length < 2) continue;
    if (parts.some(s => !s)) throw Error(`“${action.name}”分类或动作名称为空，请先完善名称`);
    let remaining = parts;
    while (remaining.length > 1) {
      const prefix = remaining[0];
      if (isMarkedAs(parent, prefix)) {
        register(parent, action);
        remaining = remaining.slice(1);
        continue;
      }
      assertSummary(next, parent);
      const definition = definitionFor(prefix);
      const marker = definition ? { ...definition.hierarchy_group } : { key: `custom:${prefix}`, prefix, legacy_parent: '' };
      const siblings = next.tasks.filter(t => t.parent_id === parent.task_id && t.node_type !== '实施动作');
      const matches = siblings.filter(t => isMarkedAs(t, prefix));
      if (matches.length > 1) throw Error(`“${parent.name}”下存在重复来源分类“${prefix}”，请人工核对后修正`);
      let node = matches[0];
      const sameNames = siblings.filter(t => (definition ? aliases(definition) : [prefix]).some(a => normalize(a) === normalize(t.name)));
      if (sameNames.some(t => t !== node))
        throw Error(`“${parent.name}”下已有“${sameNames.find(t => t !== node).name}”节点但来源不匹配，请人工核对，避免合并PM自定义工作`);
      let created = false;
      if (node) {
        if (!activeTask(node) && activeTask(action) && !groups.get(node.task_id)?.created) throw Error(`分类“${node.name}”已移除，请先恢复或人工核对归属`);
        assertSummary(next, node);
      } else {
        node = { task_id: uid('TASK'), parent_id: parent.task_id, parent_name: parent.name,
          name: definition?.name || prefix, node_type: '小节点', major_no: parent.major_no,
          sort_order: action.sort_order ?? next.tasks.filter(t => t.parent_id === parent.task_id).length,
          planned_start: parent.planned_start || parent.planned_finish, planned_finish: parent.planned_finish,
          status: '未开始', applicability: activeTask(action) ? '适用' : '不适用', measure: '完成确认',
          owner_name: '', stat_role: '按有效叶子判定', hierarchy_group: marker,
          notes: `分类层级归类 plan.hierarchy.v1；分类 ${prefix}；执行事实仍保存在原task_id` };
        next.tasks.push(node);
        created = true;
      }
      // A new group may first encounter a removed historical leaf; later active
      // siblings can enable that newly-created group without restoring old work.
      if (groups.get(node.task_id)?.created && activeTask(action)) node.applicability = '适用';
      const group = register(node, action, created);
      group.moved = true;
      parent = node;
      remaining = remaining.slice(1);
    }
    action.parent_id = parent.task_id;
    action.name = remaining[0];
    action.notes = [action.notes, `层级修正原名称：${oldName}`].filter(Boolean).join('；');
    changed.add(action.task_id);
    renamed.add(action.task_id);
  }
  if (!changed.size) return { next, summary: { groups: [], actionCount: 0, newGroupCount: 0, renameCount: 0 } };

  // New groups include recoverable, removed rows that still fit the original
  // parent window. Historical rows outside it retain dates without widening it.
  for (const { node, created, action_ids } of [...groups.values()].reverse()) {
    if (!created) continue;
    const parent = next.tasks.find(t => t.task_id === node.parent_id);
    Object.assign(node, datesFor(next.tasks.filter(t => action_ids.has(t.task_id)), parent));
  }
  reindexPlan(next);
  validatePlan(next.tasks, next.links || [], next.milestones || [], calendarFor(next));
  next.project.current_plan_version = (data.project.current_plan_version || 0) + 1;
  const summary = {
    groups: [...groups.values()].map(({ node, created, action_ids, moved }) => {
      const actions = next.tasks.filter(t => action_ids.has(t.task_id));
      const active_count = actions.filter(activeTask).length;
      return { key: markerFor(node)?.key || node.task_id, parent_id: node.parent_id, parent_name: node.parent_name,
        name: node.name, action_ids: [...action_ids], action_count: actions.length, active_count,
        removed_count: actions.length - active_count, planned_start: node.planned_start, planned_finish: node.planned_finish,
        created, reused: !created, rename_only: !created && !moved,
        samples: actions.slice(0, 3).map(t => ({ task_id: t.task_id, original_name: originals.get(t.task_id)?.name || t.name, name: t.name })) };
    }),
    actionCount: changed.size, newGroupCount: [...groups.values()].filter(g => g.created).length, renameCount: renamed.size,
  };
  return { next, summary };
}

export function previewPlanHierarchy(data) {
  return planCorrection(data).summary;
}
export function applyPlanHierarchy(data, { role = '项目经理' } = {}) {
  if (role !== '项目经理') throw Error('计划分类层级由PM确认维护');
  const { next, summary } = planCorrection(data);
  if (summary.actionCount) {
    data.tasks = next.tasks;
    data.project = next.project;
  }
  return summary;
}
