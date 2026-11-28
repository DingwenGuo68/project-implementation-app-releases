import test from "node:test";
import assert from "node:assert/strict";
import { makeDemo, TODAY } from "../src/data.mjs";
import { hardwareCategories, taskCategory } from "../src/hardware.mjs";
import {
  configureDeployment, deploymentItems, deploymentProgress, recordDeployment,
  deploymentDeviceTypes, filterDeploymentDevices, mergeDeviceSelection,
} from "../src/deployment.mjs";

const input = (overrides = {}) => ({
  name:"自定义硬件检查", parent_id:"TPL-7.6", owner_id:"U2",
  planned_start:TODAY, planned_finish:"2026-10-02", scope_id:"",
  mode:"devices", unit:"台", device_ids:["D1", "D2"], ...overrides,
});

test("ungrouped real devices can become deployment work without creating any scope or device", () => {
  const d = makeDemo();
  d.scopes = [];
  const beforeDevices = structuredClone(d.devices), count = d.tasks.length;
  const t = configureDeployment(d, input());
  assert.equal(t.scope_id, null);
  assert.equal(t.planned_quantity, 2);
  assert.equal(d.tasks.length, count + 1);
  assert.equal(d.scopes.length, 0);
  assert.deepEqual(d.devices, beforeDevices);
  assert.deepEqual(deploymentItems(d, t.task_id).map(x => x.device_id), ["D1", "D2"]);
});

test("construction quantity and optional task area save without a synthetic project scope", () => {
  const d = makeDemo(), beforeScopes = structuredClone(d.scopes), beforeDevices = structuredClone(d.devices);
  const t = configureDeployment(d, input({name:"货架搭建", mode:"quantity", target:40, unit:"组", area:"A区", work_content:"检查与质量记录"}));
  assert.equal(t.scope_id, null);
  assert.equal(t.work_area, "A区");
  assert.equal(t.planned_quantity, 40);
  assert.equal(t.work_content, "检查与质量记录");
  assert.equal(deploymentItems(d, t.task_id).length, 0);
  assert.deepEqual(d.scopes, beforeScopes);
  assert.deepEqual(d.devices, beforeDevices);
  recordDeployment(d, t.task_id, {date:TODAY, performer:"U2", quantity:7}, TODAY);
  assert.equal(deploymentProgress(d, t).completed, 7);
});

test("overall hardware task also saves with no selected range", () => {
  const d = makeDemo();
  const t = configureDeployment(d, input({name:"系统整体检查", mode:"overall"}));
  assert.equal(t.scope_id, null);
  assert.equal(t.measure, "完成确认");
  assert.equal(t.planned_quantity, null);
  assert.equal(t.category, "硬件实施");
  assert.equal(deploymentItems(d, t.task_id).length, 0);
});

test("optional range still rejects an invalid or inactive explicit selection", () => {
  const d = makeDemo();
  assert.throws(() => configureDeployment(d, input({scope_id:"NOT-EXIST"})), /关联范围/);
  d.scopes.find(s => s.scope_id === "SC1").active = false;
  assert.throws(() => configureDeployment(d, input({scope_id:"SC1"})), /关联范围/);
});

test("an explicitly selected construction range keeps device and networking constraints", () => {
  const d = makeDemo();
  d.scopes.push({scope_id:"RACK", kind:"施工范围", name:"客户货架", device_kind:"货架", active:true, unit:"组"});
  assert.throws(() => configureDeployment(d, input({scope_id:"RACK"})), /施工范围按数量/);
  assert.throws(() => configureDeployment(d, input({scope_id:"RACK", mode:"quantity", unit:"组", target:10, work_content:"网络信息"})), /不适用设备入网/);
  const t = configureDeployment(d, input({scope_id:"RACK", mode:"quantity", unit:"组", target:10, work_content:"检查与质量记录"}));
  assert.equal(t.scope_id, "RACK");
});

test("type filter uses actual imported values, stacks with search, and keeps hidden selections", () => {
  const devices = [
    {device_id:"R1",kind:"AGV",vehicle_no:"001",nameplate:"Q1P"},
    {device_id:"R2",kind:"AGV",vehicle_no:"002",nameplate:"STU"},
    {device_id:"C1",kind:"输送线",equipment_no:"conveyor001"},
    {device_id:"U1",equipment_no:"legacy001"},
  ];
  assert.deepEqual(deploymentDeviceTypes(devices).sort(), ["AGV", "__untyped__", "输送线"].sort());
  assert.deepEqual(filterDeploymentDevices(devices, "AGV", "q1p").map(d => d.device_id), ["R1"]);
  assert.deepEqual(filterDeploymentDevices(devices, "__untyped__").map(d => d.device_id), ["U1"]);
  let selected = ["C1"];
  selected = mergeDeviceSelection(selected, filterDeploymentDevices(devices, "AGV", "001"));
  assert.deepEqual(selected, ["C1", "R1"]);
  selected = mergeDeviceSelection(selected, filterDeploymentDevices(devices, "输送线"));
  assert.deepEqual(selected, ["C1", "R1"]);
  assert.equal(selected.length, 2);
});

