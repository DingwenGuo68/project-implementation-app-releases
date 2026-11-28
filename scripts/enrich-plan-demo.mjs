import assert from 'node:assert/strict';
import { buildReferencePlan, planTemplateContent } from '../src/plan-template.mjs';
import { reindexPlan } from '../src/project-config.mjs';
import { applyPlanSchedule, planCalendar } from '../src/plan-schedule.mjs';
import { configureDeployment, recordDeployment, planDeploymentDay, finishDeployment } from '../src/deployment.mjs';
import { createCaseTestTask, completeCaseTest } from '../src/test-case-workflow.mjs';
import { addExecution } from '../src/domain.mjs';
import { dailyPlanProgress } from '../src/daily-plan-progress.mjs';
import { buildDailyPlanChart } from '../src/daily-plan-chart.mjs';
import { isExecutablePlanTask, quantityState, validDate, validatePlan, validateExecutions } from '../data-model/engineering/rules.mjs';

// Generic synthetic fixture builder. Customer worksheets and their contents stay
// outside the repository. Call once on the unmodified imported review fixture;
// use the returned manifest to merge additions into saved browser data.
const MARKER = 'plan-demo-v0462';
const PREFIX = 'DEMO-PLAN-';
const START = '2026-10-05';
const FINISH = '2026-12-18';
const DAYS = [
  ['2026-10-05', '2026-10-09'], ['2026-10-12', '2026-10-16'],
  ['2026-10-19', '2026-10-30'], ['2026-10-26', '2026-11-06'],
  ['2026-11-09', '2026-11-11'], ['2026-11-12', '2026-11-13'],
  ['2026-11-09', '2026-11-27'], ['2026-11-16', '2026-12-04'],
  ['2026-12-07', '2026-12-11'], ['2026-12-14', '2026-12-18'],
];
const COLLECTIONS = {
  tasks: 'task_id', members: 'member_id', scopes: 'scope_id', devices: 'device_id',
  tests: 'record_id', quantities: 'record_id', milestones: 'milestone_id',
  links: 'link_id', materials: 'record_id', deliveries: 'delivery_id',
  journal: 'id',
};
const dayOffset = (day, offset) => {
  const value = new Date(day + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
};
const noteFor = day => `合成演示数据：排期、人员和执行状态用于展示，不代表客户现场事实。演示查看日 ${day}。`;
const meta = day => ({ demo_record: true, demo_source: MARKER, demo_day: day });
const stable = (kind, value) => PREFIX + kind + '-' + String(value).replaceAll('.', '-');
const changedFields = (before, after) => {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...keys].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  return { before: Object.fromEntries(changed.map(key => [key, before[key] ?? null])),
    after: Object.fromEntries(changed.map(key => [key, after[key] ?? null])) };
};

function makeReferenceTasks(day) {
  const { nodes, actions } = planTemplateContent('full');
  const definitions = [...nodes, ...actions];
  const rows = buildReferencePlan(START, FINISH, 'full');
  const ids = new Map(rows.map((row, index) => [row.task_id,
    stable(index < nodes.length ? 'NODE' : 'ACTION', definitions[index].key)]));
  const byReference = new Map();
  rows.forEach((row, index) => {
    const definition = definitions[index];
    row.task_id = ids.get(row.task_id);
    row.parent_id = row.parent_id ? ids.get(row.parent_id) : null;
    byReference.set(definition.key, row);
    Object.assign(row, meta(day));
    row.notes = [row.notes, noteFor(day)].filter(Boolean).join('\n');
    const [first, last] = DAYS[row.major_no - 1];
    row.planned_start = first;
    row.planned_finish = last;
    const owner = row.major_no === 7 ? (definition.parent?.startsWith('7.7') ? '04' : '02')
      : row.major_no === 8 ? '07' : row.major_no === 9 ? '06' : '01';
    row.owner_id = stable('MEMBER', owner);
    row.owner_name = '';
  });
  const hasChildren = new Set(rows.map(row => row.parent_id));
  const counters = new Map();
  for (const row of rows.filter(row => !hasChildren.has(row.task_id))) {
    const [first, last] = DAYS[row.major_no - 1];
    const length = Math.round((Date.parse(last) - Date.parse(first)) / 86400000);
    const index = counters.get(row.major_no) || 0;
    counters.set(row.major_no, index + 1);
    const offset = row.major_no <= 6 ? index % Math.max(1, Math.min(3, length))
      : index % Math.max(1, Math.min(12, length - 1));
    row.planned_start = dayOffset(first, offset);
    row.planned_finish = [dayOffset(row.planned_start, 1 + index % 4), last].sort()[0];
    row.status = row.planned_finish < day ? '已完成' : row.planned_start <= day ? '进行中' : '未开始';
    row.actual_start = row.status === '未开始' ? null : row.planned_start;
    row.actual_finish = row.status === '已完成' ? row.planned_finish : null;
  }
  return { rows, byReference };
}

