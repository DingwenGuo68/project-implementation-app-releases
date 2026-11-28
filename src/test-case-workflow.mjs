import { uid } from './data.mjs';
import { addExecution, caseState, validateRow, testExecutionTasks, activeExecutionMembers } from './domain.mjs';
import { savePlanNode } from './project-config.mjs';
import { acceptPlanTasks } from './plan-schedule.mjs';
import { assertCompletionReady, progressHolds } from './progress-impact.mjs';
import { projectBusinessDay } from './project-time.mjs';
import { activeTask, isDirectRoot, quantityState, validDate, validateExecutions } from '../data-model/engineering/rules.mjs';
import { runSnapshot, validateDefinitionSteps } from './uat-evidence.mjs';

export const CASE_COMPLETION_POLICY = '通过后完成';
const text = value => String(value ?? '').trim();
export const isCaseCompletionTask = task => task?.quantity_source === '逐项用例' && task.test_completion_policy === CASE_COMPLETION_POLICY;

export function caseDefinitionReady(row) {
  if (!text(row?.content)) return false;
  try { validateDefinitionSteps(row?.uat_steps); return true; } catch { return false; }
}

const definitionKeys = ['stepType', 'system', 'activity', 'endpoint', 'method', 'fields', 'sample', 'expected', 'expectedResponse'];
const definition = row => JSON.stringify({ content: text(row?.content), steps: (row?.uat_steps || []).map(step =>
  ({ ...Object.fromEntries(definitionKeys.map(key => [key, text(step[key])])), noRequestBody: step.noRequestBody === true })),
});

export function testTaskParents(data) {
  return data.tasks.filter(task => activeTask(task) && !isDirectRoot(task) && task.node_type !== '实施动作' && task.measure !== '数量' &&
    (data.tasks.some(child => child.parent_id === task.task_id) || !task.actual_start && !task.actual_finish && !data.quantities.some(event => event.task_id === task.task_id)));
}

function normalizeCase(data, input, task, { allowDraft = false } = {}) {
  const owner = input.owner_id ? activeExecutionMembers(data).find(member => member.member_id === input.owner_id) : null;
  if (input.owner_id && !owner && input.owner_id !== data.tests.find(row => row.record_id === input.record_id)?.owner_id)
    throw Error('用例负责人已停用，请重新选择');
  const steps = (input.uat_steps || []).filter(step => Object.entries(step).some(([key, value]) => !['id', 'stepType'].includes(key) && text(value)))
    .map(step => ({ ...step, id: step.id || uid('STEP'), activity: text(step.activity), expected: text(step.expected) }));
  const row = { ...input, record_id: input.record_id || uid('CASE'), task_id: task.task_id,
    content: text(input.content), category: text(input.category), active: input.active || '是',
    uat_steps: steps, owner_id: owner?.member_id || input.owner_id || '', owner_name: owner?.name || text(input.owner_name),
  };
  delete row.localId;
  if (!row.content || !row.category) throw Error('请填写用例名称和分类');
  if (data.projectOptions?.inactive?.testKinds?.includes(row.category) && row.category !== data.tests.find(item => item.record_id === row.record_id)?.category)
    throw Error('该用例分类已停用，请重新选择');
  if (!allowDraft) validateDefinitionSteps(row.uat_steps);
  if (steps.some(step => !step.activity)) throw Error('请填写每个步骤的操作内容，或移除该步骤');
  if (row.planned_date && (!validDate(row.planned_date) || row.planned_date > task.planned_finish))
    throw Error('用例计划日期须有效且不能晚于所属任务期限');
  validateRow('tests', row, data);
  return row;
}

const draftData = data => ({ ...data, tasks: structuredClone(data.tasks), tests: [...data.tests], quantities: [...data.quantities], project: { ...data.project }, journal: [...(data.journal || [])] });
function latestCompletionDate(data, task) {
  const revoked = new Set(data.quantities.filter(row => row.execution_kind === '撤销确认').map(row => row.reverses_id));
  const cases = new Map(data.tests.filter(row => row.task_id === task.task_id && row.active === '是').map(row => [row.record_id, row]));
  return data.quantities.filter(row => row.task_id === task.task_id && row.execution_kind === '完成确认' &&
    cases.has(row.test_case_id) && !revoked.has(row.record_id) && caseState(cases.get(row.test_case_id), data).confirmed)
    .map(row => row.business_date).sort().at(-1);
}
function accept(data, draft) {
  acceptPlanTasks(data, draft.tasks);
  data.tests = draft.tests;
  data.quantities = draft.quantities;
  data.project.current_plan_version = draft.project.current_plan_version;
  data.journal = draft.journal;
}

