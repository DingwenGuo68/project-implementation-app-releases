import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo } from '../src/data.mjs';
import { addExecution, caseState, testProgress } from '../src/domain.mjs';
import { holdProgress } from '../src/progress-impact.mjs';
import { recordVerification } from '../src/linked-work.mjs';
import { quantityState, validateExecutions } from '../data-model/engineering/rules.mjs';
import { caseDefinitionReady, completeCaseTest, createCaseTestTask, saveCaseDefinition, testCaseList } from '../src/test-case-workflow.mjs';

const definition = (name = '校验入库请求') => ({ content: name, category: '接口', owner_id: 'U4',
  uat_steps: [{ id: `STEP-${name}`, stepType: '现场操作', activity: `执行 ${name}`, expected: '任务状态与请求一致' }],
});
function setup(count = 1) {
  const data = makeDemo();
  const result = createCaseTestTask(data, { task: { name: '具体用例回归', parent_id: data.tasks.find(row => row.wbs === '8.2').task_id,
    planned_start: '2026-09-21', planned_finish: '2026-10-09', owner_id: 'U4', planned_quantity: 999,
  }, cases: Array.from({ length: count }, (_, index) => definition(`用例 ${index + 1}`)) });
  return { data, ...result };
}
const run = (data, task, testCase, result = '通过', date = '2026-09-28') => completeCaseTest(data, {
  task_id: task.task_id, test_case_id: testCase.record_id, test_result: result,
  performed_by: 'U4', business_date: date, environment: '',
});

test('specific cases generate one task and the target is derived without executions or supplied numbers', () => {
  const { data, task, cases } = setup(2);
  assert.equal(task.test_completion_policy, '通过后完成');
  assert.equal(task.quantity_source, '逐项用例');
  assert.equal(task.planned_quantity, 2);
  assert.ok(cases.every(row => row.task_id === task.task_id && row.owner_name === '陈工' && row.definition_revision === 1));
  assert.equal(data.quantities.filter(row => row.task_id === task.task_id).length, 0);
  assert.deepEqual(testProgress(task, data), { planned: 2, completed: 0, ratio: 0, overTarget: false });
});

test('invalid case definitions reject task creation atomically', () => {
  const data = makeDemo(), original = structuredClone(data);
  const input = { task: { name: '不完整用例', parent_id: data.tasks.find(row => row.wbs === '8.2').task_id, planned_finish: '2026-10-09' },
    cases: [{ ...definition(), uat_steps: [{ activity: '操作', expected: '' }] }],
  };
  assert.throws(() => createCaseTestTask(data, input), /预期结果/);
  assert.deepEqual(data, original);
  assert.throws(() => createCaseTestTask(data, { ...input, cases: [] }), /至少一条/);
  assert.deepEqual(data, original);
});

test('failed or blocked tests are executed but never passed-complete; all passing cases complete the task', () => {
  const { data, task, cases } = setup(2);
  run(data, task, cases[0]);
  run(data, task, cases[1], '失败');
  assert.equal(testProgress(task, data).completed, 1);
  assert.equal(task.status, '进行中');
  const list = testCaseList(data, task.task_id);
  assert.equal(list.counts.executed, 2);
  assert.equal(list.counts.failed, 1);
  assert.equal(list.counts.confirmed, 1);
  run(data, task, cases[1], '受阻');
  assert.equal(testProgress(task, data).completed, 1);
  run(data, task, cases[1]);
  assert.equal(testProgress(task, data).completed, 2);
  assert.equal(task.status, '已完成');
  assert.equal(task.actual_finish, '2026-09-28');
});

test('retests append history and revoke old completion without counting a case twice', () => {
  const { data, task, cases: [testCase] } = setup();
  const first = run(data, task, testCase);
  const firstSnapshot = structuredClone(first.run);
  run(data, task, testCase);
  assert.equal(testProgress(task, data).completed, 1);
  assert.equal(data.quantities.filter(row => row.test_case_id === testCase.record_id && row.execution_kind === '撤销确认').length, 1);
  run(data, task, testCase, '失败');
  assert.equal(testProgress(task, data).completed, 0);
  assert.equal(task.status, '进行中');
  assert.equal(task.actual_finish, null);
  assert.deepEqual(data.quantities.find(row => row.record_id === first.run.record_id), firstSnapshot);
  run(data, task, testCase);
  assert.equal(testProgress(task, data).completed, 1);
  assert.equal(task.status, '已完成');
  assert.equal(caseState(testCase, data).last.attempt, 4);
  validateExecutions(data.tasks, data.quantities, data.tests);
});

