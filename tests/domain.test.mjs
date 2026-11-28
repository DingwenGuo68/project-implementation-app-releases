import test from "node:test";
import assert from "node:assert/strict";
import { makeDemo, TODAY } from "../src/data.mjs";
import {
  metrics,
  leafTasks,
  snapshot,
  overdue,
  testProgress,
  caseState,
  addExecution,
  testExecutionTasks,
  validateTask,
  validateRow,
  parseCSV,
  prepareDeliveryRecord,
} from "../src/domain.mjs";
import * as R from "../data-model/engineering/rules.mjs";
test("demo task tree and plan obey source ten nodes", () => {
  const d = makeDemo();
  R.validatePlan(d.tasks, d.links, d.milestones);
  assert.equal(d.tasks.filter((t) => !t.parent_id).length, 10);
  assert.equal(new Set(d.tasks.map((t) => t.task_id)).size, d.tasks.length);
});
test("parent tasks excluded from counts", () => {
  const d = makeDemo(),
    m = metrics(d);
  assert.equal(m.planned, 27);
  assert.equal(m.completed, 26);
  assert.equal(m.late, 1);
  assert.equal(m.overdue, 3);
  assert(!leafTasks(d).some((t) => t.task_id === "TPL-7.6"));
});
test("occurrence weekday is day one and sixth day is overdue", () => {
  const d = makeDemo();
  assert(!overdue(d.issues[0], d, "2026-09-25"));
  assert(overdue(d.issues[0], d, "2026-09-28"));
});
test("test day-plan edits move the original record and reject an occupied date atomically", () => {
  const data = makeDemo();
  const original = data.quantities.find(row => row.task_id === 'TMAN' && row.record_kind === '日计划');
  const actuals = data.quantities.filter(row => row.record_kind === '实际执行');
  addExecution(data, { ...original, business_date: '2026-10-02' });
  const before = structuredClone(data.quantities);
  assert.throws(() => addExecution(data, { ...original, business_date: '2026-10-02' }, { planId: original.record_id }), /目标日期已有日计划/);
  assert.deepEqual(data.quantities, before);
  const edited = addExecution(data, { ...original, business_date: '2026-10-01' }, { planId: original.record_id });
  assert.equal(edited.record_id, original.record_id);
  assert(!data.quantities.some(row => row.record_kind === '日计划' && row.task_id === 'TMAN' && row.business_date === original.business_date));
  assert.deepEqual(data.quantities.filter(row => row.record_kind === '实际执行'), actuals);
});
test("new or changed receipt facts cannot be future-dated, while unchanged legacy facts remain editable", () => {
  const data = makeDemo();
  const row = { ...data.deliveries[0], actual_date: '2026-12-01' };
  assert.throws(() => prepareDeliveryRecord(data, row), /实际到货日期/);
  assert.doesNotThrow(() => prepareDeliveryRecord(data, { ...row, actual_date: TODAY, planned_date: '2026-12-01' }));
  data.deliveries[0] = row;
  assert.doesNotThrow(() => prepareDeliveryRecord(data, { ...row, notes: '旧批次说明' }));
  assert.throws(() => prepareDeliveryRecord(data, { ...row, received_quantity: row.received_quantity + 1 }), /实际到货日期/);
});
test("calendar exception changes current counts", () => {
  const d = makeDemo();
  d.calendar.push({ date: "2026-09-28", is_workday: "否" });
  assert(!overdue(d.issues[0], d));
});
test("immutable compact daily snapshot remains stable after changes", () => {
  const d = makeDemo(),
    s = snapshot(d),
    str = JSON.stringify(s);
  d.issues[0].status = "已解决";
  d.tasks[0].planned_finish = "2027-01-01";
  assert.equal(JSON.stringify(s), str);
  assert(str.length < 8000);
  assert(!("tasks" in s));
  assert.equal(snapshot(d).metrics.open, 3);
});
test("manual quantity confirms not ordinary tasks", () => {
  const d = makeDemo(),
    before = metrics(d).today;
  addExecution(d, {
    task_id: "TMAN",
    record_kind: "实际执行",
    execution_kind: "数量确认",
    performed_by: 'U2',
    business_date: TODAY,
    quantity: 3,
    unit: "项",
  });
  assert.equal(
    testProgress(
      d.tasks.find((t) => t.task_id === "TMAN"),
      d,
    ).completed,
    8,
  );
  assert.equal(metrics(d).today, before);
});
test("failed test can have execution completion, retest no double-count", () => {
  const d = makeDemo();
  addExecution(d, {
    task_id: "TAPI",
    test_case_id: "C2",
    record_kind: "实际执行",
    execution_kind: "完成确认",
    performed_by: 'U2',
    business_date: TODAY,
  });
  addExecution(d, {
    task_id: "TAPI",
    test_case_id: "C2",
    record_kind: "实际执行",
    execution_kind: "用例执行",
    performed_by: 'U2',
    business_date: TODAY,
    test_result: "通过",
    attempt: 2,
  });
  assert.equal(
    testProgress(
      d.tasks.find((t) => t.task_id === "TAPI"),
      d,
    ).completed,
    2,
  );
  assert.equal(caseState(d.tests[1], d).last.test_result, "通过");
});
test("duplicate test completion rejected", () => {
  const d = makeDemo();
  assert.throws(
    () =>
      addExecution(d, {
        task_id: "TAPI",
        test_case_id: "C1",
        record_kind: "实际执行",
        execution_kind: "完成确认",
        performed_by: 'U2',
        business_date: TODAY,
      }),
    /多个有效/,
  );
});
test("manual correction cannot exceed original", () => {
  const d = makeDemo();
  assert.throws(
    () =>
      addExecution(d, {
        task_id: "TMAN",
        record_kind: "实际执行",
        execution_kind: "数量更正",
        performed_by: 'U2',
        business_date: TODAY,
        quantity: -6,
        unit: "项",
        reverses_id: "E4",
        reason: "误填",
      }),
    /超出/,
  );
});
test("daily plan after task finish rejected", () => {
  const d = makeDemo();
  assert.throws(
    () =>
      addExecution(d, {
        task_id: "TMAN",
        record_kind: "日计划",
        business_date: "2026-10-20",
        quantity: 3,
        unit: "项",
      }),
    /截止/,
  );
});
test("new records cannot target inactive test case; historic events remain valid", () => {
  const d = makeDemo();
  d.tests[0].active = "否";
  d.tasks.find((t) => t.task_id === "TAPI").planned_quantity = 3;
  assert.doesNotThrow(() =>
    R.validateExecutions(d.tasks, d.quantities, d.tests),
  );
  assert.throws(
    () =>
      addExecution(d, {
        task_id: "TAPI",
        test_case_id: "C1",
        record_kind: "实际执行",
        execution_kind: "用例执行",
        performed_by: 'U2',
        business_date: TODAY,
        test_result: "通过",
        attempt: 2,
      }),
    /不匹配/,
  );
});
test('test recording requires an active member ID and an explicit real result', () => {
  const d = makeDemo();
  d.members = d.members.filter(member => member.member_id !== 'U4');
  d.members.find(member => member.member_id === 'U3').active = '否';
  const before = structuredClone(d.quantities);
  const draft = { task_id: 'TAPI', test_case_id: 'C1', record_kind: '实际执行', execution_kind: '用例执行',
    business_date: TODAY, attempt: 2, test_result: '失败' };
  for (const performed_by of ['', 'U3', 'U4'])
    assert.throws(() => addExecution(d, { ...draft, performed_by }), /在用项目成员/);
  assert.throws(() => addExecution(d, { ...draft, performed_by: 'U2', test_result: '' }), /实际测试结果/);
  assert.deepEqual(d.quantities, before);
  const saved = addExecution(d, { ...draft, performed_by: 'U2', performer_name: '错误姓名' });
  assert.equal(saved.performed_by, 'U2');
  assert.equal(saved.performer_name, '李工');
  assert.equal(saved.test_result, '失败');
  assert.deepEqual(d.quantities.slice(0, -1), before);
});