function addPeopleAndHardware(data, day) {
  const roles = [
    ['演示项目经理', '项目经理'], ['演示硬件工程师 A', '技术实施'],
    ['演示硬件工程师 B', '技术实施'], ['演示 RCS 工程师', '技术实施'],
    ['演示 WMS 工程师', '技术实施'], ['演示接口工程师', '技术实施'],
    ['演示测试工程师', '技术实施'], ['演示客户协调员', '客户联系人'],
  ];
  roles.forEach(([name, role], index) => data.members.push({
    member_id: stable('MEMBER', String(index + 1).padStart(2, '0')), name, role,
    organization: '合成演示团队', department: '演示交付组', active: '是',
    email: '', phone: '', notes: noteFor(day), ...meta(day),
  }));
  data.scopes.push(
    { scope_id: stable('SCOPE', 'ROBOTS'), name: '机器人实施范围（演示）', kind: '设备范围',
      device_kind: 'AGV', device_model: 'Q1P', planned_quantity: 24, unit: '台',
      batch_name: '演示批次', notes: noteFor(day), ...meta(day) },
    { scope_id: stable('SCOPE', 'RACKS'), name: '货架施工范围（演示）', kind: '设备范围',
      device_kind: '货架', device_model: '演示货架', planned_quantity: 60, unit: '套',
      work_area: '演示 A 区', notes: noteFor(day), ...meta(day) },
    { scope_id: stable('SCOPE', 'GROUND'), name: '地面画线范围（演示）', kind: '施工范围',
      planned_quantity: 300, unit: '米', work_area: '演示 A 区', notes: noteFor(day), ...meta(day) },
  );
  for (let index = 1; index <= 24; index++) data.devices.push({
    device_id: stable('DEVICE', String(index).padStart(3, '0')), scope_id: stable('SCOPE', 'ROBOTS'),
    equipment_no: 'DEMO-EQ-' + String(index).padStart(3, '0'),
    vehicle_no: 'DEMO-AGV-' + String(index).padStart(3, '0'),
    sn: 'DEMO-SN-' + String(index).padStart(3, '0'),
    kind: 'AGV', nameplate: 'Q1P', mobility: '移动设备', implementation_batch: '演示批次',
    arrival_date: '2026-11-10', delivery_id: stable('DELIVERY', 'ROBOTS'),
    notes: noteFor(day), ...meta(day),
  });
  for (const [key, name, quantity, unit] of [
    ['ROBOTS', '机器人（演示）', 24, '台'], ['RACKS', '货架（演示）', 60, '套'],
  ]) {
    data.materials.push({ record_id: stable('MATERIAL', key), record_kind: '合同物料', name,
      material_code: 'DEMO-' + key, contract_quantity: quantity, ordered_quantity: quantity,
      unit, notes: noteFor(day), ...meta(day) });
    data.deliveries.push({ delivery_id: stable('DELIVERY', key), material_id: stable('MATERIAL', key),
      name, batch: '演示批次', planned_quantity: quantity, received_quantity: quantity,
      usable_quantity: quantity, unit, planned_date: '2026-11-10', actual_date: '2026-11-10',
      receiver_id: stable('MEMBER', '02'), receiver_name: '演示硬件工程师 A',
      notes: noteFor(day), ...meta(day) });
  }
}