test('manual confirmations and numbers cannot bypass strict latest passing results', () => {
  const { data, task, cases: [testCase] } = setup();
  const failed = run(data, task, testCase, '失败');
  const original = structuredClone(data);
  assert.throws(() => addExecution(data, { task_id: task.task_id, test_case_id: testCase.record_id,
    record_kind: '实际执行', execution_kind: '完成确认', business_date: '2026-09-28', performed_by: 'U4', confirms_run_id: failed.run.record_id,
  }), /最近一轮已通过/);
  assert.throws(() => addExecution(data, { task_id: task.task_id, record_kind: '实际执行', execution_kind: '数量确认', business_date: '2026-09-28', performed_by: 'U4', quantity: 1, unit: '项' }), /手工数量/);
  assert.deepEqual(data, original);
});

test('imported incomplete definitions stay draft and can be completed later without fabricating a result', () => {
  const { data, task, cases: [testCase] } = setup();
  testCase.uat_steps = [];
  const original = structuredClone(data);
  assert.throws(() => run(data, task, testCase), /完善/);
  assert.deepEqual(data, original);
  const saved = saveCaseDefinition(data, task.task_id, { ...testCase, notes: '原表未提供测试步骤' });
  assert.equal(caseDefinitionReady(saved), false);
  assert.equal(testCaseList(data, task.task_id, { status: 'draft' }).total, 1);
  const ready = saveCaseDefinition(data, task.task_id, { ...saved, uat_steps: definition().uat_steps });
  assert.equal(caseDefinitionReady(ready), true);
  run(data, task, ready);
  assert.equal(testProgress(task, data).completed, 1);
});

test('substantive definition changes invalidate current completion but owner and notes edits do not', () => {
  const { data, task, cases: [testCase] } = setup();
  const first = run(data, task, testCase);
  const originalRun = structuredClone(first.run);
  const metadata = saveCaseDefinition(data, task.task_id, { ...testCase, owner_id: 'U2', notes: '增加说明' });
  assert.equal(metadata.definition_revision, 1);
  assert.equal(caseState(metadata, data).confirmed, true);
  assert.equal(task.status, '已完成');
  const revised = saveCaseDefinition(data, task.task_id, { ...metadata,
    uat_steps: metadata.uat_steps.map(step => ({ ...step, expected: '新的验收条件' })),
  });
  assert.equal(revised.definition_revision, 2);
  assert.equal(caseState(revised, data).confirmed, false);
  assert.equal(task.status, '进行中');
  assert.equal(testCaseList(data, task.task_id).rows[0].stale, true);
  assert.deepEqual(data.quantities.find(row => row.record_id === first.run.record_id), originalRun);
  const original = structuredClone(data);
  assert.throws(() => addExecution(data, { task_id: task.task_id, test_case_id: revised.record_id, record_kind: '实际执行', execution_kind: '完成确认',
    business_date: '2026-09-28', performed_by: 'U4', confirms_run_id: first.run.record_id }), /最近一轮/);
  assert.deepEqual(data, original);
  run(data, task, revised);
  assert.equal(caseState(revised, data).confirmed, true);
});

test('adding a case reopens the task and disabling the only unfinished case completes the remaining scope', () => {
  const { data, task, cases: [testCase] } = setup();
  run(data, task, testCase);
  const added = saveCaseDefinition(data, task.task_id, definition('补充用例'));
  assert.equal(task.planned_quantity, 2);
  assert.equal(task.status, '进行中');
  const events = structuredClone(data.quantities);
  saveCaseDefinition(data, task.task_id, { ...added, active: '否' });
  assert.equal(task.planned_quantity, 1);
  assert.equal(task.status, '已完成');
  assert.equal(task.actual_finish, '2026-09-28');
  assert.deepEqual(data.quantities, events);
});

test('backfilled final cases use the latest necessary completion day and later passing rechecks do not move it', () => {
  const { data, task, cases } = setup(2);
  run(data, task, cases[0], '通过', '2026-09-27');
  run(data, task, cases[1], '通过', '2026-09-26');
  assert.equal(task.actual_finish, '2026-09-27');
  run(data, task, cases[1], '通过', '2026-09-28');
  assert.equal(task.actual_finish, '2026-09-27');
  const original = structuredClone(data);
  assert.throws(() => run(data, task, cases[1], '失败', '2026-09-27'), /早于上一轮/);
  assert.deepEqual(data, original);
});

