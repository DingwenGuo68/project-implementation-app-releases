import reference from '../data-model/reference/plan-template.json' with { type: 'json' };
import { uid } from './data.mjs';
import { validDate, validatePlan } from '../data-model/engineering/rules.mjs';

export const PLAN_TEMPLATE_MODES = [
  { key: 'full', name: '完整参考计划', description: '原表节点＋已整理的实施动作，PM 按项目删减和补充。' },
  { key: 'skeleton', name: '仅原表节点骨架', description: '保留原表大、小节点，具体动作由 PM 添加。' },
  { key: 'blank', name: '空白计划', description: '自行导入计划，或从头创建节点与动作。' },
];

export function planTemplateContent(mode = 'full') {
  if (!PLAN_TEMPLATE_MODES.some(m => m.key === mode)) throw Error('请选择有效的计划初始化方式');
  if (mode === 'blank') return { nodes: [], actions: [] };
  return {
    nodes: reference.nodes.filter(n => mode === 'full' || !n.proposed),
    actions: mode === 'full' ? reference.actions : [],
  };
}

export function planTemplateSummary(mode = 'full') {
  const { nodes, actions } = planTemplateContent(mode);
  return { roots: nodes.filter(n => !n.parent).length, minors: nodes.filter(n => n.parent).length,
    proposed: nodes.filter(n => n.proposed).length, actions: actions.length, total: nodes.length + actions.length };
}

// Template objects are definitions. Only an explicit PM initialization creates project tasks.
// No device identities, execution facts, cases, quantities, milestones or dependencies are inferred.
export function buildReferencePlan(start, finish, mode = 'full') {
  const { nodes, actions } = planTemplateContent(mode);
  if (mode === 'blank') return [];
  if (!validDate(start) || !validDate(finish)) throw Error('请填写有效的项目计划开始与完成日期');
  if (start > finish) throw Error('项目计划完成不能早于开始');
  const definitions = [
    ...nodes.map(n => ({ ...n, node_type: n.parent ? '小节点' : '大节点', wbs: n.key })),
    ...actions.map(a => ({ ...a, node_type: '实施动作' })),
  ];
  const ids = new Map(definitions.map(n => [n.key, uid('TASK')]));
  if (ids.size !== definitions.length) throw Error('参考计划标识重复，请检查模板');
  const order = new Map(), positions = new Map(), names = new Map(nodes.map(n => [n.key, n.name]));
  for (const n of definitions) {
    const index = order.get(n.parent || '') || 0;
    order.set(n.parent || '', index + 1);
    positions.set(n.key, index);
  }
  const byKey = new Map(definitions.map(n => [n.key, n]));
  const wbsFor = (n, path = new Set()) => {
    if (path.has(n.key)) throw Error('参考计划父子循环');
    const next = new Set(path).add(n.key);
    if (!n.parent) return String(positions.get(n.key) + 1);
    const parent = byKey.get(n.parent);
    if (!parent) throw Error('参考计划父节点缺失：' + n.parent);
    return `${wbsFor(parent, next)}.${positions.get(n.key) + 1}`;
  };
  const rows = definitions.map(n => {
    if (n.parent && !ids.has(n.parent)) throw Error('参考计划父节点缺失：' + n.parent);
    const index = positions.get(n.key);
    const action = n.node_type === '实施动作';
    return {
      task_id: ids.get(n.key), parent_id: ids.get(n.parent) || null,
      parent_name: names.get(n.parent) || '', name: n.name, node_type: n.node_type,
      wbs: wbsFor(n), major_no: Number((n.parent || n.key).split('.')[0]),
      sort_order: index, display_order: index + 1, planned_start: start, planned_finish: finish,
      status: '未开始', applicability: '适用', measure: '完成确认', owner_name: '',
      library_id: action ? n.key : null, stat_role: '按有效叶子判定',
      source_output: n.source_output || '',
      ...(n.hierarchy_group ? { hierarchy_group: structuredClone(n.hierarchy_group) } : {}),
      detail: action ? [n.detail, n.applicability_note].filter(Boolean).join('；') : '',
      notes: [
        `参考计划 ${reference.version}；参考项 ${n.key}`,
        n.proposed ? '新增建议节点，可按项目移除或调整' : '',
        `来源原名：${n.source_name}`,
        n.source_path || n.source || '原表01-项目计划表',
        '初始日期为项目统一窗口，负责人、适用范围、数量及分项日期需由PM维护',
      ].filter(Boolean).join('；'),
    };
  });
  validatePlan(rows);
  return rows;
}
