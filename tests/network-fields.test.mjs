import test from "node:test";
import assert from "node:assert/strict";
import { makeDemo, TODAY } from "../src/data.mjs";
import { seedDeploymentDemo } from "../src/deployment.mjs";
import { saveConfig, actionConfigs } from "../src/linked-work.mjs";
import { networkComplete, networkStatus } from "../src/hardware.mjs";
import { snapshot } from "../src/domain.mjs";
import { validNetworkAddress, validSubnet } from "../src/network-fields.mjs";
import { effectiveNetworkConfig, resolveProfileIp, saveNetworkProfile } from "../src/network-profiles.mjs";

const demo = () => seedDeploymentDemo(makeDemo(), TODAY);
const network = (extra = {}) => ({
  record_kind: "设备网络", device_id: "D1", service_name: "AGV-001",
  ip: "192.0.2.10", subnet: "255.255.255.0", gateway: "192.0.2.1", _taskIds: ["A2"],
  ...extra,
});

test("device records inherit a project subnet without duplicating gateway or mask", () => {
  const d = demo();
  const s = saveNetworkProfile(d, {
    name: "机器人", start_ip: "192.0.2.20", end_ip: "192.0.2.99",
    subnet: "255.255.255.0", gateway: "192.0.2.1",
  });
  const row = saveConfig(d, network({ network_profile_id: s.id, ip: "028", subnet: "", gateway: "" }));
  assert.equal(row.ip, "192.0.2.28");
  assert.equal(row.subnet, "");
  assert.equal(row.gateway, "");
  assert.equal(networkStatus(effectiveNetworkConfig(d, row)), "网络信息已填写");
  assert.throws(() => saveConfig(d, network({
    network_profile_id: s.id, ip: "192.0.2.28", endpoint_name: "第二网卡",
  })), /占用对象：AGV-001/);
  assert.throws(() => saveConfig(d, network({ network_profile_id: s.id, ip: "100" })), /范围内/);
  assert.throws(() => saveNetworkProfile(d, { ...s, start_ip: "192.0.2.29" }), /已登记/);
  const independent = saveConfig(d, network({
    endpoint_name: "独立链路", ip: "198.51.100.22", subnet: "255.255.255.128", gateway: "198.51.100.1",
  }));
  saveNetworkProfile(d, { ...s, gateway: "192.0.2.2" });
  const updated = effectiveNetworkConfig(d, actionConfigs(d, "A2", "D1")[0]);
  assert.equal(updated.ip, row.ip);
  assert.equal(updated.gateway, "192.0.2.2");
  assert.equal(effectiveNetworkConfig(d, independent).gateway, "198.51.100.1");
});

test("address tails follow the configured range across octets and exclude the gateway", () => {
  const d = demo();
  const s = saveNetworkProfile(d, {
    name: "跨段", start_ip: "192.0.2.240", end_ip: "192.0.3.100",
    subnet: "255.255.254.0", gateway: "192.0.3.1",
  });
  assert.equal(resolveProfileIp(s, "3.42"), "192.0.3.42");
  assert.throws(() => resolveProfileIp(s, "42"), /IP 尾段/);
  assert.throws(() => resolveProfileIp(s, "3.1"), /与网关相同/);
  assert.throws(() => saveNetworkProfile(d, { ...s, end_ip: "192.0.4.10" }), /同一子网/);
});

test("device network can save without a NIC name, instance name, MAC, VLAN or wireless data", () => {
  const d = demo(), before = snapshot(d), executions = structuredClone(d.quantities);
  const row = saveConfig(d, network());
  assert.ok(networkComplete(row));
  assert.equal(networkStatus(row), "网络信息已填写");
  assert.equal(actionConfigs(d, "A2", "D1")[0].record_id, row.record_id);
  assert.deepEqual(d.quantities, executions);
  assert.deepEqual(snapshot(d), before);
  saveConfig(d, { ...row, ip: "192.0.2.11", ssid: "现场无线网", credential_reference: "https://intranet.example/credentials/wifi" });
  const shared = actionConfigs(d, "A2", "D1")[0];
  assert.equal(shared.ssid, "现场无线网");
  assert.equal(shared.ip, "192.0.2.11");
  assert.equal(shared.secret, undefined);
});

test("network essentials are required while static service information need not have networking fields", () => {
  for (const key of ["ip", "subnet", "gateway"]) {
    const d = demo(), before = structuredClone(d);
    assert.throws(() => saveConfig(d, network({ [key]: "" })), /IP、掩码和网关/);
    assert.deepEqual(d, before);
  }
  const d = demo(), before = d.tasks.length;
  const row = saveConfig(d, { record_kind: "服务组件", service_name: "Redis" });
  assert.equal(row.service_name, "Redis");
  assert.equal(d.tasks.length, before);
  assert.equal(networkComplete(row), false);
});

test("multiple unnamed NIC configurations and multiple IPs on a named NIC coexist without duplicate records", () => {
  const d = demo();
  saveConfig(d, network());
  saveConfig(d, network({ ip: "192.0.2.11" }));
  saveConfig(d, network({ ip: "192.0.2.10", vlan: "200" }));
  assert.throws(() => saveConfig(d, network({ service_name: "修改后的设备显示名" })), /已经存在/);
  saveConfig(d, network({ endpoint_name: "wlan0", ip: "192.0.2.21" }));
  saveConfig(d, network({ endpoint_name: "wlan0", ip: "192.0.2.22" }));
  assert.equal(actionConfigs(d, "A2", "D1").length, 5);
  assert.throws(() => saveConfig(d, network({ endpoint_name: "wlan0", ip: "192.0.2.22" })), /已经存在/);
});

test("IP, gateway and contiguous subnet validation reject invalid inputs without writing", () => {
  for (const fields of [
    { ip: "999.0.0.1" }, { gateway: "192.0.2.999" }, { subnet: "255.255.254.1" },
    { subnet: "255.0.255.0" }, { ip: "::::" }, { mac: "invalid" },
  ]) {
    const d = demo(), before = structuredClone(d);
    assert.throws(() => saveConfig(d, network(fields)), /IP|网关|掩码|MAC/);
    assert.deepEqual(d, before);
  }
  assert.equal(validSubnet("255.255.254.0"), true);
  assert.equal(validNetworkAddress("2001:db8::10"), true);
  assert.equal(validNetworkAddress("2001:db8:0:0:0:0:0:10"), true);
  assert.equal(validNetworkAddress("2001::db8::10"), false);
  assert.equal(validNetworkAddress("fe80:"), false);
  assert.equal(validNetworkAddress("::ffff:192.0.2.10"), true);
  assert.equal(validSubnet("64", "2001:db8::10"), true);
  assert.equal(validSubnet("129", "2001:db8::10"), false);
});

test("legacy incomplete or malformed configurations report missing or invalid information without treating optional MAC as required", () => {
  assert.equal(networkStatus({ ip: "192.0.2.1", subnet: "255.255.255.0" }), "待补充 网关");
  assert.equal(networkStatus({ ip: "192.0.2.1", subnet: "255.255.254.1", gateway: "192.0.2.2" }), "网络信息格式待核对");
  assert.equal(networkComplete({ ip: "2001:db8::10", subnet: "/64", gateway: "2001:db8::1" }), true);
});
