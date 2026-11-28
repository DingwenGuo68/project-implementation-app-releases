import test from "node:test";
import assert from "node:assert/strict";
import { makeDemo, TODAY } from "../src/data.mjs";
import { snapshot, validateTask, taskState } from "../src/domain.mjs";
import { releaseLink } from "../src/linked-work.mjs";
import {
  seedDeploymentDemo,
  isDeployment,
  deploymentCandidates,
  deploymentConflict,
  deploymentProgress,
  deploymentItems,
  confirmation,
  recordDeployment,
  reverseDeployment,
  finishDeployment,
  configureDeployment,
  batchDevices,
  planDeploymentDay,
} from "../src/deployment.mjs";
const demo = () => seedDeploymentDemo(makeDemo(), TODAY);
const task = (d, id = "A2") => d.tasks.find((t) => t.task_id === id);
const settings = (d, id = "A2") => ({
  ...task(d, id),
  mode: "devices",
  device_ids: deploymentItems(d, id).map((c) => c.device_id),
});
test("existing ordinary action reuses its ID, plan and legacy 12 devices without duplicating tasks", () => {
  const d = makeDemo(),
    old = structuredClone(task(d, "A5")),
    count = d.tasks.length;
  const updated = configureDeployment(d, {
    ...old,
    scope_id: "SC1",
    mode: "devices",
    unit: "台",
    device_ids: d.devices.map((x) => x.device_id),
  });
  assert.equal(d.tasks.length, count);
  for (const field of [
    "task_id",
    "parent_id",
    "wbs",
    "planned_start",
    "planned_finish",
    "owner_id",
  ])
    assert.equal(updated[field], old[field]);
  assert.equal(updated.planned_quantity, 12);
  assert.equal(deploymentItems(d, old.task_id).length, 12);
  assert.equal(deploymentProgress(d, updated).completed, 0);
});
test("selecting configured action preserves completion and every execution ID", () => {
  const d = demo(),
    events = structuredClone(d.quantities),
    items = structuredClone(d.tests),
    count = d.tasks.length;
  configureDeployment(d, settings(d));
  assert.equal(d.tasks.length, count);
  assert.deepEqual(d.quantities, events);
  assert.deepEqual(d.tests, items);
  assert.equal(deploymentProgress(d, task(d)).completed, 80);
});
test("new same-name ordinary action is redirected to existing plan action", () => {
  const d = makeDemo(),
    input = {
      ...task(d, "A1"),
      task_id: undefined,
      mode: "devices",
      scope_id: "SC1",
      unit: "台",
      device_ids: ["D1"],
    };
  const before = structuredClone(d);
  assert.equal(deploymentConflict(d, input).task_id, "A1");
  assert.throws(() => configureDeployment(d, input), /已有同名/);
  assert.deepEqual(d, before);
});
test("legacy duplicate 8 of 12 record is discoverable and never overwritten or merged", () => {
  const d = makeDemo();
  const original = structuredClone(task(d, "A1"));
  Object.assign(task(d, "A1"), {status:"未开始", actual_start:null, actual_finish:null});
  configureDeployment(d, {
    ...original,
    scope_id: "SC1",
    mode: "devices",
    unit: "台",
    device_ids: d.devices.map((x) => x.device_id),
  });
  task(d, "A1").task_id = "LEGACY-DEP";
  for (const c of d.tests.filter((c) => c.task_id === "A1"))
    c.task_id = "LEGACY-DEP";
  d.tasks.push({ ...original, wbs: "7.6.99" });
  recordDeployment(
    d,
    "LEGACY-DEP",
    {
      date: TODAY,
      performer: "U2",
      item_ids: deploymentItems(d, "LEGACY-DEP")
        .slice(0, 8)
        .map((c) => c.record_id),
    },
    TODAY,
  );
  const input = {
    ...original,
    scope_id: "SC1",
    mode: "devices",
    unit: "台",
    device_ids: d.devices.map((x) => x.device_id),
  };
  const before = structuredClone(d);
  assert.equal(deploymentConflict(d, input).task_id, "LEGACY-DEP");
  assert.throws(() => configureDeployment(d, input), /已有同名/);
  assert.deepEqual(d, before);
  configureDeployment(d, settings(d, "LEGACY-DEP"));
  assert.equal(deploymentProgress(d, task(d, "LEGACY-DEP")).completed, 8);
  assert.deepEqual(
    task(d, "A1"),
    before.tasks.find((t) => t.task_id === "A1"),
  );
});
test("candidate list excludes tests, canceled actions and parent nodes", () => {
  const d = makeDemo();
  task(d, "A1").status = "已取消";
  task(d, "A2").applicability = "不适用";
  d.tasks.push({ ...task(d, "A3"), task_id: "CHILD", parent_id: "A3" });
  const ids = deploymentCandidates(d).map((t) => t.task_id);
  for (const id of ["A1", "A2", "A3", "TAPI", "TMAN"])
    assert(!ids.includes(id));
  assert(ids.includes("A4"));
  assert.throws(
    () => configureDeployment(d, { ...settings(d, "A4"), task_id: "MISSING" }),
    /已不存在/,
  );
  assert.throws(
    () => configureDeployment(d, settings(d, "TAPI")),
    /联调测试不能/,
  );
});
test("100 devices create three separately counted 100-device actions, no fixed AGV region", () => {
  const d = demo();
  assert.equal(d.devices.length, 100);
  assert.deepEqual(
    ["A1", "A2", "A3"].map(
      (id) => deploymentProgress(d, task(d, id)).completed,
    ),
    [100, 80, 20],
  );
  assert.equal(d.tests.filter((c) => c.category === "部署检查").length, 300);
  assert(d.devices.every((x) => !x.installed_location));
  assert(
    !confirmation(
      d,
      deploymentItems(d, "A2").find((c) => c.device_id === "D7"),
    ),
  );
});
test("batch completion counts device once and a repeat is rejected", () => {
  const d = demo(),
    item = deploymentItems(d, "A2").find((c) => !confirmation(d, c));
  const e = {
    date: TODAY,
    performer: "U2",
    item_ids: [item.record_id, item.record_id],
  };
  recordDeployment(d, "A2", e, TODAY);
  assert.equal(deploymentProgress(d, task(d)).completed, 81);
  assert.throws(
    () => recordDeployment(structuredClone(d), "A2", e, TODAY),
    /重复确认/,
  );
});
test("cross-action device confirmation rejected", () => {
  const d = demo();
  assert.throws(
    () =>
      recordDeployment(
        d,
        "A2",
        {
          date: TODAY,
          performer: "U2",
          item_ids: [deploymentItems(d, "A3")[0].record_id],
        },
        TODAY,
      ),
    /不属于/,
  );
});
test("cannot finish a deployment until target reached and blocker explicitly released", () => {
  const d = demo();
  assert.throws(() => finishDeployment(d, "A2", TODAY, TODAY), /解除阻隔/);
  const withoutBlocker = structuredClone(d);
  releaseLink(withoutBlocker, 'L1', TODAY, '检查执行条件具备');
  assert.throws(() => finishDeployment(withoutBlocker, "A2", TODAY, TODAY), /尚未/);
  const ids = deploymentItems(d, "A2")
    .filter((c) => !confirmation(d, c))
    .map((c) => c.record_id);
  recordDeployment(
    d,
    "A2",
    { date: TODAY, performer: "U2", item_ids: ids },
    TODAY,
  );
  assert.equal(task(d).status, "进行中");
  const facts = structuredClone(d);
  assert.throws(() => finishDeployment(d, "A2", TODAY, TODAY), /解除阻隔/);
  assert.deepEqual(d, facts);
  assert.equal(deploymentProgress(d, task(d)).completed, 100);
  releaseLink(d, 'L1', TODAY, '100台检查通过，已确认现场可继续执行');
  finishDeployment(d, "A2", TODAY, TODAY);
  assert.equal(taskState(task(d), d).finish, TODAY);
  assert.equal(d.links.find((l) => l.link_id === "L1").status, "已解除");
});
test("revoking a completed device reopens action and retains history", () => {
  const d = demo(),
    e = confirmation(d, deploymentItems(d, "A1")[0]);
  reverseDeployment(
    d,
    e.record_id,
    { date: TODAY, performer: "U2", reason: "误选" },
    TODAY,
  );
  assert.equal(deploymentProgress(d, task(d, "A1")).completed, 99);
  assert.equal(task(d, "A1").actual_finish, null);
  assert(d.quantities.some((x) => x.record_id === e.record_id));
  assert.throws(
    () =>
      reverseDeployment(
        structuredClone(d),
        e.record_id,
        { date: TODAY, performer: "U2", reason: "重复" },
        TODAY,
      ),
    /重复撤销/,
  );
});
test("numbered device append changes no existing action until explicitly assigned", () => {
  const d = demo();
  batchDevices(d, { scope_id: "SC1", prefix: "AGV-", start: 101, count: 1 });
  assert.equal(task(d, "A1").planned_quantity, 100);
  configureDeployment(d, {
    ...settings(d, "A1"),
    device_ids: d.devices.map((x) => x.device_id),
  });
  assert.equal(task(d, "A1").planned_quantity, 101);
  assert.equal(task(d, "A1").status, "进行中");
  assert.equal(deploymentProgress(d, task(d, "A1")).completed, 100);
});
test("duplicate device codes rejected without partial insertion", () => {
  const d = demo();
  assert.throws(
    () =>
      batchDevices(d, {
        scope_id: "SC1",
        prefix: "AGV-",
        start: 100,
        count: 2,
      }),
    /重复/,
  );
  assert.equal(d.devices.length, 100);
});
test("areas retain different denominators and cannot overreport", () => {
  const d = demo(),
    a = d.tasks.find((t) => t.scope_id === "RACK-A"),
    b = d.tasks.find((t) => t.scope_id === "RACK-B");
  recordDeployment(
    d,
    a.task_id,
    { date: TODAY, performer: "U3", quantity: 5 },
    TODAY,
  );
  assert.equal(deploymentProgress(d, a).completed, 47);
  assert.equal(deploymentProgress(d, b).completed, 10);
  assert.throws(
    () =>
      recordDeployment(
        d,
        a.task_id,
        { date: TODAY, performer: "U3", quantity: 20 },
        TODAY,
      ),
    /超过剩余/,
  );
});
test("manual correction preserves original and requires reason", () => {
  const d = demo(),
    a = d.tasks.find((t) => t.scope_id === "RACK-A"),
    e = d.quantities.find((e) => e.task_id === a.task_id);
  assert.throws(
    () =>
      reverseDeployment(
        structuredClone(d),
        e.record_id,
        { date: TODAY, performer: "U3", reason: "" },
        TODAY,
      ),
    /原因/,
  );
  reverseDeployment(
    d,
    e.record_id,
    { date: TODAY, performer: "U3", reason: "误填累计" },
    TODAY,
  );
  assert.equal(deploymentProgress(d, a).completed, 0);
});
test("ordinary completed action cannot be converted by discarding completion facts", () => {
  const d = makeDemo();
  const before = structuredClone(d);
  assert.throws(() => configureDeployment(d, {
    ...task(d, "A1"),
    scope_id: "SC1",
    mode: "devices",
    unit: "台",
    device_ids: d.devices.map((x) => x.device_id),
  }), /已有完成事实/);
  assert.deepEqual(d, before);
  assert.equal(task(d, "A1").status, "已完成");
  assert.equal(deploymentItems(d, "A1").length, 0);
});
test("mode changes or silent target edits blocked when execution exists", () => {
  const d = demo();
  assert.throws(
    () =>
      configureDeployment(structuredClone(d), {
        ...settings(d),
        mode: "quantity",
        target: 100,
      }),
    /不能直接改/,
  );
  assert.throws(
    () => validateTask({ ...task(d), planned_quantity: 80 }, d),
    /设置任务/,
  );
});
test("daily plan respects parent dates and target with same-date replacement", () => {
  const d = demo();
  planDeploymentDay(d, "A3", "2026-09-29", 60);
  planDeploymentDay(d, "A3", "2026-09-29", 50);
  planDeploymentDay(d, "A3", "2026-09-30", 50);
  assert.equal(
    d.quantities.filter((e) => e.task_id === "A3" && e.record_kind === "日计划")
      .length,
    2,
  );
  assert.throws(() => planDeploymentDay(d, "A3", "2026-10-01", 1), /合计不能/);
  assert.throws(
    () => planDeploymentDay(d, "A3", "2026-10-03", 1),
    /计划日期内/,
  );
});
test("new deployment work extends parent dates while preserving completion events", () => {
  const d = demo();
  const events=structuredClone(d.quantities);
  const task=configureDeployment(d, { ...settings(d), planned_finish: "2027-01-01" });
  assert.equal(d.tasks.find(t=>t.task_id===task.parent_id).planned_finish,"2027-01-01");
  assert.equal(d.tasks.find(t=>!t.parent_id&&t.major_no===task.major_no).planned_finish,"2027-01-01");
  assert.deepEqual(d.quantities,events);
});
test("daily deployment summaries stay separate from tests, contain only counts and remain frozen", () => {
  const d = demo(),
    s = snapshot(d);
  assert.equal(s.tests.length, 2);
  assert.equal(s.deployments.length, 5);
  assert.equal(s.deployments.find((x) => x.task_id === "A2").confirmed, 80);
  const e = deploymentItems(d, "A2").find((c) => !confirmation(d, c));
  recordDeployment(
    d,
    "A2",
    { date: TODAY, performer: "U2", item_ids: [e.record_id] },
    TODAY,
  );
  assert.equal(s.deployments.find((x) => x.task_id === "A2").confirmed, 80);
  assert(!JSON.stringify(s).includes("AGV-001"));
  assert(JSON.stringify(s).length < 8000);
});
