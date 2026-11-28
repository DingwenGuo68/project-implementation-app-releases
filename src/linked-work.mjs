import { prepareIssueMembers } from "./issue-members.mjs";
import { projectBusinessDay } from "./project-time.mjs";
import { deviceWifi, isDeviceNetwork, siteWifi } from "./site-wifi.mjs";
import { uid, idKey } from "./data.mjs";
import {
  leafTasks,
  validateRow,
  validateTask,
  addExecution,
  caseState,
} from "./domain.mjs";
import { deploymentItems, deviceName, isDeployment } from "./deployment.mjs";
import {scopeDevices} from './hardware.mjs';
import { validateNetworkFields } from './network-fields.mjs';
import { effectiveNetworkConfig, prepareProfiledNetwork } from './network-profiles.mjs';
import { networkAddressConflict } from './network-address-conflict.mjs';
import { holdProgress, PROGRESS_HOLD, assertCompletionReady, currentTaskStatus } from './progress-impact.mjs';
import { applyPlanSchedule, acceptPlanTasks } from './plan-schedule.mjs';
import { validDate, isDirectRoot } from '../data-model/engineering/rules.mjs';
import { completeCaseTest, isCaseCompletionTask } from './test-case-workflow.mjs';

const assert = (ok, message) => {
  if (!ok) throw Error(message);
};
export const cleanDraft = (r) =>
  Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith("_")));
export const entity = (d, type, id) =>
  (d[type] || []).find((r) => r[idKey(type)] === id);
export const entityName = (d, type, id) => {
  const r = entity(d, type, id);
  if (!r) return id || "未关联";
  return type === "devices"
    ? deviceName(r)
    : r.title ||
        r.name ||
        r.service_name ||
        r.content ||
        r.item ||
        r.device_name ||
        id;
};
export const actionLabel = (d, t) =>
  `${t.wbs} ${t.name} · ${isDirectRoot(t) ? "直接执行" : entityName(d, "tasks", t.parent_id)} · ${t.owner_name || "待分配"} · ${t.planned_start || "—"} ~ ${t.planned_finish || "—"} · ${currentTaskStatus(t,d)}`;
