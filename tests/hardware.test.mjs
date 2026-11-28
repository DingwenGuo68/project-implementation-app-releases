import test from "node:test";
import assert from "node:assert/strict";
import { makeDemo, TODAY } from "../src/data.mjs";
import {
  seedDeploymentDemo,
  configureDeployment,
  batchDevices,
  deploymentProgress,
  deploymentItems,
} from "../src/deployment.mjs";
import {
  saveHardwareScope,
  scopeCategory,
  isConstructionScope,
  deviceNetworkPolicy,
  recordsNetwork,
  networkComplete,
  networkStatus,
  hardwareCategories,
} from "../src/hardware.mjs";
import { saveConfig, actionConfigs } from "../src/linked-work.mjs";
import { metrics, snapshot } from "../src/domain.mjs";
const demo = () => seedDeploymentDemo(makeDemo(), TODAY);
const scope = (d, extra = {}) =>
  saveHardwareScope(d, {
    name: "客户输送线",
    kind: "设备范围",
    hardware_category: "客户设备",
    device_kind: "输送线",
    planned_quantity: 3,
    unit: "段",
    network_policy: "入网由客户负责，可不记录",
    ...extra,
  });
const settings = (d, s, extra = {}) => ({
  name: "参数配置",
  scope_id: s.scope_id,
  parent_id: "TPL-7.6",
  owner_id: "U2",
  planned_start: "2026-09-28",
  planned_finish: "2026-10-02",
  mode: "overall",
  ...extra,
});
test("custom hardware group and human networking choice create no tasks, devices or progress facts", () => {
  const d = demo(),
    counts = [
      d.tasks.length,
      d.devices.length,
      d.tests.length,
      d.quantities.length,
    ],
    before = metrics(d);
  const s = scope(d);
  assert.equal(scopeCategory(s), "客户设备");
  assert.ok(hardwareCategories(d).includes("客户设备"));
  assert.equal(recordsNetwork(s.network_policy), false);
  assert.deepEqual(
    [d.tasks.length, d.devices.length, d.tests.length, d.quantities.length],
    counts,
  );
  assert.deepEqual(metrics(d), before);
});
test("networking is pending by default and may be overridden per device; type and task name never decide it", () => {
  const d = demo();
  assert.equal(deviceNetworkPolicy(d, d.devices[0]), "待确认");
  const s = scope(d);
  const [device] = batchDevices(d, {
    scope_id: s.scope_id,
    count: 1,
    prefix: "C-",
    start: 1,
  });
  assert.equal(recordsNetwork(deviceNetworkPolicy(d, device)), false);
  device.network_policy = "入网并由我方记录";
  assert.equal(recordsNetwork(deviceNetworkPolicy(d, device)), true);
  device.network_policy = "无需入网";
  assert.equal(recordsNetwork(deviceNetworkPolicy(d, device)), false);
});
test("rack scope has no network or device rows; optional labeling is a separate quantity task", () => {
  const d = demo(),
    count = d.devices.length;
  const s = scope(d, {
    name: "货架二区",
    kind: "施工范围",
    hardware_category: "货架施工",
    device_kind: "",
    unit: "组",
    planned_quantity: 60,
  });
  assert.equal(s.network_policy, "不适用");
  assert.ok(isConstructionScope(s));
  assert.throws(
    () =>
      batchDevices(d, {
        scope_id: s.scope_id,
        count: 60,
        prefix: "R-",
        start: 1,
      }),
    /范围/,
  );
  assert.equal(d.devices.length, count);
  assert.equal(d.tasks.filter((t) => t.scope_id === s.scope_id).length, 0);
  const task = configureDeployment(
    d,
    settings(d, s, {
      name: "贴码",
      parent_id: "TPL-7.2",
      mode: "quantity",
      target: 60,
      unit: "组",
    }),
  );
  assert.equal(task.major_no, 7);
  assert.equal(task.planned_quantity, 60);
  assert.equal(deploymentItems(d, task.task_id).length, 0);
  assert.equal(deploymentProgress(d, task).completed, 0);
  assert.throws(
    () =>
      configureDeployment(
        d,
        settings(d, s, {
          name: "施工入网",
          mode: "overall",
          work_content: "网络信息",
        }),
      ),
    /不适用/,
  );
  assert.throws(
    () =>
      configureDeployment(
        d,
        settings(d, s, { name: "按台货架", mode: "devices" }),
      ),
    /施工范围/,
  );
});
test("overall optional parameters/custom action keeps unique parent and completion confirmation instead of fabricating device results", () => {
  const d = demo(),
    s = d.scopes.find((s) => s.scope_id === "SC1"),
    count = d.tests.length;
  const t = configureDeployment(
    d,
    settings(d, s, { name: "客户定制举升参数核对" }),
  );
  assert.equal(t.category, "硬件实施");
  assert.equal(t.measure, "完成确认");
  assert.equal(t.parent_id, "TPL-7.6");
  assert.equal(d.tests.length, count);
  assert.equal(t.status, "未开始");
  const before = d.tasks.length;
  configureDeployment(d, { ...settings(d, s), ...t, mode: "overall" });
  assert.equal(d.tasks.length, before);
});
test("associating existing overall task preserves actual dates, status and plan identity", () => {
  const d = makeDemo(),
    old = structuredClone(d.tasks.find((t) => t.task_id === "A1")),
    count = d.tasks.length;
  const s = d.scopes.find((s) => s.scope_id === "SC1");
  const t = configureDeployment(d, {
    ...old,
    scope_id: s.scope_id,
    mode: "overall",
  });
  for (const key of [
    "task_id",
    "parent_id",
    "wbs",
    "status",
    "actual_start",
    "actual_finish",
  ])
    assert.equal(t[key], old[key]);
  assert.equal(d.tasks.length, count);
  assert.equal(d.tests.filter((c) => c.task_id === old.task_id).length, 0);
});
test("classification and default network policy edits leave existing targets, 80 confirmations and archived numbers unchanged", () => {
  const d = demo(),
    s = d.scopes.find((s) => s.scope_id === "SC1"),
    events = structuredClone(d.quantities),
    items = structuredClone(d.tests),
    tasks = structuredClone(d.tasks);
  const snap = snapshot(d, TODAY);
  const before = metrics(d);
  saveHardwareScope(d, {
    ...s,
    hardware_category: "机器人专用组",
    network_policy: "无需入网",
    planned_quantity: 120,
  });
  assert.deepEqual(d.tasks, tasks);
  assert.deepEqual(d.quantities, events);
  assert.deepEqual(d.tests, items);
  assert.deepEqual(metrics(d), before);
  assert.equal(
    deploymentProgress(
      d,
      d.tasks.find((t) => t.task_id === "A2"),
    ).completed,
    80,
  );
  assert.equal(
    deploymentProgress(
      d,
      d.tasks.find((t) => t.task_id === "A2"),
    ).planned,
    100,
  );
  assert.deepEqual(snap, snapshot(d, TODAY));
});
test("executed device task cannot switch to overall; changing scope type cannot strand existing devices", () => {
  const d = demo(),
    s = d.scopes.find((s) => s.scope_id === "SC1"),
    t = d.tasks.find((t) => t.task_id === "A2");
  assert.throws(
    () => configureDeployment(d, { ...t, mode: "overall" }),
    /不能改为整体/,
  );
  assert.throws(
    () =>
      saveHardwareScope(d, {
        ...s,
        kind: "施工范围",
        hardware_category: "货架施工",
      }),
    /已有设备/,
  );
});
test("new hardware work cannot replace completed leaf facts with a parent summary", () => {
  const d = demo(),
    s = d.scopes.find((s) => s.scope_id === "SC1"),
    before = structuredClone(d);
  assert.throws(
    () =>
      configureDeployment(
        d,
        settings(d, s, { name: "新安装检查", parent_id: "TPL-7.4" }),
      ),
    /已有执行事实/,
  );
  assert.deepEqual(d, before);
});
test("same network record is shared across tasks and list; MAC and VLAN optional, filling never confirms task", () => {
  const d = demo(),
    t = d.tasks.find((t) => t.task_id === "A2"),
    before = deploymentProgress(d, t).completed;
  const r = saveConfig(d, {
    record_kind: "设备网络",
    device_id: "D1",
    service_name: "AGV-001",
    instance_key: "AGV-001",
    endpoint_name: "wlan0",
    ip: "192.0.2.10",
    subnet: "255.255.255.0",
    gateway: "192.0.2.1",
    mac: "02:00:00:00:00:01",
    _taskIds: ["A2"],
  });
  assert.ok(networkComplete(r));
  assert.equal(r.vlan, undefined);
  assert.equal(actionConfigs(d, "A2")[0].record_id, r.record_id);
  saveConfig(d, { ...r, ip: "192.0.2.11" });
  assert.equal(actionConfigs(d, "A2")[0].ip, "192.0.2.11");
  assert.equal(deploymentProgress(d, t).completed, before);
  const second = saveConfig(d, {
    ...r,
    record_id: undefined,
    endpoint_name: "eth0",
    ip: "192.0.2.12",
    mac: "",
  });
  assert.equal(networkComplete(second), true);
  assert.equal(networkStatus(second), "网络信息已填写");
  assert.equal(d.systems.filter((s) => s.device_id === "D1").length, 2);
});
