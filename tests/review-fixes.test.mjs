import test from "node:test";
import assert from "node:assert/strict";
import { makeDemo, TODAY } from "../src/data.mjs";
import { seedDeploymentDemo } from "../src/deployment.mjs";
import { migrateProject, savePlanNode } from "../src/project-config.mjs";
import { isPlanActionNode } from "../data-model/engineering/rules.mjs";
import { deploymentBatchEligibility, applyDeploymentBatch } from "../src/deployment-batch.mjs";
import { snapshot, leafTasks } from "../src/domain.mjs";
import { progressChartDates } from "../src/overview-work.mjs";
import { globalSearch } from "../src/global-search.mjs";
import { currentMember, journalUser } from "../src/current-member.mjs";
import { storageUsage } from "../src/storage-usage.mjs";

const demo = () => migrateProject(seedDeploymentDemo(makeDemo(), TODAY));

test("a small node without child actions can be generated as hardware work and keeps its node type", () => {
  const d = makeDemo();
  const root = d.tasks.find(t => t.task_id === d.tasks.find(x => x.task_id === "A3").parent_id) ;
  const topRoot = root.parent_id ? d.tasks.find(t => t.task_id === root.parent_id) : root;
  const small = savePlanNode(d, { name: "地面划线", node_type: "小节点", parent_id: topRoot.task_id,
    planned_start: topRoot.planned_start, planned_finish: topRoot.planned_start });
  assert.equal(isPlanActionNode(small, d.tasks), true);
  assert.equal(deploymentBatchEligibility(d, small).eligible, true);
  d.scopes.push({ scope_id: "LINE", name: "A区划线", kind: "施工范围", unit: "米", planned_quantity: 500 });
  const owner = d.members.find(m => m.active !== "否");
  assert.equal(applyDeploymentBatch(d, [{ task_id: small.task_id, mode: "quantity", scope_id: "LINE",
    target: "500", unit: "米", area: "A区", owner_id: owner.member_id }]).readyCount, 1);
  const configured = d.tasks.find(t => t.task_id === small.task_id);
  assert.equal(configured.node_type, "小节点");
  assert.equal(configured.planned_quantity, 500);
  // 已拆分动作的小节点仍是汇总，不能直接登记。
  const parentWithAction = d.tasks.find(t => t.task_id === "A3").parent_id;
  const summary = d.tasks.find(t => t.task_id === parentWithAction);
  assert.equal(deploymentBatchEligibility(d, summary).eligible, false);
});

test("daily node counts skip leaves without a planned finish, matching the project metric", () => {
  const d = demo();
  const leaf = leafTasks(d).find(t => t.planned_finish && t.planned_finish <= TODAY);
  leaf.planned_finish = "";
  const s = snapshot(d);
  const nodePlanned = s.nodes.reduce((sum, node) => sum + node.planned, 0);
  assert.equal(nodePlanned, s.metrics.planned);
});

test("overview trend ends on the project business day instead of fixed September dates", () => {
  assert.deepEqual(progressChartDates("2026-11-20"), [
    "2026-11-13", "2026-11-14", "2026-11-15", "2026-11-16",
    "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20",
  ]);
  assert.deepEqual(progressChartDates("2026-03-02", 3), ["2026-02-28", "2026-03-01", "2026-03-02"]);
});

test("global search finds devices by identity or registered IP and opens the ledger record", () => {
  const d = demo();
  const device = d.devices.find(x => x.vehicle_no);
  const byVehicle = globalSearch(d, device.vehicle_no).find(r => r.type === "设备" && r.id === device.device_id);
  assert.ok(byVehicle);
  assert.deepEqual(byVehicle.selection, { tab: "devices", recordId: device.device_id });
  d.systems.push({ record_id: "SYS-T", device_id: device.device_id, ip: "10.99.88.77" });
  const byIp = globalSearch(d, "10.99.88.77");
  assert.deepEqual(byIp.map(r => r.id), [device.device_id]);
  assert.match(byIp[0].label, /IP 10\.99\.88\.77/);
  assert.equal(globalSearch(d, "10.99.88.77", { devices: false }).length, 0);
  assert.equal(globalSearch(d, "   ").length, 0);
});

test("journal user follows the project member for the role and never borrows a demo name", () => {
  const d = demo();
  d.members = [
    { member_id: "M1", name: "王PM", role: "项目经理", active: "是" },
    { member_id: "M2", name: "赵实施", role: "技术实施", active: "是" },
    { member_id: "M3", name: "钱实施", role: "技术实施", active: "是" },
  ];
  d.project.pm_id = "M1";
  assert.equal(currentMember(d, "项目经理").member_id, "M1");
  assert.equal(journalUser(d, "项目经理"), "王PM");
  // 两名同角色成员且都不是演示姓名时，如实记录角色。
  assert.equal(currentMember(d, "技术实施"), null);
  assert.equal(journalUser(d, "技术实施"), "技术实施");
});

test("storage usage estimates characters across all keys", () => {
  const entries = [["a", "x".repeat(99)], ["bb", "y".repeat(198)]];
  const fake = { length: entries.length, key: i => entries[i][0], getItem: k => entries.find(e => e[0] === k)[1] };
  const usage = storageUsage(fake, 1000);
  assert.equal(usage.used, 300);
  assert.equal(usage.ratio, 0.3);
});