test('issue progress holds remain explicit while results save, and completed held scope cannot be silently rewritten', () => {
  const { data, task, cases: [testCase] } = setup();
  const issue = data.issues.find(row => !['已关闭', '已作废'].includes(row.status));
  const hold = holdProgress(data, issue.issue_id, task.task_id);
  const saved = run(data, task, testCase);
  assert.match(saved.completionPending, /待复核/);
  assert.equal(task.status, '进行中');
  assert.equal(hold.status, '有效');
  hold.status = '已解除';
  saveCaseDefinition(data, task.task_id, { ...testCase, notes: '复核后的范围确认' });
  assert.equal(task.status, '已完成');
  hold.status = '有效';
  const original = structuredClone(data);
  assert.throws(() => saveCaseDefinition(data, task.task_id, { ...testCase, content: '改变测试范围' }), /待复核/);
  assert.deepEqual(data, original);
});

test('case search, filters and paging support hundreds of cases without duplicating records', () => {
  const { data, task, cases } = setup(45);
  cases[25].source_issue_no = '336'; cases[25].source_sheet = '生产问题';
  run(data, task, cases[25], '失败');
  assert.equal(testCaseList(data, task.task_id).rows.length, 20);
  assert.equal(testCaseList(data, task.task_id, { page: 2 }).rows.length, 5);
  const selected = testCaseList(data, task.task_id, { query: '336', status: 'failed', page: 2 });
  assert.equal(selected.total, 1);
  assert.equal(selected.page, 0);
  assert.equal(selected.rows[0].row.record_id, cases[25].record_id);
  assert.equal(data.tests.filter(row => row.task_id === task.task_id).length, 45);
});

test('non-release upgrade verification shares the strict case transaction and respects explicit completion choice', () => {
  const { data, task, cases: [testCase] } = setup();
  recordVerification(data, 'tests', testCase.record_id, { result: '通过', date: '2026-09-28', performer: '李工', confirm: true });
  assert.equal(task.status, '已完成');
  assert.equal(quantityState(task, data.quantities, data.tests).completed, 1);
  recordVerification(data, 'tests', testCase.record_id, { result: '失败', date: '2026-09-28', performer: '李工', confirm: true });
  assert.equal(task.status, '进行中');
  assert.equal(quantityState(task, data.quantities, data.tests).completed, 0);
  recordVerification(data, 'tests', testCase.record_id, { result: '通过', date: '2026-09-28', performer: '李工', confirm: false });
  assert.equal(caseState(testCase, data).last.test_result, '通过');
  assert.equal(caseState(testCase, data).confirmed, false);
});

const apiDefinition = () => ({ content: '两步接口联调', category: '内部接口', owner_id: 'U4', uat_steps: [
  { id: 'API-CREATE', stepType: '接口调用', activity: '创建订单', expected: '返回订单编号', endpoint: 'https://example.test/api/orders',
    method: 'POST', sample: '{\n  "code": "QA-1"\n}', expectedResponse: '{"id":"QA-1"}' },
  { id: 'API-QUERY', stepType: '接口调用', activity: '查询订单', expected: '返回订单状态', endpoint: '/api/orders/QA-1',
    method: 'GET', noRequestBody: true, expectedResponse: '{"status":"new"}' },
] });
function setupApi() {
  const data = makeDemo();
  return { data, ...createCaseTestTask(data, { task: { name: '接口联调任务', parent_id: data.tasks.find(row => row.wbs === '8.2').task_id,
    planned_start: '2026-09-21', planned_finish: '2026-10-09', owner_id: 'U4' }, cases: [apiDefinition()] }) };
}
function apiRun(task, testCase, fields = {}) {
  return { task_id: task.task_id, test_case_id: testCase.record_id, test_result: '通过', performed_by: 'U4', business_date: '2026-09-28',
    uat_steps: testCase.uat_steps.map(step => ({ id: step.id, actualEndpoint: step.endpoint, actualMethod: step.method,
      ...(step.noRequestBody ? { noRequest: true } : { request: step.sample }), response: step.expectedResponse, statusCode: '200' })), ...fields };
}