test('new manual test execution cannot exceed remaining target and a rejected save is atomic', () => {
  const d = makeDemo(), before = structuredClone(d);
  const event = { task_id: 'TMAN', record_kind: '实际执行', execution_kind: '数量确认',
    business_date: TODAY, performed_by: 'U2', unit: '项' };
  assert.throws(() => addExecution(d, { ...event, quantity: 21 }), /超过剩余目标.*15 项/);
  assert.deepEqual(d, before);
  addExecution(d, { ...event, quantity: 15 });
  const task = d.tasks.find(t => t.task_id === 'TMAN');
  assert.equal(testProgress(task, d).completed, 20);
  const completed = structuredClone(d);
  assert.throws(() => addExecution(d, { ...event, quantity: 1 }), /超过剩余目标.*0 项/);
  assert.deepEqual(d, completed);
  Object.assign(task, { status: '已完成', actual_finish: TODAY });
  const finished = structuredClone(d);
  assert.throws(() => addExecution(d, { ...event, quantity: 1 }), /任务已确认完成/);
  assert.deepEqual(d, finished);
});

test('historical over-target quantities remain available for correction and do not block existing day plans', () => {
  const d = makeDemo(), task = d.tasks.find(t => t.task_id === 'TMAN');
  d.quantities.push({ record_id: 'legacy', task_id: task.task_id, record_kind: '实际执行',
    execution_kind: '数量确认', business_date: TODAY, performed_by: 'OLD', performer_name: '旧记录', quantity: 21, unit: task.unit });
  const prior = structuredClone(d.quantities.find(row => row.record_id === 'legacy'));
  const plan = addExecution(d, { task_id: task.task_id, record_kind: '日计划', business_date: TODAY, quantity: 3, unit: task.unit });
  assert.equal(plan.performed_by, undefined);
  assert.equal(d.quantities.filter(row => row.record_kind === '日计划' && row.task_id === task.task_id && row.business_date === TODAY).length, 1);
  addExecution(d, { task_id: task.task_id, record_kind: '实际执行', execution_kind: '数量更正', business_date: TODAY,
    performed_by: 'U2', quantity: -6, unit: task.unit, reverses_id: 'legacy', reason: '核对历史数量' });
  assert.equal(testProgress(task, d).completed, 20);
  assert.deepEqual(d.quantities.find(row => row.record_id === 'legacy'), prior);
});

