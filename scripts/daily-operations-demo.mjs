import { blankProject, migrateProject, savePlanNode } from '../src/project-config.mjs';
import { addExecution, snapshot, assertDailyArchiveSize, completedTaskList, dailyTaskLabels } from '../src/domain.mjs';
import { saveIssue } from '../src/linked-work.mjs';
import { appendIssueUpdate } from '../src/issue-workflow.mjs';
import { restoreProgress } from '../src/progress-impact.mjs';
import { createCaseTestTask, completeCaseTest } from '../src/test-case-workflow.mjs';
import { archiveDailyPlanComparison } from '../src/daily-plan-archive.mjs';
import { dailyNextWork } from '../src/daily-next-work.mjs';
import { dailyIssueFocus } from '../src/daily-issue-focus.mjs';
import { dailyOperations, saveRectificationGroups } from '../src/daily-operations.mjs';
import { validDate } from '../data-model/engineering/rules.mjs';

export const DAILY_OPERATIONS_DEMO_ID = 'DAILY-OPERATIONS-DEMO-V0468';
const shifted = (day, offset) => new Date(Date.parse(day + 'T12:00:00Z') + offset * 86400000).toISOString().slice(0, 10);

/** A separate, wholly synthetic workspace. It never accepts or copies a client
 * project. Freeze yesterday before recording today's execution and issue work. */