export function createCaseTestTask(data, { task: input, cases }) {
  if (!input?.parent_id || !testTaskParents(data).some(row => row.task_id === input.parent_id)) throw Error('请选择本项目的有效主归属节点');
  if (!Array.isArray(cases) || !cases.length) throw Error('请先添加至少一条具体测试用例');
  const draft = draftData(data);
  const owner = input.owner_id ? activeExecutionMembers(draft).find(member => member.member_id === input.owner_id) : null;
  if (input.owner_id && !owner) throw Error('请选择在用项目成员作为任务负责人');
  const task = savePlanNode(draft, { ...input, node_type: '实施动作', applicability: '适用', status: '未开始',
    measure: '数量', quantity_source: '逐项用例', planned_quantity: cases.length, quantity_precision: 0, unit: '项',
    test_completion_policy: CASE_COMPLETION_POLICY, actual_start: null, actual_finish: null,
    owner_id: owner?.member_id || '', owner_name: owner?.name || text(input.owner_name),
  });
  const rows = cases.map(input => normalizeCase(draft, { ...input, active: '是', definition_revision: 1 }, task));
  draft.tests.push(...rows);
  validateExecutions(draft.tasks, draft.quantities, draft.tests);
  accept(data, draft);
  return { task: data.tasks.find(row => row.task_id === task.task_id), cases: rows };
}

export function saveCaseTestPlan(data, taskId, input) {
  const original = testExecutionTasks(data).find(task => task.task_id === taskId && task.quantity_source === '逐项用例');
  if (!original) throw Error('原逐项测试任务不存在或已停用');
  const draft = draftData(data);
  const owner = input.owner_id ? activeExecutionMembers(draft).find(member => member.member_id === input.owner_id) : null;
  if (input.owner_id && !owner && input.owner_id !== original.owner_id) throw Error('请选择在用项目成员作为负责人');
  const task = savePlanNode(draft, { ...original, ...input, measure: original.measure, quantity_source: original.quantity_source,
    planned_quantity: draft.tests.filter(row => row.task_id === taskId && row.active === '是').length,
    unit: original.unit, test_completion_policy: original.test_completion_policy,
    owner_id: owner?.member_id || input.owner_id || '', owner_name: owner?.name || text(input.owner_name),
  });
  validateExecutions(draft.tasks, draft.quantities, draft.tests);
  accept(data, draft);
  return task;
}

export function saveCaseDefinition(data, taskId, input) {
  const original = testExecutionTasks(data).find(task => task.task_id === taskId && task.quantity_source === '逐项用例');
  if (!original) throw Error('原逐项测试任务不存在或已停用');
  const existing = data.tests.find(row => row.record_id === input.record_id);
  if (existing && existing.task_id !== taskId) throw Error('用例不能移到其他任务');
  const draft = draftData(data), task = draft.tasks.find(row => row.task_id === taskId);
  const row = normalizeCase(draft, { ...existing, ...input }, task, { allowDraft: !!existing || !isCaseCompletionTask(task) });
  if (isCaseCompletionTask(task)) row.definition_revision = existing
    ? (existing.definition_revision || 0) + (definition(existing) !== definition(row) ? 1 : 0)
    : 1;
  const index = draft.tests.findIndex(item => item.record_id === row.record_id);
  if (index >= 0) draft.tests[index] = row; else draft.tests.push(row);
  task.planned_quantity = draft.tests.filter(item => item.task_id === taskId && item.active === '是').length;
  if (!task.planned_quantity) throw Error('至少保留一项有效用例');
  const progress = quantityState(task, draft.quantities, draft.tests);
  if (task.status === '已完成' && progress.completed !== progress.planned) {
    if (progressHolds(draft, taskId).length) throw Error('任务进度待复核，请先处理关联问题再调整完成范围');
    draft.journal.unshift({ id: uid('LOG'), time: projectBusinessDay(draft), task_id: taskId, text: `测试用例范围调整，任务重新打开；原完成日期 ${task.actual_finish}` });
    task.status = '进行中'; task.actual_finish = null;
  }
  if (isCaseCompletionTask(task) && task.status !== '已完成' && progress.completed === progress.planned) {
    try {
      assertCompletionReady(draft, taskId);
      task.actual_finish = latestCompletionDate(draft, task);
      task.status = '已完成';
    } catch { /* Keep the explicit issue hold; editing scope does not release it. */ }
  }
  validateExecutions(draft.tasks, draft.quantities, draft.tests);
  draft.project.current_plan_version++;
  accept(data, draft);
  return row;
}