test('multi-step API creation stores URL, method, formatted body and no-body templates atomically', () => {
  const { data, task, cases: [testCase] } = setupApi();
  assert.deepEqual(testCase.uat_steps, apiDefinition().uat_steps);
  assert.equal(caseDefinitionReady(testCase), true);
  assert.equal(task.planned_quantity, 1);
  assert.equal(data.quantities.filter(row => row.task_id === task.task_id).length, 0);
  for (const remove of ['endpoint', 'sample']) {
    const before = structuredClone(data), invalid = apiDefinition();
    delete invalid.uat_steps[0][remove];
    assert.throws(() => createCaseTestTask(data, { task: { name: '缺少接口内容', parent_id: task.parent_id, planned_finish: task.planned_finish },
      cases: [invalid] }), remove === 'endpoint' ? /URL/ : /请求报文/);
    assert.deepEqual(data, before);
  }
});

test('API executions reject missing or disguised evidence and preserve each round independently', () => {
  const { data, task, cases: [testCase] } = setupApi();
  const base = apiRun(task, testCase), before = structuredClone(data);
  for (const evidence of [undefined, [], [{ id: 'API-CREATE', stepType: '现场操作', observed: '不能绕过' }]]) {
    assert.throws(() => addExecution(data, { ...base, uat_steps: evidence, record_kind: '实际执行', execution_kind: '用例执行' }), /实际接口地址/);
    assert.deepEqual(data, before);
  }
  const missingResponse = { ...base, uat_steps: base.uat_steps.map(step => ({ ...step, response: '' })) };
  assert.throws(() => completeCaseTest(data, missingResponse), /响应报文/);
  assert.deepEqual(data, before);
  const first = completeCaseTest(data, base), frozen = structuredClone(first.run);
  assert.equal(first.run.uat_steps[0].actualMethod, 'POST');
  assert.equal(first.run.uat_steps[0].statusCode, '200');
  assert.equal(task.status, '已完成');
  const failed = completeCaseTest(data, { ...base, test_result: '失败', uat_steps: base.uat_steps.map(step => ({ ...step,
    statusCode: '503', response: '{"error":"unavailable"}' })) });
  assert.equal(failed.run.attempt, 2);
  assert.equal(task.status, '进行中');
  assert.deepEqual(data.quantities.find(row => row.record_id === frozen.record_id), frozen);
  assert.equal(failed.run.uat_steps[0].statusCode, '503');
  const repeated = structuredClone(data);
  assert.throws(() => completeCaseTest(data, missingResponse), /响应报文/);
  assert.deepEqual(data, repeated);
});

test('API method and no-body definition revisions freeze old evidence without changing metadata edits', () => {
  const { data, task, cases: [testCase] } = setupApi();
  const first = completeCaseTest(data, apiRun(task, testCase)), frozen = structuredClone(first.run);
  const metadata = saveCaseDefinition(data, task.task_id, { ...testCase, notes: '仅补充说明',
    uat_steps: testCase.uat_steps.map(step => step.id === 'API-CREATE' ? { ...step, noRequestBody: false } : step) });
  assert.equal(metadata.definition_revision, 1);
  assert.equal(caseState(metadata, data).confirmed, true);
  const updated = saveCaseDefinition(data, task.task_id, { ...metadata,
    uat_steps: metadata.uat_steps.map(step => step.id === 'API-CREATE' ? { ...step, method: 'PUT' } : step) });
  assert.equal(updated.definition_revision, 2);
  assert.equal(task.status, '进行中');
  assert.deepEqual(data.quantities.find(row => row.record_id === frozen.record_id), frozen);
  assert.equal(frozen.uat_steps[0].method, 'POST');
  const next = completeCaseTest(data, apiRun(task, updated));
  assert.equal(next.run.uat_steps[0].method, 'PUT');
  assert.equal(next.run.uat_steps[0].actualMethod, 'PUT');
});

test('legacy API method stays absent and incomplete definitions can remain drafts for later completion', () => {
  const { data, task, cases: [testCase] } = setupApi();
  testCase.uat_steps.forEach(step => { delete step.method; });
  const first = completeCaseTest(data, apiRun(task, testCase));
  assert.equal(Object.hasOwn(first.run.uat_steps[0], 'method'), false);
  assert.equal(Object.hasOwn(first.run.uat_steps[0], 'actualMethod'), false);
  const draft = saveCaseDefinition(data, task.task_id, { ...testCase,
    uat_steps: testCase.uat_steps.map(step => step.id === 'API-CREATE' ? { ...step, endpoint: '' } : step) });
  assert.equal(caseDefinitionReady(draft), false);
  const before = structuredClone(data);
  assert.throws(() => completeCaseTest(data, apiRun(task, draft)), /完善/);
  assert.deepEqual(data, before);
});