test('test task selection excludes unavailable or hardware tasks and rejects unknown write IDs', () => {
  const d = makeDemo();
  assert.deepEqual(testExecutionTasks(d).map(t => t.task_id), ['TAPI', 'TMAN']);
  d.tasks.find(t => t.task_id === 'TAPI').applicability = '不适用';
  assert.deepEqual(testExecutionTasks(d).map(t => t.task_id), ['TMAN']);
  d.tasks.find(t => t.task_id === 'TMAN').category = '设备部署';
  assert.deepEqual(testExecutionTasks(d), []);
  const prior = structuredClone(d);
  assert.throws(() => addExecution(d, { task_id: 'missing', record_kind: '日计划', business_date: TODAY }), /原任务不存在/);
  assert.deepEqual(d, prior);
});
test("future actual dates rejected but late facts allowed", () => {
  const d = makeDemo(),
    t = {
      ...d.tasks.find((t) => t.task_id === "A2"),
      status: "已完成",
      actual_finish: "2026-09-29",
    };
  assert.throws(() => validateTask(t, d), /实际日期/);
  t.actual_finish = TODAY;
  assert.doesNotThrow(() => validateTask(t, d));
});
test("task preflight permits parent expansion without changing the saved plan", () => {
  const d = makeDemo(),
    t = {
      ...d.tasks.find((t) => t.task_id === "A3"),
      planned_finish: "2026-11-01",
    };
  const before=structuredClone(d);
  assert.doesNotThrow(() => validateTask(t, d));
  assert.deepEqual(d,before);
});
test("duplicate PM rejected", () =>
  assert.throws(
    () =>
      validateRow(
        "members",
        { name: "新PM", member_id: "U5", role: "项目经理" },
        makeDemo(),
      ),
    /一位/,
  ));
test("mobile devices cannot have fixed location", () =>
  assert.throws(
    () =>
      validateRow(
        "devices",
        { vehicle_no: "AGV1", mobility: "移动设备", installed_location: "A区" },
        makeDemo(),
      ),
    /固定安装位置/,
  ));
test("usable receipt quantity cannot exceed received", () =>
  assert.throws(
    () =>
      validateRow(
        "deliveries",
        { received_quantity: 2, usable_quantity: 3, actual_date: TODAY },
        makeDemo(),
      ),
    /不能超过/,
  ));
test("document submission requires link and rejects script URLs", () => {
  assert.throws(
    () =>
      validateRow("documents", { name: "清单", status: "已提交" }, makeDemo()),
    /链接/,
  );
  assert.throws(
    () =>
      validateRow(
        "documents",
        { name: "清单", link: "javascript:alert(1)" },
        makeDemo(),
      ),
    /http/,
  );
});
test("CSV preserves quoted commas, CRLF and BOM", () =>
  assert.deepEqual(parseCSV('\uFEFF名,列\r\n"地面,网络",值\r\n'), [
    ["名", "列"],
    ["地面,网络", "值"],
  ]));
test("changing issue status does not clear blockers", () => {
  const d = makeDemo(),
    before = d.links.filter(
      (l) => l.relation === "阻隔" && l.status === "有效",
    ).length;
  d.issues[0].status = "已解决";
  assert.equal(
    d.links.filter((l) => l.relation === "阻隔" && l.status === "有效").length,
    before,
  );
});
test("quantity mode switch rejected once execution exists", () => {
  const d = makeDemo();
  const t = {
    ...d.tasks.find((t) => t.task_id === "TMAN"),
    quantity_source: "逐项用例",
  };
  assert.throws(() => validateTask(t, d), /已有执行/);
});