export function completeCaseTest(data, input, { confirmPassed = true } = {}) {
  const draft = draftData(data);
  const task = testExecutionTasks(draft).find(row => row.task_id === input.task_id && row.quantity_source === '逐项用例');
  const testCase = draft.tests.find(row => row.record_id === input.test_case_id && row.task_id === task?.task_id && row.active === '是');
  if (!task || !testCase) throw Error('请选择有效的测试任务和用例');
  if (isCaseCompletionTask(task) && !caseDefinitionReady(testCase)) throw Error('请先完善本用例的操作步骤、预期结果与接口 URL / 请求报文');
  if (!validDate(input.business_date) || input.business_date > projectBusinessDay(draft)) throw Error('实际执行日期须有效且不能在未来');
  const current = caseState(testCase, draft);
  if (current.last && input.business_date < current.last.business_date) throw Error('本轮复测日期不能早于上一轮执行日期');
  if (!['通过', '失败', '受阻'].includes(input.test_result)) throw Error('请选择实际测试结果');
  const wasComplete = task.status === '已完成';
  const previousFinish = task.actual_finish;
  if (wasComplete && progressHolds(draft, task.task_id).length) throw Error('任务进度待复核，请先从关联问题完成进度复核');
  // Stage the whole round before applying it: a failed retest must revoke the
  // old confirmation without making the intermediate completed task invalid.
  task.status = '进行中'; task.actual_finish = null;
  const own = draft.quantities.filter(row => row.test_case_id === testCase.record_id);
  const revoked = new Set(own.filter(row => row.execution_kind === '撤销确认').map(row => row.reverses_id));
  for (const confirmation of own.filter(row => row.execution_kind === '完成确认' && !revoked.has(row.record_id))) {
    if (input.business_date < confirmation.business_date) throw Error('本轮复测日期不能早于上次完成确认');
    addExecution(draft, { task_id: task.task_id, test_case_id: testCase.record_id, record_kind: '实际执行',
      execution_kind: '撤销确认', business_date: input.business_date, performed_by: input.performed_by,
      reverses_id: confirmation.record_id, reason: '以本轮实际测试结果重新确认',
    });
  }
  const snapshot = runSnapshot(testCase, Object.fromEntries((input.uat_steps || []).map(step => [step.id, step])));
  const run = addExecution(draft, { ...input, quantity: undefined, record_kind: '实际执行', execution_kind: '用例执行',
    attempt: Math.max(0, ...own.filter(row => row.execution_kind === '用例执行').map(row => row.attempt || 0)) + 1,
    case_definition_revision: testCase.definition_revision || 0,
    work_confirmed: input.test_result === '通过' && confirmPassed,
    uat_steps: snapshot,
  });
  let confirmation;
  if (input.test_result === '通过' && confirmPassed) confirmation = addExecution(draft, { task_id: task.task_id, test_case_id: testCase.record_id,
    record_kind: '实际执行', execution_kind: '完成确认', business_date: input.business_date, performed_by: input.performed_by,
    confirms_run_id: run.record_id,
  });
  task.actual_start = [task.actual_start, input.business_date].filter(Boolean).sort()[0];
  const progress = quantityState(task, draft.quantities, draft.tests);
  let completionPending = '';
  if (progress.completed === progress.planned) {
    const completionDate = latestCompletionDate(draft, task);
    try {
      assertCompletionReady(draft, task.task_id); task.status = '已完成';
      // A passing recheck of an already finished scope is verification, not a
      // second task completion. Backfilled case results use the latest date.
      task.actual_finish = wasComplete && previousFinish ? previousFinish : completionDate;
    }
    catch (error) { completionPending = error.message; }
  }
  if (wasComplete && task.status !== '已完成') draft.journal.unshift({ id: uid('LOG'), time: input.business_date, task_id: task.task_id,
    text: `测试复测后任务重新打开；原完成日期 ${data.tasks.find(row => row.task_id === task.task_id).actual_finish}` });
  validateExecutions(draft.tasks, draft.quantities, draft.tests);
  accept(data, draft);
  return { run, confirmation, progress, completionPending };
}

export function testCaseList(data, taskId, { query = '', status = 'all', page = 0, pageSize = 20 } = {}) {
  const task = data.tasks.find(row => row.task_id === taskId), needle = text(query).toLocaleLowerCase();
  const all = data.tests.filter(row => row.task_id === taskId).map(row => {
    const state = caseState(row, data), definitionReady = caseDefinitionReady(row);
    const stale = isCaseCompletionTask(task) && state.last && (state.last.case_definition_revision || 0) !== (row.definition_revision || 0);
    const status = row.active !== '是' ? 'inactive' : !state.last || stale ? 'pending' :
      state.last.test_result === '通过' ? 'passed' : state.last.test_result === '失败' ? 'failed' : 'blocked';
    return { row, ...state, definitionReady, status, stale };
  });
  const filtered = all.filter(item => (!needle || [item.row.content, item.row.category, item.row.owner_name,
    item.row.source_issue_no, item.row.source_sheet, item.row.notes].some(value => text(value).toLocaleLowerCase().includes(needle))) &&
    (status === 'all' || status === 'draft' ? status === 'all' || item.row.active === '是' && !item.definitionReady :
      status === 'confirmed' ? item.row.active === '是' && item.confirmed : item.status === status));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)), currentPage = Math.min(Math.max(0, page), pages - 1);
  return { rows: filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize), total: filtered.length, pages, page: currentPage,
    counts: { total: all.filter(item => item.row.active === '是').length,
      executed: all.filter(item => item.row.active === '是' && item.last && !item.stale).length,
      passed: all.filter(item => item.row.active === '是' && item.status === 'passed').length,
      confirmed: all.filter(item => item.row.active === '是' && item.confirmed).length,
      failed: all.filter(item => item.row.active === '是' && ['failed', 'blocked'].includes(item.status)).length,
      draft: all.filter(item => item.row.active === '是' && !item.definitionReady).length },
    strict: isCaseCompletionTask(task),
  };
}
