import test from "node:test";
import assert from "node:assert/strict";
import { makeDemo, TODAY } from "../src/data.mjs";
import {
  seedDeploymentDemo,
  deploymentProgress,
  configureDeployment,
  recordDeployment,
} from "../src/deployment.mjs";
import {
  snapshot,
  metrics,
  blocks,
  caseState,
  addExecution,
} from "../src/domain.mjs";
import {
  validateExecutions,
  validatePlan,
  validateLinks,
} from "../data-model/engineering/rules.mjs";
import {
  entity,
  saveConfig,
  configTasks,
  actionConfigs,
  saveIssue,
  linkObjects,
  related,
  createAction,
  createUpgrade,
  finishUpgrade,
  linkVerification,
  recordVerification,
  verificationState,
  releaseLink,
  saveSite,
  upgradeVerificationState,
  saveRelease,
} from "../src/linked-work.mjs";
import { appendIssueUpdate } from "../src/issue-workflow.mjs";
import { productionReview, releaseVerificationQueue } from "../src/release-review.mjs";
const demo = () => seedDeploymentDemo(makeDemo(), TODAY);
const network = (d, device = "D1", endpoint = "wlan0") =>
  saveConfig(d, {
    record_kind: "设备网络",
    device_id: device,
    service_name: device,
    instance_key: device,
    endpoint_name: endpoint,
    ip: "192.0.2.10",
    subnet: "255.255.255.0",
    gateway: "192.0.2.1",
    mac: "02:00:00:00:00:01",
    _taskIds: ["A2"],
  });
const issue = (d) =>
  saveIssue(d, {
    title: "通信丢包",
    description: "跨 AP 通信失败",
    proposer_name: "李工",
    owner_name: "王工",
    severity: "P1",
    status: "待处理",
    occurred_at: TODAY,
    impact_scope: "一期入网",
    _originTaskId: "A2",
    _taskIds: ["A2"],
    _deviceIds: ["D1", "D2"],
  });
const upgrade = (d, issueIds = []) =>
  createUpgrade(d, {
    targets: ["devices:D1", "devices:D2"],
    kind: "设备软件",
    date: TODAY,
    performer: "李工",
    reason: "修复漫游",
    target_version: "2.0",
    issueIds,
  });
const action = {
  name: "升级后通信验证",
  parent_id: "TPL-8.2",
  planned_start: TODAY,
  planned_finish: "2026-10-02",
  owner_name: "李工",
  detail: "跨 AP 验证丢包",
};
test("issue progress appends notes without rewriting the issue or its blockers", () => {
  const d = demo();
  const source = d.issues[0];
  const before = structuredClone({ issues: d.issues, links: d.links, tasks: d.tasks });
  const draft = { date: TODAY, memberId: d.members[0].member_id, note: "已复现，准备复测" };
  appendIssueUpdate(d, source.issue_id, draft);
  appendIssueUpdate(d, source.issue_id, { ...draft, note: "已确认复现条件", nextAction: "核对发布包" });
  assert.throws(() => appendIssueUpdate(d, source.issue_id, { ...draft, note: " " }), /进展/);
  assert.deepEqual(d.issue_updates.map(update => update.note), [draft.note, "已确认复现条件"]);
  assert.deepEqual({ issues: d.issues, links: d.links, tasks: d.tasks }, before);
});

test("only the first pending issue update may explicitly start processing", () => {
  const d = demo();
  const issue = d.issues[0];
  issue.status = "待处理";
  const draft = { date: TODAY, memberId: d.members[0].member_id, note: "已开始复测", startProcessing: true };
  const links = structuredClone(d.links);
  const tasks = structuredClone(d.tasks);
  assert.throws(() => appendIssueUpdate(d, issue.issue_id, { ...draft, memberId: "" }), /记录人/);
  assert.equal(issue.status, "待处理");
  assert.equal(d.issue_updates?.length || 0, 0);
  const entry = appendIssueUpdate(d, issue.issue_id, draft);
  assert.equal(entry.status_after, "处理中");
  assert.equal(issue.status, "处理中");
  assert.deepEqual(d.links, links);
  assert.deepEqual(d.tasks, tasks);
  assert.throws(() => appendIssueUpdate(d, issue.issue_id, draft), /首次进展/);
  assert.equal(d.issue_updates.length, 1);

  const unstarted = d.issues[1];
  unstarted.status = "待处理";
  appendIssueUpdate(d, unstarted.issue_id, { ...draft, startProcessing: false });
  assert.equal(unstarted.status, "待处理");
  assert.throws(() => appendIssueUpdate(d, unstarted.issue_id, draft), /首次进展/);
  const closed = d.issues[2];
  closed.status = "已关闭";
  assert.throws(() => appendIssueUpdate(d, closed.issue_id, draft), /首次进展/);
  assert.equal(closed.status, "已关闭");
});