export const availableActions = (d) => leafTasks(d);
export const taskDevices = (d, taskId) => {
  const ids = new Set(deploymentItems(d, taskId).map((c) => c.device_id));
  const task=d.tasks.find(t=>t.task_id===taskId);
  for(const v of related(d,'tasks',taskId,'devices'))ids.add(v.device_id);
  if(task?.scope_id && task.quantity_source!=='逐项用例')for(const v of scopeDevices(d,task.scope_id))ids.add(v.device_id);
  return d.devices.filter((r) => ids.has(r.device_id));
};
export function put(d, type, r) {
  const k = idKey(type),
    index = d[type].findIndex((x) => x[k] === r[k]);
  if (index < 0) d[type].push(r);
  else d[type][index] = r;
  return r;
}
export function linkObjects(
  d,
  source_type,
  source_id,
  target_type,
  target_id,
  relation = "关联",
  description = "",
) {
  assert(
    entity(d, source_type, source_id) && entity(d, target_type, target_id),
    "关联对象不存在，请重新选择",
  );
  const found = d.links.find(
    (l) =>
      l.source_type === source_type &&
      l.source_id === source_id &&
      l.target_type === target_type &&
      l.target_id === target_id &&
      l.relation === relation &&
      l.status === "有效",
  );
  if (found) return found;
  const row = {
    link_id: uid("LINK"),
    source_type,
    source_id,
    target_type,
    target_id,
    relation,
    description,
    status: "有效",
    effective_date: projectBusinessDay(d),
  };
  d.links.push(row);
  return row;
}
export function related(d, type, id, targetType, relation) {
  const ids = new Set();
  for (const l of d.links.filter(
    (l) => l.status === "有效" && (!relation || l.relation === relation),
  )) {
    if (
      l.source_type === type &&
      l.source_id === id &&
      l.target_type === targetType
    )
      ids.add(l.target_id);
    if (
      l.target_type === type &&
      l.target_id === id &&
      l.source_type === targetType
    )
      ids.add(l.source_id);
  }
  return (d[targetType] || []).filter((r) => ids.has(r[idKey(targetType)]));
}
export function configTasks(d, row) {
  const ids = new Set([
    row.task_id,
    ...related(d, "systems", row.record_id, "tasks", "工作内容").map(
      (t) => t.task_id,
    ),
  ]);
  return d.tasks.filter((t) => ids.has(t.task_id));
}
export function actionConfigs(d, taskId, deviceId) {
  return d.systems.filter(
    (s) =>
      (!deviceId || s.device_id === deviceId) &&
      configTasks(d, s).some((t) => t.task_id === taskId),
  );
}
export function createAction(d, input) {
  const draft={...d,tasks:structuredClone(d.tasks),project:{...d.project}};
  const result=createActionDraft(draft,input);
  acceptPlanTasks(d,draft.tasks);
  d.project.current_plan_version=draft.project.current_plan_version;
  return d.tasks.find(t=>t.task_id===result.task_id);
}
function createActionDraft(d, input) {
  const parent = entity(d, "tasks", input.parent_id);
  assert(
    parent && parent.applicability === "适用" && parent.status !== "已取消",
    "请选择已启用的主计划节点",
  );
  assert(
    !isDirectRoot(parent) && parent.node_type !== "实施动作" && parent.measure !== "数量",
    "请在主计划工作节点下新建，避免改变已有动作的完成统计",
  );
  assert(
    d.tasks.some((t) => t.parent_id === parent.task_id) ||
      (!parent.actual_start && !parent.actual_finish),
    "该节点已有执行事实；请先在计划中明确拆解，不能直接替换其完成统计",
  );
  assert(
    !d.tasks.some(
      (t) =>
        t.parent_id === parent.task_id &&
        t.name === input.name?.trim() &&
        t.status !== "已取消",
    ),
    "该节点已有同名动作，请关联已有动作",
  );
  const r = {
    ...input,
    task_id: uid("TASK"),
    name: input.name?.trim(),
    parent_id: parent.task_id,
    major_no: parent.major_no,
    wbs: `${parent.wbs}.${d.tasks.filter((t) => t.parent_id === parent.task_id).length + 1}`,
    node_type: "实施动作",
    applicability: "适用",
    measure: "完成确认",
    status: "未开始",
    actual_start: null,
    actual_finish: null,
  };
  validateTask(r, d);
  d.tasks.push(r);
  applyPlanSchedule(d);
  d.project.current_plan_version++;
  return d.tasks.find(t=>t.task_id===r.task_id);
}
export function saveConfig(d, input) {
  const row = {
    ...cleanDraft(input),
    record_id: input.record_id || uid("SYS"),
  };
  for (const key of ["service_name", "instance_key", "endpoint_name", "ip", "subnet", "gateway", "mac", "vlan", "ssid", "credential_reference"])
    if (row[key] != null) row[key] = String(row[key]).trim();
  assert(
    row.service_name?.trim(),
    "请填写服务或设备名称",
  );
  if (row.device_id) assert(entity(d, "devices", row.device_id), "设备不存在");
  if (isDeviceNetwork(row) && row.use_site_wifi === "是")
    assert(siteWifi(d).ssid, "请先配置现场 Wi-Fi，或选择独立配置");
  Object.assign(row, prepareProfiledNetwork(d, row));
  validateNetworkFields(effectiveNetworkConfig(d, row));
  const { error: addressConflict } = networkAddressConflict(d, row);
  if (addressConflict) throw Error(addressConflict);
  const configText = (value) => String(value ?? "").trim();
  const sameObject = (s) => row.device_id
    ? s.device_id === row.device_id
    : !s.device_id && configText(s.service_name) === row.service_name && configText(s.instance_key) === configText(row.instance_key);
  assert(
    !d.systems.some(
      (s) =>
        s.record_id !== row.record_id &&
        sameObject(s) &&
        configText(s.endpoint_name) === configText(row.endpoint_name) &&
        configText(s.ip) === configText(row.ip) &&
        configText(s.vlan) === configText(row.vlan) &&
        configText(deviceWifi(d, s).ssid) === configText(deviceWifi(d, row).ssid) &&
        configText(s.port) === configText(row.port) &&
        configText(s.url) === configText(row.url),
    ),
    "该对象的相同网络或访问配置已经存在，请编辑原记录；不同 IP 或网络用途可另行添加",
  );
  validateRow("systems", row, d);
  const old = entity(d, "systems", row.record_id);
  if (
    old &&
    d.upgrades.some(
      (u) => u.system_id === row.record_id && u.result && u.result !== "待执行",
    )
  )
    assert(
      row.current_version === old.current_version,
      "已有升级历史，当前版本请通过升级结果维护",
    );
  const taskIds = new Set(
    input._taskIds || configTasks(d, row).map((t) => t.task_id),
  );
  if (input._newTask) {
    assert(input._newTask.name?.trim(), "请填写新动作名称，或取消新建动作");
    taskIds.add(createAction(d, input._newTask).task_id);
  }
  // Retained links remain editable when their old action leaves the active plan.
  // Only newly selected actions must still be valid implementation leaves.
  const priorTaskIds = new Set(old ? configTasks(d, old).map((t) => t.task_id) : []);
  for (const id of taskIds)
    assert(
      priorTaskIds.has(id) || availableActions(d).some((t) => t.task_id === id),
      "配置只能关联有效实施叶子动作",
    );
  // Existing task_id is kept for legacy readers; additional work uses shared links.
  put(d, "systems", row);
  for (const id of taskIds)
    linkObjects(d, "tasks", id, "systems", row.record_id, "工作内容");
  return row;
}
export function saveIssue(d, input, editorRole) {
  const old = entity(d, "issues", input.issue_id);
  const r = {
    ...cleanDraft(input),
    issue_id: input.issue_id || uid("ISSUE"),
    registered_at: input.registered_at || projectBusinessDay(d),
    sequence:
      input.sequence ||
      Math.max(0, ...d.issues.map((i) => Number(i.sequence) || 0)) + 1,
  };
  const newMembers = prepareIssueMembers(d, r, input._newMemberRoles, editorRole, old);
  if (!["已解决", "已关闭"].includes(r.status)) {
    r.resolved_at = null;
    r.closed_at = null;
  } else if (r.status !== "已关闭") r.closed_at = null;
  assert(["P1", "P2", "P3"].includes(r.severity), "请选择 P1/P2/P3");
  validateRow("issues", r, d);
  let sourceRun;
  if (input._sourceRunId) {
    sourceRun = entity(d, "quantities", input._sourceRunId);
    assert(sourceRun?.execution_kind === "用例执行" && ["失败", "受阻"].includes(sourceRun.test_result), "原执行轮次不存在或不是异常结果");
  }
  const taskIds = [
    ...new Set([
      ...(sourceRun ? [sourceRun.task_id] : []),
      ...(input._taskIds || []),
      ...related(d, "issues", r.issue_id, "tasks").map((t) => t.task_id),
    ]),
  ];
  for (const id of taskIds) assert(entity(d, "tasks", id), "关联动作不存在");
  for (const id of input._deviceIds || []) {
    assert(entity(d, "devices", id), "受影响设备不存在");
    if (input._originTaskId)
      assert(
        taskDevices(d, input._originTaskId).some((x) => x.device_id === id),
        "设备不在当前动作范围",
      );
  }
  const newImpact = (ids, relation) => (ids || []).some(id => !d.links.some(l =>
    l.source_type === 'issues' && l.source_id === r.issue_id && l.target_type === 'tasks' &&
    l.target_id === id && l.relation === relation && l.status === '有效'));
  if (['已关闭', '已作废'].includes(r.status) &&
      (newImpact(input._blockingTaskIds, '阻隔') || newImpact(input._progressHoldTaskIds, PROGRESS_HOLD)))
    throw Error('问题关闭后不能新增阻隔或复核要求，请取消本次影响选择或先保存未关闭的问题');
  put(d, "issues", r);
  if (sourceRun) linkObjects(d, "issues", r.issue_id, "quantities", sourceRun.record_id, "来源执行");
  for (const id of taskIds)
    linkObjects(d, "issues", r.issue_id, "tasks", id, "关联", r.impact_scope);
  for (const id of input._deviceIds || [])
    linkObjects(d, "issues", r.issue_id, "devices", id, "影响", r.impact_scope);
  for (const id of input._scopeIds || [])
    linkObjects(d, "issues", r.issue_id, "scopes", id, "影响", r.impact_scope);
  for (const id of input._blockingTaskIds || []) {
    assert(taskIds.includes(id), "阻隔任务须在关联任务中选择");
    linkObjects(d, "issues", r.issue_id, "tasks", id, "阻隔", r.impact_scope);
  }
  for (const id of input._progressHoldTaskIds || []) {
    assert(taskIds.includes(id), '进度影响须在关联动作中选择');
    holdProgress(d,r.issue_id,id,r.impact_scope);
  }
  if (old && old.status !== r.status)
    d.journal.push({
      id: uid("LOG"),
      time: projectBusinessDay(d),
      text: `问题 ${r.title || r.issue_id}：${old.status} → ${r.status}`,
      issue_id: r.issue_id,
      before: old.status,
      after: r.status,
    });
  d.members.push(...newMembers);
  return r;
}
export function releaseLink(d, id, date, basis) {
  const row = d.links.find((l) => l.link_id === id);
  assert(row?.relation !== PROGRESS_HOLD, '进度影响请使用确认恢复进度，不能直接解除');
  assert(row?.status === "有效", "该关系已解除或不存在");
  assert(
    date &&
      date <= projectBusinessDay(d) &&
      (!row.effective_date || date >= row.effective_date) &&
      basis?.trim(),
    "请填写有效解除日期和依据，不能早于关系生效日",
  );
  Object.assign(row, {
    status: "已解除",
    released_date: date,
    release_basis: basis.trim(),
  });
}
export function saveSite(d, input) {
  const r = { ...cleanDraft(input), record_id: input.record_id || uid("SITE") };
  const old = entity(d, "site_records", r.record_id);
  assert(r.item?.trim(), "请填写位置或分配名称");
  if (
    [
      "固定设备安装",
      "停车点关联",
      "充电点关联",
      "作业分组",
      "业务服务范围",
    ].includes(r.record_kind)
  )
    assert(r.device_id || r.scope_id, "请选择具体设备或项目范围，明确分配对象");
  if (r.device_id) {
    const dev = entity(d, "devices", r.device_id);
    assert(dev, "请选择已有设备");
    assert(
      !(
        r.record_kind === "固定设备安装" &&
        (dev.mobility === "移动设备" || dev.kind === "AGV")
      ),
      "移动设备不能登记为固定安装",
    );
  }
  if (r.record_kind === "固定设备安装" && r.allocation_status !== "已撤销") {
    assert(r.position?.trim(), "固定安装须填写位置编号");
    assert(
      !d.site_records.some(
        (x) =>
          x.record_id !== r.record_id &&
          x.device_id &&
          x.device_id === r.device_id &&
          x.record_kind === "固定设备安装" &&
          x.allocation_status !== "已撤销",
      ),
      "该设备已有安装位置，请编辑原分配记录",
    );
  }
  if (r.quantity !== "" && r.quantity != null)
    assert(Number(r.quantity) > 0 && r.unit, "分配数量须为正并填写单位");
  if (r.device_id && Number(r.quantity) > 1)
    throw Error("已选具体设备时数量为 1；批量安装请选择项目范围并填写数量");
  if (r.task_id) assert(entity(d, "tasks", r.task_id), "关联动作不存在");
  validateRow("site_records", r, d);
  put(d, "site_records", r);
  if (
    old?.record_kind === "固定设备安装" &&
    old.device_id &&
    (old.device_id !== r.device_id ||
      r.record_kind !== "固定设备安装" ||
      r.allocation_status === "已撤销")
  ) {
    const previous = entity(d, "devices", old.device_id);
    if (
      previous?.installed_location ===
      [old.rack_region, old.position].filter(Boolean).join(" / ")
    )
      previous.installed_location = "";
  }
  if (
    r.record_kind === "固定设备安装" &&
    r.device_id &&
    r.allocation_status !== "已撤销"
  )
    entity(d, "devices", r.device_id).installed_location = [
      r.rack_region,
      r.position,
    ]
      .filter(Boolean)
      .join(" / ");
  return r;
}
export const versionField = (type, kind) =>
  type === "devices" && kind === "嵌入式程序"
    ? "firmware_version"
    : "current_version";