function addHardwareProgress(data, byReference, day) {
  const jobs = [
    ['LIB-X014', 'RACKS', 60, '套', '03', 28, 18, 20, 12],
    ['LIB-X017', 'GROUND', 300, '米', '03', 200, 100, 80, 0],
    ['LIB-X030', 'ROBOTS', 24, '台', '02', 18, 6, 6, 0],
    ['LIB-X034', 'ROBOTS', 24, '台', '02', 8, 5, 8, 8],
    ['LIB-X035', 'ROBOTS', 24, '台', '04', 4, 8, 10, 10],
  ];
  const output = [];
  for (const [key, scope, target, unit, owner, prior, current, planned, next] of jobs) {
    const task = data.tasks.find(row => row.task_id === byReference.get(key).task_id);
    Object.assign(task, { status: '未开始', actual_start: null, actual_finish: null,
      name: task.name + '（演示）', planned_start: '2026-11-16', planned_finish: '2026-11-27' });
    const saved = configureDeployment(data, { ...task, scope_id: stable('SCOPE', scope), mode: 'quantity',
      target, unit, owner_id: stable('MEMBER', owner), work_content: '无' });
    planDeploymentDay(data, saved.task_id, dayOffset(day, -2), prior);
    planDeploymentDay(data, saved.task_id, day, planned);
    if (next) planDeploymentDay(data, saved.task_id, dayOffset(day, 1), next);
    recordDeployment(data, saved.task_id, { date: dayOffset(day, -2), performer: stable('MEMBER', owner),
      quantity: prior, reason: noteFor(day) }, day);
    recordDeployment(data, saved.task_id, { date: day, performer: stable('MEMBER', owner),
      quantity: current, reason: noteFor(day) }, day);
    if (prior + current === target) finishDeployment(data, saved.task_id, day, day);
    output.push(saved.task_id);
  }
  return output;
}