test("one release connects an issue and a request while isolating environment versions and outcomes", () => {
  const d = demo();
  const issueId = d.issues[0].issue_id;
  const issueBefore = structuredClone(d.issues[0]);
  const blockerIds = blocks(d).map(link => link.link_id);
  const prodVersion = entity(d, "devices", "D1").current_version;
  const caseBefore = caseState(entity(d, "tests", "C1"), d);
  const release = saveRelease(d, { name: "通信修复", package: "DEMO-PACKAGE", source: { type: "issues", id: issueId } });
  d.requests.push({ record_id: "REQ-DEMO", name: "优化通信重试" });
  const attach = { id: release.id, source: { type: "requests", id: "REQ-DEMO" } };
  saveRelease(d, attach);
  saveRelease(d, attach);
  assert.deepEqual(related(d, "requests", "REQ-DEMO", "releases", "发布"), [release]);
  assert.deepEqual(related(d, "issues", issueId, "releases", "发布"), [release]);
  assert.equal(d.releases.length, 1);

  const input = { release_id: release.id, targets: ["devices:D1"], kind: "设备软件", date: TODAY,
    performer: "李工", reason: "修复通信", target_version: "2.0" };
  assert.throws(() => createUpgrade(d, input), /部署环境/);
  const [testUpgrade] = createUpgrade(d, { ...input, environment: "测试环境" });
  const [production] = createUpgrade(d, { ...input, environment: "生产环境" });
  const v = linkVerification(d, [testUpgrade.record_id, production.record_id], { type: "tests", id: "C1" });
  const verify = { date: TODAY, performer: "李工", result: "通过", confirm: true };
  assert.throws(() => recordVerification(d, v.type, v.id, { ...verify, upgradeId: testUpgrade.record_id }), /先登记/);
  const executed = { date: TODAY, performer: "李工", result: "成功", after_version: "2.0" };
  finishUpgrade(d, testUpgrade.record_id, executed);
  assert.equal(entity(d, "devices", "D1").current_version, prodVersion);
  assert.equal(entity(d, "devices", "D1").test_versions.current_version, "2.0");
  recordVerification(d, v.type, v.id, { ...verify, upgradeId: testUpgrade.record_id });
  assert.equal(upgradeVerificationState(d, testUpgrade.record_id, v.type, v.id).result, "通过");
  assert.equal(upgradeVerificationState(d, production.record_id, v.type, v.id).result, "待本次验证");
  finishUpgrade(d, production.record_id, executed);
  recordVerification(d, v.type, v.id, { ...verify, result: "失败", upgradeId: production.record_id });
  assert.equal(upgradeVerificationState(d, production.record_id, v.type, v.id).result, "失败");
  assert.equal(upgradeVerificationState(d, testUpgrade.record_id, v.type, v.id).result, "通过");
  assert.deepEqual(caseState(entity(d, "tests", "C1"), d), caseBefore);
  assert.deepEqual(d.issues[0], issueBefore);
  assert.deepEqual(blocks(d).map(link => link.link_id), blockerIds);
  validateExecutions(d.tasks, d.quantities, d.tests);
});

