import test from "node:test";
import assert from "node:assert/strict";
import { blankProject } from "../src/project-config.mjs";
import { dailyReferences, groupDailyImplementation } from "../src/daily-references.mjs";
import { completedTaskList, snapshot, dailyTaskLabels, dailyTaskDisplay } from "../src/domain.mjs";
import { suggestedTestEnvironment } from "../src/work-environment.mjs";

test("daily references reuse date-scoped facts and preserve archived counts", () => {
  const d = blankProject();
  d.project.timezone = "Europe/Lisbon";
  const day = "2026-11-16";
  const event = { task_id: "T", record_kind: "实际执行", business_date: day };
  d.tasks.push({ task_id: "T", name: "入库接口测试", actual_start: day });
  d.tests.push({ record_id: "C", content: "UAT01-01" });
  d.issues.push({ issue_id: "I", title: "标定", environment: "生产环境",
    occurred_at: "2026-11-15", registered_at: day, closed_at: day });
  d.issue_updates.push({ issue_id: "I", date: day, note: "今天复测" });
  d.issue_updates.push({ issue_id: "I", date: "2026-11-15", note: "昨天处理" });
  d.quantities.push({ ...event, record_id: "P", record_kind: "日计划" });
  d.quantities.push({ ...event, record_id: "H1", execution_kind: "数量确认", quantity: 1, unit: "台" });
  d.quantities.push({ ...event, record_id: "H2", execution_kind: "数量确认", quantity: 2, unit: "台" });
  d.quantities.push({ ...event, record_id: "V1", execution_kind: "用例执行", test_case_id: "C", environment: "测试环境", test_result: "失败" });
  d.quantities.push({ ...event, record_id: "V2", execution_kind: "发布验证", test_case_id: "C", environment: "生产环境", test_result: "通过" });
  d.quantities.push({ ...event, record_id: "V3", business_date: "2026-11-15", execution_kind: "发布验证" });

  const references = dailyReferences(d, day);
  assert.equal(references.implementation.length, 2);
  assert.match(references.implementation[1].detail, /2 条执行记录 · 3 台/);
  assert.equal(references.issues.length, 1);
  assert.match(references.issues[0].detail, /生产环境 · 登记、1 条处理进展、关闭/);
  assert.equal(references.issues[0].note, "今天复测");
  assert.deepEqual(references.verification.map(row => row.id), ["V1", "V2"]);
  assert.equal(references.verification[0].selection.executionId, "V1");
  assert.deepEqual(dailyReferences(d, "2026-11-14"), { implementation: [], issues: [], verification: [] });

  const now = new Date("2026-11-16T13:00:00Z");
  d.daily_records.push({ record_id: "NOTE-1", date: day, work_note: "协调入库接口" });
  d.daily_records.push({ record_id: "NOTE-OLD", date: "2026-11-15", work_note: "昨日补充" });
  const archived = snapshot(d, now);
  d.quantities.push({ ...event, record_id: "V4", execution_kind: "发布验证", environment: "生产环境" });
  d.daily_records.push({ record_id: "NOTE-2", date: day, work_note: "协调完成" });
  assert.equal(snapshot(d, now).referencedActivity.verification, 3);
  assert.equal(snapshot(d, now).referencedActivity.supplements, 2);
  assert.deepEqual(archived.referencedActivity, { implementation: 1, issues: 1, verification: 2, supplements: 1 });
});

test("daily implementation groups by task identity and opens dated hardware history", () => {
  const data = blankProject();
  const day = "2026-11-16";
  for (const area of ["A", "B"]) {
    data.scopes.push({ scope_id: area, name: area + "区货架", work_area: area + "区" });
    data.tasks.push({ task_id: area, name: "货架搭建", scope_id: area,
      wbs: area === "A" ? "7.2.1" : "7.2.2", category: "设备部署", actual_start: day });
    data.quantities.push({ task_id: area, record_id: "E-" + area, record_kind: "实际执行",
      execution_kind: "数量确认", business_date: day, quantity: 2, unit: "套" });
  }
  const references = dailyReferences(data, day).implementation;
  const groups = groupDailyImplementation(data, references, day);
  assert.equal(references.length, 4);
  assert.deepEqual(groups.map(row => row.title), ["7.2.1 货架搭建 · A区", "7.2.2 货架搭建 · B区"]);
  assert.ok(groups.every(row => row.details.length === 2 && row.route === "devices"));
  assert.deepEqual(groups[1].selection, { tab: "deployment", taskId: "B", detailView: "执行记录", executionDay: day });
});

test("only API cases suggest a default test environment", () => {
  assert.equal(suggestedTestEnvironment({ category: "外部接口" }), "测试环境");
  assert.equal(suggestedTestEnvironment({ content: "pretask" }, { name: "API 联调" }), "测试环境");
  assert.equal(suggestedTestEnvironment({ content: "导航" }, { name: "现场检查" }), "");
});

test("a quantity task contributes one final confirmation only on its recorded finish day", () => {
  const d = blankProject(), day = "2026-11-16";
  const task = { task_id: "RACK", wbs: "7.2.1", node_type: "实施动作", applicability: "适用",
    name: "货架搭建", work_area: "A区", measure: "数量", status: "进行中", planned_finish: "2026-11-18" };
  d.tasks.push(task);
  d.quantities.push({ record_id: "Q", task_id: task.task_id, record_kind: "实际执行",
    business_date: day, execution_kind: "数量确认", quantity: 60, unit: "套" });
  assert.equal(dailyReferences(d, day).implementation.length, 1);
  assert.deepEqual(completedTaskList(d, day), []);
  Object.assign(task, { status: "已完成", actual_finish: day });
  const list = completedTaskList(d, day);
  assert.deepEqual(list, [{ task_id: "RACK", wbs: "7.2.1", name: "货架搭建", area: "A区" }]);
  assert.deepEqual(completedTaskList(d, "2026-11-17"), []);
  task.name = "修订名称";
  assert.equal(list[0].name, "货架搭建");
});


test("daily deployment and test labels stay frozen across renames, unit and scope edits", () => {
  const d = blankProject();
  d.scopes.push({ scope_id: "S", name: "一期机器人" });
  const rows = [
    { task_id: "A", name: "入网与通信检查", unit: "台", scope_id: "S" },
    { task_id: "T", name: "入库测试", unit: "项", work_area: "测试区" },
  ];
  d.tasks.push(...rows);
  const payload = { deployments: [{ task_id: "A", unit: "台" }], tests: [{ task_id: "T", unit: "项" }] };
  const labels = dailyTaskLabels(d, payload, []);
  d.scopes[0].name = "二期";
  Object.assign(rows[0], { name: "新名称", unit: "组" });
  Object.assign(rows[1], { name: "调整后用例", work_area: "生产区" });
  assert.deepEqual(dailyTaskDisplay(payload.deployments[0], labels), { name: "入网与通信检查", scope: "一期机器人", unit: "台" });
  assert.deepEqual(dailyTaskDisplay(payload.tests[0], labels), { name: "入库测试", scope: "测试区", unit: "项" });
  assert.equal(dailyTaskLabels(d, payload, []).A.scope, "二期");
  assert.deepEqual(dailyTaskDisplay(payload.deployments[0]), { name: "A", scope: "", unit: "台" });
  assert.equal(dailyTaskDisplay(payload.tests[0], undefined, [{ task_id: "T", name: "当时用例" }]).name, "当时用例");
});