export const upgradePerformers = (d) =>
  (d.members || []).filter((m) => m.active !== "否" && m.name?.trim());
export const RELEASE_ENVIRONMENTS = ["测试环境", "生产环境"];
export function saveRelease(d, input) {
  if (input.id) assert(entity(d, "releases", input.id), "发布记录不存在，请重新选择");
  const release = input.id ? entity(d, "releases", input.id) : {
    id: uid("REL"), name: input.name?.trim(), package: input.package?.trim(), date: projectBusinessDay(d),
  };
  assert(release?.name && release.package, "请填写发布名称和发布包编号或链接");
  if (input.source) {
    const { type, id } = input.source;
    assert(["issues", "requests"].includes(type), "发布可关联问题或需求");
    assert(entity(d, type, id), "来源问题或需求已不存在");
  }
  if (!input.id) (d.releases ??= []).push(release);
  if (input.source) {
    const { type, id } = input.source;
    linkObjects(d, type, id, "releases", release.id, "发布");
  }
  return release;
}
export function defaultUpgradePerformer(d, preferredName = "") {
  const members = upgradePerformers(d);
  return members.find((m) => m.name === preferredName)?.name || members[0]?.name || "";
}
function requireUpgradePerformer(d, name) {
  const member = upgradePerformers(d).find((m) => m.name === name);
  assert(member, "请选择在用项目成员作为执行人");
  return member;
}
export function createUpgrade(d, input) {
  assert(input.targets?.length, "请选择至少一个升级对象");
  assert(
    input.target_version?.trim() &&
      input.reason?.trim() &&
      input.performer?.trim(),
    "请填写目标版本、升级原因和执行人",
  );
  assert(validDate(input.date) && input.date <= projectBusinessDay(d), "请填写有效升级日期，且不能在未来");
  const performer = requireUpgradePerformer(d, input.performer);
  const release = input.release_id && entity(d, "releases", input.release_id);
  if (input.release_id) {
    assert(release, "发布记录不存在，请重新选择");
    assert(RELEASE_ENVIRONMENTS.includes(input.environment), "请选择本批次的实际部署环境");
  }
  const selected = [...new Set(input.targets)];
  const batch_id = uid("UPB");
  return selected.map((key) => {
    const [type, id] = key.split(":");
    assert(["devices", "systems"].includes(type), "升级对象类型无效");
    const object = entity(d, type, id);
    assert(object, "升级对象不存在");
    assert(
      type !== "systems" || object.record_kind !== "设备网络",
      "设备网络端点不作为软件升级对象，请选择设备台账中的设备",
    );
    const field = versionField(type, input.kind);
    const r = {
      record_id: uid("UP"),
      batch_id,
      ...(release && { release_id: release.id, environment: input.environment }),
      date: input.date,
      kind: input.kind,
      package: release?.package || input.package || "",
      content: input.content || "",
      performer: performer.name,
      reason: input.reason,
      notes: input.notes || "",
      device_name: entityName(d, type, id),
      device_id: type === "devices" ? id : "",
      system_id: type === "systems" ? id : "",
      before_version: upgradeObjectVersion(object, field, release ? input.environment : undefined),
      target_version: input.target_version,
      after_version: "",
      result: "待执行",
      version_field: field,
    };
    d.upgrades.push(r);
    for (const issue of input.issueIds || [])
      linkObjects(d, "upgrades", r.record_id, "issues", issue, "解决问题");
    return r;
  });
}
export function upgradeObjectVersion(object, field, environment) {
  return (environment === "测试环境" ? object.test_versions?.[field] : object[field]) || "";
}
export function finishUpgrade(d, id, input) {
  const r = entity(d, "upgrades", id);
  assert(r, "升级记录不存在");
  assert(
    !r.result || r.result === "待执行",
    "结果已登记，请新增一次升级或回退记录，保留历史",
  );
  assert(["成功", "失败", "已回退"].includes(input.result), "请选择实际结果");
  assert(
    validDate(input.date) && input.date <= projectBusinessDay(d) && input.performer?.trim(),
    "请填写有效的实际日期和执行人",
  );
  if (r.release_id) assert(input.date >= r.date, "实际升级日期不能早于本批次登记的升级日期");
  requireUpgradePerformer(d, input.performer);
  const type = r.device_id ? "devices" : "systems",
    object = entity(d, type, r.device_id || r.system_id);
  assert(object, "升级对象不存在，无法登记结果");
  const field = r.version_field || versionField(type, r.kind);
  assert(
    upgradeObjectVersion(object, field, r.environment) === (r.before_version || ""),
    "对象版本已变化，请重新核对后新建升级记录",
  );
  if (input.result === "成功" || input.result === "已回退")
    assert(input.after_version?.trim(), "请填写实际升级后或回退后版本");
  if (input.result === "失败")
    assert(
      !input.after_version || input.after_version === r.before_version,
      "失败不能将当前版本改为未确认的新版本",
    );
  const { result, date, performer, after_version, notes } = input;
  Object.assign(r, { result, date, performer, after_version, notes, version_field: field });
  if (result === "成功" || result === "已回退") {
    if (r.environment === "测试环境") (object.test_versions ??= {})[field] = after_version;
    else object[field] = after_version;
  }
  return r;
}
export function linkVerification(d, upgradeIds, input) {
  let type = input.type || "tasks",
    id = input.id;
  if (input.newTask) {
    type = "tasks";
    id = createAction(d, { ...input.newTask, category: "升级验证" }).task_id;
  }
  const target = entity(d, type, id);
  assert(
    target && ["tasks", "tests"].includes(type),
    "请选择验证动作或测试用例",
  );
  const task = type === "tasks" ? target : entity(d, "tasks", target.task_id);
  assert(
    availableActions(d).some((t) => t.task_id === task?.task_id) &&
      !isDeployment(task),
    "请选择有效的非部署验证动作或测试用例",
  );
  if (type === "tasks")
    assert(
      task.measure === "完成确认",
      "数量任务请选择具体测试用例，避免重复计算",
    );
  else assert(target.active === "是", "不能关联停用用例");
  for (const upId of upgradeIds) {
    const up = entity(d, "upgrades", upId);
    assert(up, "升级记录不存在");
    const verification = linkObjects(d, "upgrades", upId, type, id, "验证");
    if (verification.verification_after_event_id === undefined)
      verification.verification_after_event_id =
        verificationEvents(d, type, id).at(-1)?.record_id || "";
    linkObjects(
      d,
      type,
      id,
      up.device_id ? "devices" : "systems",
      up.device_id || up.system_id,
      "验证对象",
    );
    for (const issue of related(d, "upgrades", upId, "issues", "解决问题"))
      linkObjects(d, "issues", issue.issue_id, type, id, "验证");
  }
  return { type, id };
}
export function verificationState(d, type, id) {
  const r = entity(d, type, id);
  if (type === "tests") {
    const s = caseState(r, d);
    return { result: s.last?.test_result || "未执行", completed: s.confirmed };
  }
  const events = d.quantities.filter(
    (e) => e.task_id === id && e.execution_kind === "动作验证",
  );
  return {
    result: events.at(-1)?.test_result || "未执行",
    completed: r?.status === "已完成",
  };
}
const verificationEvents = (d, type, id) =>
  d.quantities.filter((e) =>
    type === "tests"
      ? e.test_case_id === id && e.execution_kind === "用例执行"
      : e.task_id === id && e.execution_kind === "动作验证",
  );