test("release queue scopes pending verification to current version and selected releases", () => {
  const d = demo();
  const issueId = d.issues[0].issue_id;
  const source = { type: "issues", id: issueId };
  const release = saveRelease(d, { name: "主发布", package: "包 A", source });
  const standby = saveRelease(d, { name: "待部署发布", package: "包 B", source });
  const another = saveRelease(d, { name: "其他问题的发布", package: "包 C" });
  const plan = { date: TODAY, performer: "李工", kind: "设备软件", target_version: "2.5", reason: "功能验证" };
  const create = (rel, environment, id) => createUpgrade(d, { ...plan, release_id: rel.id, environment, targets: [`devices:${id}`] })[0];
  const testRow = create(release, "测试环境", "D1");
  const failed = create(release, "生产环境", "D1");
  const missing = create(release, "生产环境", "D2");
  const deployed = { date: TODAY, performer: "李工", result: "成功", after_version: "2.5" };
  for (const row of [testRow, failed, missing]) finishUpgrade(d, row.record_id, deployed);
  create(another, "生产环境", "D3");
  for (const row of [testRow, failed]) linkVerification(d, [row.record_id], { type: "tests", id: "C1" });
  const verify = (row, result, confirm = true) => recordVerification(d, "tests", "C1", { date: TODAY, performer: "李工", upgradeId: row.record_id, result, confirm });
  verify(testRow, "通过");
  verify(failed, "失败");
  assert.deepEqual(releaseVerificationQueue(d, release.id, "测试环境"), []);
  const reviewLinkedReleases = () => productionReview(d, related(d, "issues", issueId, "releases", "发布"));
  let review = reviewLinkedReleases();
  assert.deepEqual(review.map(row => row.status), ["验证失败", "待验证 · 尚未关联验证项", "待验证 · 尚未登记生产部署"]);
  assert.equal(review[0].state.event.upgrade_id, failed.record_id);
  assert.equal(review[0].target.id, "C1");
  assert.equal(review[2].release.id, standby.id);
  const archived = snapshot(d);
  assert.deepEqual(archived.productionVerification, { failed: 1, pending: 3 });

  const retry = create(release, "生产环境", "D1");
  assert.equal(reviewLinkedReleases()[0].status, "待验证 · 尚未登记部署结果");
  finishUpgrade(d, retry.record_id, deployed);
  linkVerification(d, [retry.record_id], { type: "tests", id: "C1" });
  verify(retry, "通过", false);
  assert.equal(reviewLinkedReleases()[0].status, "待确认 · 已记录通过");
  verify(retry, "通过");
  assert.deepEqual(snapshot(d).productionVerification, { failed: 0, pending: 3 });
  assert.deepEqual(archived.productionVerification, { failed: 1, pending: 3 });
  review = reviewLinkedReleases();
  assert.deepEqual(review.map(row => row.status), ["待验证 · 尚未关联验证项", "待验证 · 尚未登记生产部署"]);
  assert.equal(upgradeVerificationState(d, failed.record_id, "tests", "C1").result, "失败");
});
test("network config is shared across device/action/system and does not confirm deployment", () => {
  const d = demo(),
    events = structuredClone(d.quantities),
    before = snapshot(d);
  const r = network(d);
  saveConfig(d, { ...r, ip: "192.0.2.20", _taskIds: ["A2", "A3"] });
  assert.equal(actionConfigs(d, "A2", "D1")[0].ip, "192.0.2.20");
  assert.equal(actionConfigs(d, "A3")[0].record_id, r.record_id);
  assert.equal(configTasks(d, r).length, 2);
  assert.deepEqual(d.quantities, events);
  assert.deepEqual(snapshot(d), before);
});
test("multiple endpoints are allowed, exact duplicate rejected, invalid IP and MAC rejected", () => {
  const d = demo();
  network(d);
  network(d, "D1", "eth0");
  assert.equal(actionConfigs(d, "A2", "D1").length, 2);
  assert.throws(() => network(d), /已经存在/);
  assert.throws(
    () => saveConfig(d, { ...actionConfigs(d, "A2", "D1")[0], ip: "999.2.3.4" }),
    /IP/,
  );
  assert.throws(
    () => saveConfig(d, { ...actionConfigs(d, "A2", "D1")[0], mac: "bad" }),
    /MAC/,
  );
});
test("legacy configuration task_id remains linked without data mutation", () => {
  const d = demo();
  d.systems.push({
    record_id: "OLD",
    task_id: "A2",
    service_name: "旧配置",
    ip: "192.0.2.1",
  });
  assert.equal(actionConfigs(d, "A2")[0].record_id, "OLD");
  assert.equal(d.systems.at(-1).task_id, "A2");
});
test("static configuration does not create tasks; explicit new action obeys ten-root plan", () => {
  const d = demo(),
    n = d.tasks.length;
  saveConfig(d, {
    service_name: "Redis",
    instance_key: "一号",
    endpoint_name: "访问",
  });
  assert.equal(d.tasks.length, n);
  const r = saveConfig(d, {
    service_name: "Redis",
    instance_key: "二号",
    endpoint_name: "访问",
    _newTask: action,
  });
  const t = configTasks(d, r)[0];
  assert.equal(t.major_no, 8);
  assert.equal(t.parent_id, "TPL-8.2");
  assert.equal(d.tasks.length, n + 1);
  validatePlan(d.tasks, d.links, d.milestones);
  const extended=createAction(d, {
        ...action,
        name: "越期",
        planned_finish: "2027-01-01",
      });
  assert.equal(d.tasks.find(t=>t.task_id===extended.parent_id).planned_finish,"2027-01-01");
  assert.equal(d.tasks.find(t=>!t.parent_id&&t.major_no===extended.major_no).planned_finish,"2027-01-01");
  validatePlan(d.tasks,d.links,d.milestones);
});
test("one issue can affect several devices/tasks without automatic blockers or duplicate issue counts", () => {
  const d = demo(),
    n = metrics(d).open,
    b = blocks(d).length;
  const i = issue(d);
  linkObjects(d, "issues", i.issue_id, "tasks", "A3");
  linkObjects(d, "issues", i.issue_id, "devices", "D1", "影响");
  assert.equal(metrics(d).open, n + 1);
  assert.equal(related(d, "issues", i.issue_id, "devices").length, 2);
  assert.equal(blocks(d).length, b);
  assert.equal(
    related(d, "tasks", "A2", "issues").filter((x) => x.issue_id === i.issue_id)
      .length,
    1,
  );
});
test("issue from action rejects devices outside its assigned range", () => {
  const d = demo();
  assert.throws(
    () =>
      saveIssue(d, {
        ...issue(d),
        _originTaskId: "A2",
        _taskIds: ["A2"],
        _deviceIds: ["missing"],
      }),
    /设备/,
  );
});
test("explicit blocker survives problem resolution until separately released with evidence", () => {
  const d = demo(),
    i = issue(d);
  saveIssue(d, { ...i, _blockingTaskIds: ["A2"] });
  const l = d.links.find(
    (l) => l.source_id === i.issue_id && l.relation === "阻隔",
  );
  saveIssue(d, { ...i, status: "已解决", resolved_at: TODAY });
  assert.equal(l.status, "有效");
  assert.throws(() => releaseLink(d, l.link_id, TODAY, ""), /依据/);
  releaseLink(d, l.link_id, TODAY, "现场复核通过");
  assert.equal(l.status, "已解除");
  assert.equal(entity(d, "issues", i.issue_id).status, "已解决");
});
test("upgrade batch retains per-object outcome and failure cannot update a target version", () => {
  const d = demo(),
    ups = upgrade(d),
    v = entity(d, "devices", "D2").current_version;
  finishUpgrade(d, ups[0].record_id, {
    result: "成功",
    after_version: "2.0",
    date: TODAY,
    performer: "李工",
  });
  assert.equal(entity(d, "devices", "D1").current_version, "2.0");
  assert.equal(ups[1].result, "待执行");
  assert.throws(
    () =>
      finishUpgrade(d, ups[1].record_id, {
        result: "失败",
        after_version: "2.0",
        date: TODAY,
        performer: "李工",
      }),
    /失败/,
  );
  finishUpgrade(d, ups[1].record_id, {
    result: "失败",
    after_version: v,
    date: TODAY,
    performer: "李工",
  });
  assert.equal(entity(d, "devices", "D2").current_version, v);
  assert.throws(
    () =>
      finishUpgrade(d, ups[0].record_id, {
        result: "成功",
        date: TODAY,
        performer: "李工",
      }),
    /历史/,
  );
});
test("stale upgrade version cannot overwrite a newer result", () => {
  const d = demo(),
    a = upgrade(d),
    b = upgrade(d);
  finishUpgrade(d, a[0].record_id, {
    result: "成功",
    after_version: "2.0",
    date: TODAY,
    performer: "李工",
  });
  assert.throws(
    () =>
      finishUpgrade(d, b[0].record_id, {
        result: "成功",
        after_version: "1.9",
        date: TODAY,
        performer: "李工",
      }),
    /版本已变化/,
  );
});
test("actual rollback version is stored and target version is not substituted", () => {
  const d = demo(),
    u = upgrade(d)[0];
  finishUpgrade(d, u.record_id, {
    result: "已回退",
    after_version: "1.0-confirmed",
    date: TODAY,
    performer: "李工",
  });
  assert.equal(entity(d, "devices", "D1").current_version, "1.0-confirmed");
  assert.equal(u.target_version, "2.0");
});
test("embedded version and factory version remain distinct from application version", () => {
  const d = demo(),
    dev = entity(d, "devices", "D1"),
    before = structuredClone(dev);
  const u = createUpgrade(d, {
    targets: ["devices:D1"],
    kind: "嵌入式程序",
    target_version: "FW2",
    reason: "计划更新",
    performer: "李工",
    date: TODAY,
  })[0];
  finishUpgrade(d, u.record_id, {
    result: "成功",
    after_version: "FW2",
    date: TODAY,
    performer: "李工",
  });
  assert.equal(dev.firmware_version, "FW2");
  assert.equal(dev.current_version, before.current_version);
  assert.equal(dev.factory_version, before.factory_version);
});
test("system software upgrade uses an existing configuration object and optional issue link", () => {
  const d = demo(),
    s = saveConfig(d, {
      record_kind: "系统软件",
      service_name: "RCS",
      instance_key: "RCS1",
      endpoint_name: "管理入口",
    });
  const u = createUpgrade(d, {
    targets: ["systems:" + s.record_id],
    kind: "系统软件",
    target_version: "S2",
    reason: "版本更新",
    performer: "李工",
    date: TODAY,
  })[0];
  finishUpgrade(d, u.record_id, {
    result: "成功",
    after_version: "S2",
    date: TODAY,
    performer: "李工",
  });
  assert.equal(entity(d, "systems", s.record_id).current_version, "S2");
  assert.equal(related(d, "upgrades", u.record_id, "issues").length, 0);
});
test("shared verification action counts once across batch, issues and pages; old completion events retained", () => {
  const d = demo(),
    oldEvents = structuredClone(d.quantities),
    oldTests = structuredClone(d.tests),
    frozen = JSON.stringify(snapshot(d)),
    i = issue(d),
    ups = upgrade(d, [i.issue_id]),
    n = d.tasks.length;
  for (const u of ups)
    finishUpgrade(d, u.record_id, {
      result: "成功",
      after_version: "2.0",
      date: TODAY,
      performer: "李工",
    });
  const v = linkVerification(
    d,
    ups.map((u) => u.record_id),
    { newTask: action },
  );
  assert.equal(d.tasks.length, n + 1);
  assert.equal(related(d, "tasks", v.id, "upgrades", "验证").length, 2);
  assert.equal(related(d, "tasks", v.id, "devices", "验证对象").length, 2);
  recordVerification(d, v.type, v.id, {
    result: "通过",
    date: TODAY,
    performer: "李工",
    confirm: false,
  });
  assert.equal(entity(d, "tasks", v.id).status, "进行中");
  recordVerification(d, v.type, v.id, {
    result: "通过",
    date: TODAY,
    performer: "李工",
    confirm: true,
  });
  assert.equal(verificationState(d, v.type, v.id).completed, true);
  assert.equal(entity(d, "issues", i.issue_id).status, "待处理");
  assert.deepEqual(d.quantities.slice(0, oldEvents.length), oldEvents);
  assert.deepEqual(d.tests, oldTests);
  assert.equal(JSON.stringify(JSON.parse(frozen)), frozen);
  validateExecutions(d.tasks, d.quantities, d.tests);
  assert.equal(d.tasks.filter((t) => t.task_id === v.id).length, 1);
});
test("existing case validation uses normal execution events, never double-counts completion", () => {
  const d = demo(),
    ups = upgrade(d);
  finishUpgrade(d, ups[0].record_id, {
    result: "成功",
    after_version: "2.0",
    date: TODAY,
    performer: "李工",
  });
  linkVerification(d, [ups[0].record_id], { type: "tests", id: "C1" });
  const n = d.quantities.filter(
    (e) => e.test_case_id === "C1" && e.execution_kind === "完成确认",
  ).length;
  recordVerification(d, "tests", "C1", {
    result: "通过",
    date: TODAY,
    performer: "李工",
    confirm: true,
  });
  assert.equal(
    d.quantities.filter(
      (e) => e.test_case_id === "C1" && e.execution_kind === "完成确认",
    ).length,
    n,
  );
  assert.equal(caseState(entity(d, "tests", "C1"), d).last.test_result, "通过");
  validateExecutions(d.tasks, d.quantities, d.tests);
});
test("fixed location assignment rejects mobile AGV, allows explicit mobile parking association", () => {
  const d = demo();
  assert.throws(
    () =>
      saveSite(d, {
        item: "区域A",
        record_kind: "固定设备安装",
        device_id: "D1",
        position: "P1",
      }),
    /移动设备/,
  );
  saveSite(d, {
    item: "待机点",
    record_kind: "停车点关联",
    device_id: "D1",
    position: "P1",
    quantity: 1,
    unit: "台",
  });
  assert.ok(!entity(d, "devices", "D1").installed_location);
});
test("old 12-device and 8-completion deployment is unchanged by new linking workflows", () => {
  const d = makeDemo();
  const t = configureDeployment(d, {
    name: "开箱检查-补充",
    parent_id: "TPL-7.6",
    scope_id: "SC1",
    mode: "devices",
    unit: "台",
    owner_id: "U2",
    planned_start: "2026-09-21",
    planned_finish: "2026-10-02",
    device_ids: d.devices.map((x) => x.device_id),
  });
  const items = d.tests.filter((c) => c.task_id === t.task_id);
  recordDeployment(
    d,
    t.task_id,
    {
      item_ids: items.slice(0, 8).map((c) => c.record_id),
      date: TODAY,
      performer: "U2",
    },
    TODAY,
  );
  const events = structuredClone(d.quantities);
  network(d);
  assert.deepEqual(d.quantities, events);
  assert.equal(deploymentProgress(d, t).completed, 8);
  assert.equal(d.devices.length, 12);
});