function addCaseProgress(data, byReference, day, replacementIds) {
  const groups = [
    { key: 'INTERFACE', parent: '8.2', name: '接口回归测试（演示）', owner: '06', prior: 2,
      results: ['通过', '通过', '失败'], next: 1,
      names: ['订单下发', '幂等回传', '任务取消', '断线重连', '异常恢复', '库存一致性'] },
    { key: 'BUSINESS', parent: '8.6', name: '出入库场景测试（演示）', owner: '07', prior: 2,
      results: ['通过', '通过', '通过', '通过'], next: 0,
      names: ['入库到站', '出库交接', '空载回库', '库内移库', '充电任务切换', '拥堵恢复'] },
    { key: 'SAFETY', parent: '8.4', name: '安全联锁验证（演示）', owner: '07', prior: 1,
      results: ['通过', '受阻', '失败'], next: 2,
      names: ['急停恢复确认', '光栅触发确认', '区域互锁', '防撞缓停', '载货保护', '人工接管'] },
  ];
  for (const group of groups) {
    const created = createCaseTestTask(data, {
      task: { name: group.name, parent_id: byReference.get(group.parent).task_id,
        planned_start: '2026-11-16', planned_finish: '2026-11-27',
        owner_id: stable('MEMBER', group.owner), detail: noteFor(day), notes: noteFor(day), ...meta(day) },
      cases: group.names.map((name, index) => ({
        record_id: stable('CASE', group.key + '-' + (index + 1)),
        content: name + '（演示）', category: '演示测试', owner_id: stable('MEMBER', group.owner),
        environment: '测试环境', planned_date: index < group.prior ? dayOffset(day, -1)
          : index < group.prior + group.results.length ? day : dayOffset(day, 1),
        notes: noteFor(day), ...meta(day),
        uat_steps: [{ id: stable('STEP', group.key + '-' + (index + 1)), stepType: '现场操作',
          activity: `在隔离的演示场景中按批准流程检查“${name}”，记录状态和观察。`,
          expected: `“${name}”的状态与该场景的预期一致，记录完整且可追溯。` }],
      })),
    });
    replacementIds.set(created.task.task_id, stable('TEST-TASK', group.key));
    const plan = (date, quantity) => addExecution(data, { task_id: created.task.task_id,
      record_kind: '日计划', business_date: date, quantity, unit: '项', notes: noteFor(day), ...meta(day) });
    plan(dayOffset(day, -1), group.prior);
    plan(day, group.results.length);
    if (group.next) plan(dayOffset(day, 1), group.next);
    const execute = (index, result, date) => completeCaseTest(data, {
      task_id: created.task.task_id, test_case_id: created.cases[index].record_id,
      business_date: date, performed_by: stable('MEMBER', group.owner), test_result: result,
      environment: '测试环境', reason: noteFor(day), ...meta(day),
      uat_steps: created.cases[index].uat_steps.map(step => ({ id: step.id,
        observed: `合成演示结果：${result}。用于展示任务进度和日报联动。` })),
    });
    for (let index = 0; index < group.prior; index++) execute(index, '通过', dayOffset(day, -1));
    group.results.forEach((result, index) => execute(index + group.prior, result, day));
  }
}

function summarizeStages(data) {
  const children = new Map();
  for (const task of data.tasks) {
    if (!children.has(task.parent_id)) children.set(task.parent_id, []);
    children.get(task.parent_id).push(task);
  }
  const visit = task => {
    const own = children.get(task.task_id) || [];
    if (!own.length) return;
    own.forEach(visit);
    if (!task.demo_record) return; // Imported stage status and facts are retained.
    task.status = own.every(row => row.status === '已完成') ? '已完成'
      : own.some(row => row.actual_start || row.status === '进行中' || row.status === '已完成') ? '进行中' : '未开始';
    task.actual_start = own.map(row => row.actual_start).filter(Boolean).sort()[0] || null;
    task.actual_finish = task.status === '已完成'
      ? own.map(row => row.actual_finish).filter(Boolean).sort().at(-1) || null : null;
  };
  (children.get(null) || []).forEach(visit);
}

function addMilestonesAndDependencies(data, byReference, hardwareIds, day) {
  const definitions = [
    ['DESIGN', '方案冻结', 2, '2026-10-16'], ['MATERIALS', '物料就绪', 4, '2026-11-06'],
    ['ARRIVAL', '到货完成', 5, '2026-11-11'], ['SITE', '现场就绪', 6, '2026-11-13'],
    ['HARDWARE', '安装部署完成', 7, '2026-11-27'], ['TESTS', '联调完成', 8, '2026-12-04'],
    ['LIVE', '上线验证完成', 9, '2026-12-11'], ['ACCEPT', '终验交接', 10, '2026-12-18'],
  ];
  for (const [key, name, phase, date] of definitions) {
    data.milestones.push({ milestone_id: stable('MILESTONE', key), name: name + '（演示）',
      planned_date: date, actual_date: date < day ? date : '', status: date < day ? '已达成' : '未达成',
      owner_id: stable('MEMBER', '01'), owner_name: '演示项目经理',
      conditions: '合成演示节点；正式里程碑条件和日期由项目负责人确认。', notes: noteFor(day), ...meta(day) });
    data.links.push({ link_id: stable('MILESTONE-LINK', key), source_type: 'tasks',
      source_id: byReference.get(String(phase)).task_id, target_type: 'milestones',
      target_id: stable('MILESTONE', key), relation: '关联', status: '有效', constraint: '提示',
      description: noteFor(day), ...meta(day) });
  }
  const dependencies = [[1, 2], [2, 3], [4, 5], [5, 6], [8, 9], [9, 10]]
    .map(([from, to]) => [byReference.get(String(from)).task_id, byReference.get(String(to)).task_id]);
  dependencies.push(...hardwareIds.map(id => [byReference.get('6').task_id, id]));
  dependencies.forEach(([source, target], index) => data.links.push({
    link_id: stable('DEPENDENCY', String(index + 1).padStart(2, '0')),
    source_type: 'tasks', source_id: source, target_type: 'tasks', target_id: target,
    relation: '前置', dependency_type: 'FS', lag_workdays: 0, constraint: '提示', status: '有效',
    description: '演示前置关系，实际依赖由项目负责人确认。', ...meta(day),
  }));
}