export function createDailyOperationsDemo(day = '2026-11-20') {
  if (!validDate(day)) throw Error('合成日报示例日期无效');
  const yesterday = shifted(day, -1), start = shifted(day, -5), tomorrow = shifted(day, 1);
  const data = migrateProject(blankProject(`日报进展与整改示例（合成数据 · ${day}）`));
  Object.assign(data.project, { project_id: DAILY_OPERATIONS_DEMO_ID, customer: '虚构示例客户',
    location: '合成演示场景', planned_start: start, planned_finish: shifted(day, 7),
    notes: '完全合成的日报演示；所有人员、任务、问题与执行均为示例，不代表客户真实数据。' });
  data.workspace_kind = 'project';
  data.modules.forEach(module => { module.module_id = 'DEMO-DAILY-MODULE-' + module.capability; });
  data.members = [
    { member_id: 'DEMO-DAILY-PM', name: '演示项目经理', role: '项目经理', active: '是' },
    { member_id: 'DEMO-DAILY-HW', name: '演示硬件工程师', role: '技术实施', active: '是' },
    { member_id: 'DEMO-DAILY-API', name: '演示接口工程师', role: '技术实施', active: '是' },
    { member_id: 'DEMO-DAILY-QA', name: '演示验证工程师', role: '技术实施', active: '是' },
  ];
  const member = key => data.members.find(row => row.member_id === `DEMO-DAILY-${key}`);
  const roots = [
    ['HARDWARE', '仓储硬件整改（演示）', 7],
    ['INTERFACE', '接口与系统整改（演示）', 8],
    ['SAFETY', '安全回归与交付（演示）', 9],
  ].map(([key, name, major], index) => ({ task_id: `DEMO-DAILY-ROOT-${key}`, parent_id: null,
    name, wbs: String(index + 1), sort_order: index, major_no: major, node_type: '大节点', execution_role: '汇总阶段',
    applicability: '适用', status: '未开始', measure: '完成确认', planned_start: start,
    planned_finish: shifted(day, 7), detail: '合成演示专项，不代表真实项目。' }));
  data.tasks.push(...roots);
  const addTask = (root, name, owner, fields = {}) => savePlanNode(data, {
    parent_id: root.task_id, node_type: '实施动作', name: `${name}（演示）`, applicability: '适用',
    status: '进行中', actual_start: start, actual_finish: null, planned_start: start, planned_finish: day,
    measure: '完成确认', owner_id: member(owner).member_id, owner_name: member(owner).name,
    detail: '合成演示：用于核对日报进展与卡点。', ...fields,
  });
  const rack = addTask(roots[0], '货架安装复核', 'HW', { category: '设备部署', measure: '数量',
    quantity_source: '手工数量', planned_quantity: 20, quantity_precision: 0, unit: '套', planned_finish: tomorrow });
  const floor = addTask(roots[0], '地面码修复', 'HW', { category: '设备部署', measure: '数量',
    quantity_source: '手工数量', planned_quantity: 100, quantity_precision: 0, unit: '米', planned_finish: tomorrow });
  const charge = addTask(roots[0], '充电区域复检', 'HW', { planned_finish: yesterday });
  const definition = (name, owner, index, api) => ({ content: `${name}用例 ${index + 1}（演示）`,
    category: api ? '内部接口' : '安全联锁', owner_id: member(owner).member_id,
    notes: '合成演示用例；example.test 为保留测试域名，应用不会发送请求。',
    uat_steps: [{ id: `DEMO-STEP-${name}-${index + 1}`, stepType: api ? '接口调用' : '现场操作',
      activity: api ? '按示例请求报文调用测试接口' : '触发示例联锁并核对停止条件',
      expected: api ? '返回成功状态与示例单号' : '联锁触发后进入安全停止状态',
      ...(api ? { endpoint: 'https://example.test/api/demo/orders', method: 'POST',
        sample: JSON.stringify({ synthetic: true, code: `DEMO-${index + 1}` }), expectedResponse: '{"synthetic":true,"status":"ok"}' } : {}),
    }],
  });
  const caseTask = (root, name, owner, count, api) => createCaseTestTask(data, {
    task: { name: `${name}（演示）`, parent_id: root.task_id, owner_id: member(owner).member_id,
      planned_start: start, planned_finish: tomorrow, detail: '合成演示：根据具体用例生成，完成量来自逐项执行确认。' },
    cases: Array.from({ length: count }, (_, index) => definition(name, owner, index, api)),
  });
  const inbound = caseTask(roots[1], '入库接口回归', 'API', 4, true);
  const outbound = caseTask(roots[1], '出库接口回归', 'API', 2, true);
  const config = addTask(roots[1], '系统参数复核', 'API', { planned_finish: yesterday });
  const safety = caseTask(roots[2], '安全联锁回归', 'QA', 3, false);
  const interlock = addTask(roots[2], '安全门验收', 'QA');
  const handover = addTask(roots[2], '整改交接确认', 'PM', { status: '未开始', actual_start: null, planned_start: tomorrow, planned_finish: shifted(day, 3) });

  const groups = [
    { id: 'DEMO-RECT-HARDWARE', name: roots[0].name, taskIds: [rack.task_id, floor.task_id, charge.task_id] },
    { id: 'DEMO-RECT-INTERFACE', name: roots[1].name, taskIds: [inbound.task.task_id, outbound.task.task_id, config.task_id] },
    { id: 'DEMO-RECT-SAFETY', name: roots[2].name, taskIds: [safety.task.task_id, interlock.task_id, handover.task_id] },
  ];
  saveRectificationGroups(data, groups);
  data.custom_fields.forEach((row, index) => { row.custom_value_id = `DEMO-RECT-FIELD-${index + 1}`; row.updated_at = yesterday; });
  let executionNumber = 0, updateNumber = 0;
  const quantity = (task, date, amount, planned = false) => {
    const row = addExecution(data, { task_id: task.task_id, record_kind: planned ? '日计划' : '实际执行',
      ...(planned ? {} : { execution_kind: '数量确认', performed_by: task.owner_id }),
      business_date: date, quantity: amount, unit: task.unit,
      notes: '合成演示数量，不代表实际项目。' });
    row.record_id = `DEMO-DAILY-EXEC-${++executionNumber}`;
    return row;
  };
  const runCase = (entry, index, date) => {
    const testCase = entry.cases[index];
    return completeCaseTest(data, { task_id: entry.task.task_id, test_case_id: testCase.record_id,
      test_result: '通过', business_date: date, performed_by: testCase.owner_id, environment: '测试环境',
      notes: '合成演示执行结果。',
      uat_steps: testCase.uat_steps.map(step => ({ id: step.id,
        ...(step.stepType === '接口调用' ? { actualEndpoint: step.endpoint, actualMethod: step.method,
          request: step.sample, response: step.expectedResponse, statusCode: '200' } : { actual: '示例联锁按预期停止' }),
      })),
    });
  };
  const finish = (task, date) => savePlanNode(data, { ...data.tasks.find(row => row.task_id === task.task_id), status: '已完成', actual_finish: date });
  const addIssue = (key, title, owner, fields = {}) => saveIssue(data, {
    issue_id: `DEMO-DAILY-ISSUE-${key}`, title: `${title}（演示）`, description: '完全合成的问题，用于展示日报推进、下一步责任人和实际阻隔。',
    issue_type: '演示整改', severity: 'P2', status: '待处理', occurred_at: shifted(day, -2), registered_at: yesterday,
    proposer_id: member('PM').member_id, proposer_name: member('PM').name,
    owner_id: member(owner).member_id, owner_name: member(owner).name,
    notes: '合成演示，不来源于客户问题表。', ...fields,
  });
  // Status and impact APIs use the live clock. Normalize only newly generated
  // synthetic evidence to the explicit demonstration day; no user row is read.
  const changeIssue = (issue, fields, date = day) => {
    const previousIds = new Set(data.journal.map(row => row.id));
    const saved = saveIssue(data, { ...data.issues.find(row => row.issue_id === issue.issue_id), ...fields });
    for (const row of data.journal) if (!previousIds.has(row.id)) row.time = date;
    return saved;
  };
  const progress = (issue, date, note, nextAction, owner, extra = {}) => {
    const row = appendIssueUpdate(data, issue.issue_id, { date, note: `${note}（合成演示）`,
      memberId: member('PM').member_id, nextAction, ownerId: member(owner).member_id, followUp: tomorrow, ...extra });
    row.id = `DEMO-DAILY-UPDATE-${++updateNumber}`;
    return row;
  };
  const resolved = issue => changeIssue(issue, { status: '已解决', resolved_at: day,
    root_cause: '合成演示根因已定位', permanent_solution: '已完成示例修复，等待后续确认' });
  const closed = issue => changeIssue(resolved(issue), { status: '已关闭', closed_at: day });
  const freeze = (date, id, reason) => {
    const payload = snapshot(data, new Date(date + 'T16:00:00Z'));
    const confirmedTasks = completedTaskList(data, date);
    const report = { id, date, revision: 1, reason, payload, confirmedTasks,
      taskLabels: dailyTaskLabels(data, payload, confirmedTasks), dailyPlanComparison: archiveDailyPlanComparison(data, date),
      dailyNextWork: dailyNextWork(data, date), dailyIssues: dailyIssueFocus(data, date),
      dailyOperations: dailyOperations(data, date, { snapshot: payload }), size: assertDailyArchiveSize(payload) };
    data.reports.push(structuredClone(report));
    return report;
  };

  // Yesterday's recorded facts and issues exist before the baseline is frozen.
  quantity(rack, yesterday, 4, true); quantity(rack, yesterday, 4);
  quantity(floor, yesterday, 20, true); quantity(floor, yesterday, 20);
  quantity(inbound.task, yesterday, 1, true); runCase(inbound, 0, yesterday);
  finish(charge, yesterday); finish(config, yesterday);
  const delivery = addIssue('DELIVERY', '货架支架到货仍有差额', 'HW', { severity: 'P1',
    impact_scope: '合成演示：支架未齐，剩余货架复核无法继续', expected_release: tomorrow,
    _taskIds: [rack.task_id], _blockingTaskIds: [rack.task_id] });
  const closedBlock = addIssue('CLOSED-BLOCK', '接口问题关闭后待确认解除阻隔', 'API', {
    _taskIds: [outbound.task.task_id], _blockingTaskIds: [outbound.task.task_id], impact_scope: '合成演示：需现场确认后单独解除' });
  const reopened = addIssue('REOPENED', '入库重试场景再次出现异常', 'API', {
    _taskIds: [inbound.task.task_id], _blockingTaskIds: [inbound.task.task_id], severity: 'P1', impact_scope: '合成演示：异常回归尚未确认通过' });
  const solved = addIssue('SOLVED', '安全提示文字修正', 'QA');
  const firstHold = addIssue('FIRST-HOLD', '系统参数复核条件一', 'API', { _taskIds: [config.task_id] });
  for (const link of data.links) if (link.effective_date) link.effective_date = yesterday;
  progress(delivery, yesterday, '已核对缺少的支架范围', '补齐缺件并安排复检', 'PM');
  freeze(yesterday, `DEMO-DAILY-REPORT-${yesterday}`, '合成示例：先冻结昨日，再记录今日执行和问题变化。');

  // Today's facts: two achieved day targets, two shortfalls, and one task with
  // no actual registration. Different units are never summed.
  quantity(rack, day, 8, true); quantity(rack, day, 6);
  quantity(floor, day, 30, true); quantity(floor, day, 30);
  quantity(inbound.task, day, 2, true); runCase(inbound, 1, day);
  quantity(outbound.task, day, 2, true); runCase(outbound, 0, day); runCase(outbound, 1, day);
  quantity(safety.task, day, 2, true);
  finish(interlock, day);
  quantity(rack, tomorrow, 10, true); quantity(inbound.task, tomorrow, 2, true); quantity(safety.task, tomorrow, 3, true);
  changeIssue(delivery, { status: '处理中' });
  progress(delivery, day, '已完成六套复核，缺件仍影响剩余工作', '协调缺件到场并重新安排剩余复核', 'PM');
  progress(closedBlock, day, '修复已回归通过，阻隔关系仍待现场核对', '由现场负责人核对解除条件并单独解除阻隔', 'QA');
  closed(closedBlock);
  closed(reopened);
  changeIssue(reopened, { status: '处理中' });
  progress(reopened, day, '关闭后复测发现重复请求问题，已经重开', '修正重复请求判断并补充回归结果', 'API');
  progress(solved, day, '已修正提示文字并记录检查结果', '确认处理结果后关闭问题', 'QA');
  resolved(solved);
  changeIssue(firstHold, { _taskIds: [config.task_id], _progressHoldTaskIds: [config.task_id] });
  const secondHold = addIssue('SECOND-HOLD', '系统参数复核条件二', 'API', { registered_at: day, occurred_at: day,
    _taskIds: [config.task_id], _progressHoldTaskIds: [config.task_id], impact_scope: '合成演示：第二个复核条件尚未满足' });
  for (const link of data.links) if (link.relation === '进度待复核') link.effective_date = day;
  progress(firstHold, day, '第一项复核条件已确认', '保留第二项复核条件的跟进', 'QA');
  closed(firstHold);
  const restored = data.links.find(link => link.source_id === firstHold.issue_id && link.relation === '进度待复核');
  restoreProgress(data, restored.link_id, day, '合成演示：第一项条件复核通过，第二项保持待复核', member('QA').name);
  progress(secondHold, day, '已定位第二项参数差异，尚需再次复核', '补齐参数证据后安排第二次复核', 'API', { startProcessing: true });
  const todayReportId = `DEMO-DAILY-REPORT-${day}`;
  freeze(day, todayReportId, '合成示例：今日计划、问题推进、整改与卡点的完整归档。');
  data.daily_operations_demo = { version: 1, day, archiveReportId: todayReportId };
  return data;
}