export function upgradeVerificationState(d, upgradeId, type, id) {
  const link = d.links.find(
    (l) =>
      l.source_type === "upgrades" &&
      l.source_id === upgradeId &&
      l.target_type === type &&
      l.target_id === id &&
      l.relation === "验证" &&
      l.status === "有效",
  );
  const upgrade = entity(d, "upgrades", upgradeId);
  if (upgrade?.release_id || upgrade?.system_id && RELEASE_ENVIRONMENTS.includes(upgrade.environment)) {
    const last = link && d.quantities.findLast(e => e.execution_kind === "发布验证" && e.upgrade_id === upgradeId &&
      e.verification_type === type && e.verification_id === id && e.environment === upgrade.environment && e.actual_version === upgrade.after_version &&
      (upgrade.release_id ? e.release_id === upgrade.release_id : e.verification_scope === "单次系统升级" && !e.release_id));
    return { result: last?.test_result || "待本次验证", completed: !!last?.work_confirmed, event: last || null };
  }
  const all = verificationEvents(d, type, id),
    marker = link?.verification_after_event_id;
  if (marker === undefined) return verificationState(d, type, id); // Preserve early local prototype links without fabricating a cutoff.
  const index = marker ? all.findIndex((e) => e.record_id === marker) : -1;
  if (marker && index < 0) return { result: "记录待核对", completed: false };
  const last = all.slice(index + 1).at(-1);
  return {
    result: last?.test_result || "待本次验证",
    completed: !!last?.work_confirmed,
  };
}
export function recordVerification(d, type, id, input) {
  const target = entity(d, type, id),
    task = type === "tasks" ? target : entity(d, "tasks", target?.task_id);
  assert(
    task &&
      availableActions(d).some((t) => t.task_id === task.task_id) &&
      !isDeployment(task),
    "验证对象已失效",
  );
  assert(
    validDate(input.date) && input.date <= projectBusinessDay(d) && input.performer,
    "请填写执行人和有效执行日期",
  );
  assert(["通过", "失败", "受阻"].includes(input.result), "请选择验证结果");
  const performer = requireUpgradePerformer(d, input.performer);
  const upgrades = related(d, type, id, "upgrades", "验证");
  if (input.upgradeId) {
    const up = upgrades.find(row => row.record_id === input.upgradeId &&
      (row.release_id || row.system_id && RELEASE_ENVIRONMENTS.includes(row.environment)));
    assert(up, "请选择与当前动作或用例关联的环境升级对象");
    assert(!input.environment || input.environment === up.environment, "验证环境与升级对象不一致，请重新选择");
    assert(["成功", "已回退"].includes(up.result), "请先登记升级成功或实际回退，再验证对应版本");
    assert(input.date >= up.date, "验证日期不能早于关联升级日期");
    assert(type !== "tests" || target.active === "是", "用例已停用");
    addExecution(d, {
      record_kind: "实际执行", execution_kind: "发布验证",
      task_id: task.task_id, test_case_id: type === "tests" ? id : "",
      verification_type: type, verification_id: id, upgrade_id: up.record_id,
      release_id: up.release_id, environment: up.environment, actual_version: up.after_version,
      ...(!up.release_id && { verification_scope: "单次系统升级" }),
      business_date: input.date, performed_by: performer.member_id,
      performer_name: performer.name, test_result: input.result, reason: input.notes,
      work_confirmed: !!input.confirm,
    });
    return;
  }
  assert(!upgrades.some(up => !up.release_id && up.system_id && RELEASE_ENVIRONMENTS.includes(up.environment)),
    "请选择本次实际验证的系统升级对象与环境");
  if (type === 'tasks' && input.confirm) assertCompletionReady(d,task.task_id);
  for (const u of upgrades.filter(row => !row.release_id)) {
    assert(
      u.result && u.result !== "待执行",
      "请先登记关联对象的实际升级结果，再执行升级后验证",
    );
    assert(input.date >= u.date, "验证日期不能早于关联升级日期");
  }
  if (type === "tests") {
    assert(target.active === "是", "用例已停用");
    if (isCaseCompletionTask(task)) {
      return completeCaseTest(d, { task_id: task.task_id, test_case_id: id, business_date: input.date,
        performed_by: performer.member_id, test_result: input.result, reason: input.notes,
        environment: input.environment || '', uat_steps: input.uat_steps,
      }, { confirmPassed: !!input.confirm });
    }
    const attempt =
      Math.max(
        0,
        ...d.quantities
          .filter((e) => e.test_case_id === id)
          .map((e) => e.attempt || 0),
      ) + 1;
    const candidate = { ...d, quantities: d.quantities };
    addExecution(candidate, {
      task_id: task.task_id,
      record_kind: "实际执行",
      execution_kind: "用例执行",
      test_case_id: id,
      attempt,
      test_result: input.result,
      business_date: input.date,
      reason: input.notes,
      performed_by: performer.member_id,
      work_confirmed: !!input.confirm,
    });
    if (input.confirm && !caseState(target, d).confirmed) {
      addExecution(candidate, {
        task_id: task.task_id,
        record_kind: "实际执行",
        execution_kind: "完成确认",
        test_case_id: id,
        business_date: input.date,
        performed_by: performer.member_id,
      });
    }
    d.quantities = candidate.quantities;
  } else {
    assert(task.measure === "完成确认", "数量验证请选择具体用例");
    assert(
      !task.actual_start || input.date >= task.actual_start,
      "执行日期不能早于动作实际开始",
    );
    if (task.status === "已完成" && input.result !== "通过")
      throw Error(
        "该动作已完成；请在主计划明确重开后登记失败复测，保留原完成事实",
      );
    d.quantities.push({
      record_id: uid("EV"),
      task_id: id,
      record_kind: "实际执行",
      execution_kind: "动作验证",
      business_date: input.date,
      test_result: input.result,
      performer_name: performer.name,
      performed_by: performer.member_id,
      reason: input.notes,
      work_confirmed: !!input.confirm,
    });
    task.actual_start ||= input.date;
    if (input.confirm && task.status !== "已完成") {
      task.status = "已完成";
      task.actual_finish = input.date;
    } else if (task.status !== "已完成") task.status = "进行中";
  }
}