function remap(value, replacements) {
  if (typeof value === 'string') return replacements.get(value) || value;
  if (Array.isArray(value)) return value.map(item => remap(item, replacements));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, remap(item, replacements)]));
  return value;
}

export function enrichPlanDemo(input, { sourceTestRootId, sourceTestTaskIds, day = '2026-11-19' } = {}) {
  assert(validDate(day), '演示业务日期无效');
  assert(day >= '2026-11-18' && day <= '2026-11-26', '本演示排期的查看日期须在 11 月 18 日至 26 日内');
  assert(sourceTestRootId && sourceTestTaskIds?.length === 2, '须提供原复测节点与两个来源任务 ID');
  const originals = new Map(input.tasks.map(row => [row.task_id, structuredClone(row)]));
  const sourceIds = [sourceTestRootId, ...sourceTestTaskIds];
  assert(sourceIds.every(id => originals.has(id)), '原复测任务缺失');
  assert(!input.tasks.some(row => row.task_id.startsWith(PREFIX)), '输入已有本演示计划，请使用增量清单保留用户修改');
  let project = structuredClone(input);
  for (const key of Object.keys(COLLECTIONS)) project[key] ??= [];
  const initial = Object.fromEntries(Object.entries(COLLECTIONS).map(([key, idKey]) =>
    [key, new Set(project[key].map(row => row[idKey]))]));
  const priorProject = structuredClone(project.project);
  project.workspace_kind = 'project';
  addPeopleAndHardware(project, day);
  const { rows, byReference } = makeReferenceTasks(day);
  const sourceRoot = project.tasks.find(row => row.task_id === sourceTestRootId);
  Object.assign(sourceRoot, { parent_id: byReference.get('8').task_id, node_type: '小节点',
    execution_role: undefined, major_no: 8, sort_order: 100 });
  for (const task of project.tasks.filter(row => sourceIds.includes(row.task_id))) {
    if (!task.planned_start) task.planned_start = dayOffset(day, 1);
    if (!task.planned_finish) task.planned_finish = '2026-12-04';
    task.notes = [task.notes, '仅计划排期为演示安排；原问题、用例内容和执行状态保持不变。'].filter(Boolean).join('\n');
  }
  project.tasks.push(...rows);
  for (const row of rows) row.owner_name = project.members.find(member => member.member_id === row.owner_id)?.name || '';
  reindexPlan(project);
  applyPlanSchedule(project);
  const replacementIds = new Map();
  const hardwareIds = addHardwareProgress(project, byReference, day);
  addCaseProgress(project, byReference, day, replacementIds);
  addMilestonesAndDependencies(project, byReference, hardwareIds, day);
  reindexPlan(project);
  applyPlanSchedule(project);
  summarizeStages(project);
  // Helpers append events with random UUIDs. Stabilize only newly created rows
  // and all their references; imported identities are never rewritten.
  for (const [collection, idKey] of Object.entries(COLLECTIONS)) {
    let sequence = 0;
    for (const row of project[collection]) if (!initial[collection].has(row[idKey])) {
      sequence++;
      if (!row[idKey].startsWith(PREFIX) && !replacementIds.has(row[idKey]))
        replacementIds.set(row[idKey], stable(collection.toUpperCase(), String(sequence).padStart(4, '0')));
      Object.assign(row, meta(day));
      if (collection === 'quantities' && !row.reason && row.record_kind === '实际执行') row.reason = noteFor(day);
    }
  }
  project = remap(project, replacementIds);
  project.project = { ...project.project,
    name: priorProject.name.includes('完整计划') ? priorProject.name : priorProject.name + ' · 完整计划演示',
    planned_start: START, planned_finish: FINISH,
    notes: [priorProject.notes, `完整计划演示：${START} 至 ${FINISH}，查看日期 ${day}。`,
      '新增计划、里程碑、成员、设备、日计划和执行均为合成演示，不代表实际项目承诺或客户现场进度。',
      '附件导入问题和复测用例保持原事实；原两组复测任务仅补演示排期，仍待实际完善和执行。'].filter(Boolean).join('\n'),
  };
  validatePlan(project.tasks, project.links, project.milestones, planCalendar(project));
  validateExecutions(project.tasks, project.quantities, project.tests);
  for (const task of project.tasks.filter(row => row.measure === '数量'))
    assert(!quantityState(task, project.quantities, project.tests).overTarget, '演示数量超过任务目标');
  assert.deepEqual(project.issues, input.issues, '导入问题必须保持原样');
  for (const key of ['tests', 'links', 'report_history']) {
    const idKey = key === 'links' ? 'link_id' : 'record_id';
    const current = new Map(project[key].map(row => [row[idKey], row]));
    for (const row of input[key]) assert.deepEqual(current.get(row[idKey]), row, `${key} 原记录不得改变`);
  }
  const added = Object.fromEntries(Object.entries(COLLECTIONS).flatMap(([key, idKey]) => {
    const ids = project[key].filter(row => !initial[key].has(row[idKey])).map(row => row[idKey]);
    assert.equal(new Set(project[key].map(row => row[idKey])).size, project[key].length, `${key} ID 重复`);
    return ids.length ? [[key, { idKey, ids }]] : [];
  }));
  const taskPatches = sourceIds.map(id => ({ task_id: id,
    ...changedFields(originals.get(id), project.tasks.find(row => row.task_id === id)) }));
  const progress = dailyPlanProgress(project, day);
  const summary = {
    day, plannedStart: START, plannedFinish: FINISH, tasks: project.tasks.length,
    roots: project.tasks.filter(row => !row.parent_id).length,
    executableTasks: project.tasks.filter(row => isExecutablePlanTask(row, project.tasks)).length,
    sourceIssues: input.issues.length, sourceTestCases: input.tests.length,
    syntheticCases: added.tests?.ids.length || 0, syntheticMembers: added.members?.ids.length || 0,
    syntheticDevices: added.devices?.ids.length || 0, milestones: added.milestones?.ids.length || 0,
    dayPlans: progress.rows.filter(row => row.planned !== null).length,
    dayActualRows: progress.rows.filter(row => row.actual > 0).length,
    nextDayPlans: project.quantities.filter(row => row.record_kind === '日计划' && row.business_date === dayOffset(day, 1)).length,
    chartTypes: buildDailyPlanChart(progress).map(group => ({ name: group.label, tasks: group.rows.length })),
    chartUnits: [...new Set(buildDailyPlanChart(progress).flatMap(group => group.units.map(unit => unit.unit)))],
    statuses: Object.fromEntries(['已完成', '进行中', '未开始'].map(status => [status,
      project.tasks.filter(row => isExecutablePlanTask(row, project.tasks) && row.status === status).length])),
  };
  return { project, manifest: { version: 1, id: MARKER, day, added, taskPatches,
    projectPatch: changedFields(priorProject, project.project) }, summary };
}