test("old passed case is not accepted as verification of a newly linked upgrade", () => {
  const d = demo(),
    u = upgrade(d)[0];
  finishUpgrade(d, u.record_id, {
    result: "成功",
    after_version: "2.0",
    date: TODAY,
    performer: "李工",
  });
  assert.equal(caseState(entity(d, "tests", "C1"), d).last.test_result, "通过");
  linkVerification(d, [u.record_id], { type: "tests", id: "C1" });
  assert.equal(
    upgradeVerificationState(d, u.record_id, "tests", "C1").result,
    "待本次验证",
  );
  recordVerification(d, "tests", "C1", {
    result: "通过",
    date: TODAY,
    performer: "李工",
    confirm: true,
  });
  assert.equal(
    upgradeVerificationState(d, u.record_id, "tests", "C1").result,
    "通过",
  );
  assert.equal(
    upgradeVerificationState(d, u.record_id, "tests", "C1").completed,
    true,
  );
});
test("fixed assignment mirrors location while original numeric area is preserved", () => {
  const d = demo();
  d.devices.push({
    device_id: "R1",
    kind: "货架",
    mobility: "固定设备",
    equipment_no: "R01",
  });
  const s = saveSite(d, {
    item: "货架位01",
    record_kind: "固定设备安装",
    rack_region: "A区",
    area: 120,
    position: "R01",
    device_id: "R1",
    quantity: 1,
    unit: "套",
    allocation_status: "已安装",
  });
  assert.equal(entity(d, "devices", "R1").installed_location, "A区 / R01");
  assert.equal(s.area, 120);
  saveSite(d, { ...s, allocation_status: "已撤销" });
  assert.equal(entity(d, "devices", "R1").installed_location, "");
});
test("creating children under an executed leaf cannot silently replace old completion counts", () => {
  const d = demo();
  assert.throws(
    () =>
      createAction(d, {
        ...action,
        parent_id: "TPL-7.7",
        planned_start: "2026-09-21",
        planned_finish: "2026-09-25",
      }),
    /执行事实/,
  );
});

test("verification cannot pass before upgrade execution", () => {
  const d = demo(),
    u = upgrade(d)[0];
  const v = linkVerification(d, [u.record_id], { newTask: action });
  assert.throws(
    () =>
      recordVerification(d, v.type, v.id, {
        result: "通过",
        date: TODAY,
        performer: "李工",
        confirm: true,
      }),
    /先登记/,
  );
});