test("deployment search finds every identity when a device also has a vehicle number, without expanding type scope or dropping selections", () => {
  const devices = [
    {device_id:"R1", kind:"AGV", vehicle_no:"001", equipment_no:"EQ-42", sn:"SN-987", nameplate:"Q1P", implementation_batch:"一期"},
    {device_id:"C1", kind:"充电桩", vehicle_no:"002", equipment_no:"EQ-43", sn:"SN-988"},
    {device_id:"R2", kind:"AGV", equipment_no:"EQ-44", sn:"SN-989"},
  ];
  for (const query of ["001", "eq-42", " SN-987 ", "q1p", "一期"])
    assert.deepEqual(filterDeploymentDevices(devices, "AGV", query).map(d => d.device_id), ["R1"]);
  assert.deepEqual(filterDeploymentDevices(devices, "AGV", "EQ-43"), []);
  assert.deepEqual(filterDeploymentDevices(devices, "充电桩", "sn-988").map(d => d.device_id), ["C1"]);
  assert.deepEqual(filterDeploymentDevices(devices, "AGV", "SN-989").map(d => d.device_id), ["R2"]);
  let selected = ["C1"];
  selected = mergeDeviceSelection(selected, filterDeploymentDevices(devices, "AGV", "EQ-42"));
  selected = mergeDeviceSelection(selected, filterDeploymentDevices(devices, "AGV", "SN-989"));
  selected = mergeDeviceSelection(selected, filterDeploymentDevices(devices, "AGV", "001"));
  assert.deepEqual(selected, ["C1", "R1", "R2"]);
});

test("editing an ungrouped task preserves detail and execution IDs and blocks removal", () => {
  const d = makeDemo(), t = configureDeployment(d, input());
  recordDeployment(d, t.task_id, {date:TODAY, performer:"U2", item_ids:[deploymentItems(d, t.task_id)[0].record_id]}, TODAY);
  const facts = structuredClone(d.quantities), items = structuredClone(d.tests), count = d.tasks.length;
  configureDeployment(d, {...input(), ...t, scope_id:"", mode:"devices", device_ids:["D1", "D2"]});
  assert.equal(d.tasks.length, count);
  assert.deepEqual(d.quantities, facts);
  assert.deepEqual(d.tests, items);
  assert.equal(deploymentProgress(d, t).completed, 1);
  assert.throws(() => configureDeployment(d, {...input(), ...t, scope_id:"", mode:"devices", device_ids:["D2"]}), /已有设备关联请保留/);
  assert.throws(() => configureDeployment(d, {...input(), ...t, scope_id:"SC1", mode:"devices", device_ids:["D1", "D2"]}), /已有执行记录/);
});

test("manual task area can be cleared without affecting quantity execution facts", () => {
  const d = makeDemo(), t = configureDeployment(d, input({mode:"quantity", target:20, unit:"组", area:"A区"}));
  recordDeployment(d, t.task_id, {date:TODAY, performer:"U2", quantity:3}, TODAY);
  const events = structuredClone(d.quantities);
  const next = configureDeployment(d, {...input(), ...t, scope_id:"", mode:"quantity", target:20, area:""});
  assert.equal(next.work_area, "");
  assert.deepEqual(d.quantities, events);
  assert.equal(deploymentProgress(d, next).completed, 3);
});

test("maintaining a completed ordinary action as overall retains its original completion facts", () => {
  const d = makeDemo(), old = structuredClone(d.tasks.find(t => t.task_id === "A1")), facts = structuredClone(d.quantities);
  const t = configureDeployment(d, {...old, mode:"overall", scope_id:"", work_content:"检查与质量记录"});
  for (const field of ["task_id", "actual_start", "actual_finish", "status", "parent_id", "wbs"]) assert.equal(t[field], old[field]);
  assert.deepEqual(d.quantities, facts);
  assert.equal(deploymentItems(d, t.task_id).length, 0);
});

test("an unfinished ordinary action preserves its actual start when attaching ungrouped devices", () => {
  const d = makeDemo(), old = d.tasks.find(t => t.task_id === "A5");
  Object.assign(old, {status:"进行中", actual_start:"2026-09-22", actual_finish:null});
  const t = configureDeployment(d, {...old, scope_id:"", mode:"devices", unit:"台", device_ids:["D1"]});
  assert.equal(t.task_id, old.task_id);
  assert.equal(t.status, "进行中");
  assert.equal(t.actual_start, "2026-09-22");
  assert.equal(t.actual_finish, null);
  assert.equal(deploymentProgress(d, t).completed, 0);
});

test("explicit classification keeps ungrouped tasks visible without choosing a default device type", () => {
  const d = makeDemo();
  const t = configureDeployment(d, input({hardware_category:"客户三方设备"}));
  assert.equal(t.scope_id, null);
  assert.equal(taskCategory(d, t), "客户三方设备");
  assert(hardwareCategories(d).includes("客户三方设备"));
  const blank = configureDeployment(d, input({name:"其他检查"}));
  assert.equal(taskCategory(d, blank), "待归类");
  assert.equal(blank.hardware_category, "");
  const before = structuredClone(d.devices);
  const updated = configureDeployment(d, {...input(), ...t, mode:"devices", device_ids:["D1", "D2"], hardware_category:""});
  assert.equal(taskCategory(d, updated), "待归类");
  assert.deepEqual(d.devices, before);
});
