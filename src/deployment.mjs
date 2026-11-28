import {
  quantityState,
  isDirectRoot,
  isExecutablePlanTask,
  isPlanActionNode,
  validateExecutions,
} from "../data-model/engineering/rules.mjs";
import { isHardwareScope, isConstructionScope } from "./hardware.mjs";
import { assertCompletionReady } from './progress-impact.mjs';
import { requireDeviceIps } from './network-confirmation.mjs';
import { usesPercentProgress } from './percent-progress.mjs';
import { applyPlanSchedule, acceptPlanTasks } from './plan-schedule.mjs';

const id = (prefix) => prefix + "-" + crypto.randomUUID();
export const isDeployment = (t) => t?.category === "设备部署";
// Only leaf implementation actions can become deployment work; test totals stay separate.
export const deploymentCandidates = (d) =>
  d.tasks.filter(
    (t) =>
      (isExecutablePlanTask(t, d.tasks) || isDeployment(t) &&
        t.applicability === "适用" && t.status !== "已取消" &&
        !d.tasks.some(c => c.parent_id === t.task_id)) &&
      (isDeployment(t) || (isPlanActionNode(t, d.tasks) && t.measure !== "数量")),
  );
export function deploymentConflict(d, input) {
  return deploymentCandidates(d).find(
    (t) =>
      t.task_id !== input.task_id &&
      t.parent_id === input.parent_id &&
      t.name.trim() === input.name?.trim() &&
      (isDeployment(t) ? (t.scope_id || "") === (input.scope_id || "") : !input.task_id),
  );
}
export const deviceName = (d) =>
  d?.vehicle_no || d?.equipment_no || d?.sn || "设备未登记";
export const deploymentDeviceType = (device) =>
  String(device?.kind || "").trim() || "__untyped__";
export const deploymentDeviceTypes = (devices) =>
  [...new Set(devices.map(deploymentDeviceType))].sort((a, b) =>
    a.localeCompare(b, "zh-CN"));
export const filterDeploymentDevices = (devices, type = "", query = "") => {
  const text = query.trim().toLocaleLowerCase();
  return devices.filter(device =>
    (!type || deploymentDeviceType(device) === type) &&
    (!text || [device.vehicle_no, device.equipment_no, device.sn, device.kind, device.implementation_batch, device.nameplate]
      .some(value => String(value || "").toLocaleLowerCase().includes(text))));
};
export const mergeDeviceSelection = (selected, filteredDevices) =>
  [...new Set([...selected, ...filteredDevices.map(device => device.device_id)])];
export const deploymentItems = (d, taskId) =>
  d.tests.filter((c) => c.task_id === taskId && c.active === "是");
export function confirmation(d, item) {
  const own = d.quantities.filter((e) => e.test_case_id === item.record_id);
  const revoked = new Set(
    own
      .filter((e) => e.execution_kind === "撤销确认")
      .map((e) => e.reverses_id),
  );
  return own.find(
    (e) => e.execution_kind === "完成确认" && !revoked.has(e.record_id),
  );
}
export const deploymentProgress = (d, t) =>
  quantityState(t, d.quantities, d.tests);
export function registrationAction(task, progress) {
  if (task.status === "已完成") return "查看进度";
  if (progress && progress.completed >= progress.planned) return "核对完成情况";
  if (progress && task.quantity_source === "逐项用例") {
    return `继续登记 ${progress.planned - progress.completed} ${task.unit || "台"}`;
  }
  return "登记进度";
}

export const remainingCorrection = (d, e) =>
  e.quantity +
  d.quantities
    .filter(
      (x) => x.execution_kind === "数量更正" && x.reverses_id === e.record_id,
    )
    .reduce((n, x) => n + x.quantity, 0);
function requireTask(d, taskId) {
  const t = d.tasks.find((t) => t.task_id === taskId);
  if (!isDeployment(t) || t.applicability !== "适用" || t.status === "已取消")
    throw Error("请选择有效的设备部署工作项");
  if (
    d.tasks.some(
      (c) =>
        c.parent_id === t.task_id &&
        c.applicability === "适用" &&
        c.status !== "已取消",
    )
  )
    throw Error("汇总节点不能登记设备完成量");
  return t;
}
function checkDate(day, today) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day
  )
    throw Error("请填写有效业务日期");
  if (day > today) throw Error("实际日期不能晚于当前项目业务日");
}
function validate(d, ids = []) {
  validateExecutions(d.tasks, d.quantities, d.tests, { newRecordIds: ids });
  for (const t of d.tasks.filter(isDeployment)) {
    const items = deploymentItems(d, t.task_id),
      seen = new Set();
    for (const c of items) {
      if (!c.device_id || !d.devices.some((x) => x.device_id === c.device_id))
        throw Error("部署明细缺少有效设备关联");
      if (seen.has(c.device_id)) throw Error("同一工作项不能重复关联同一设备");
      seen.add(c.device_id);
    }
    if (deploymentProgress(d, t).overTarget)
      throw Error("累计完成量不能超过本工作项目标");
  }
}
// Candidate task dates and device details are committed together only after validation.
export function configureDeployment(d, input) {
  const draft={...d,tasks:structuredClone(d.tasks),tests:structuredClone(d.tests),project:{...d.project}};
  const result=configureDeploymentDraft(draft,input);
  acceptPlanTasks(d,draft.tasks);
  const oldItems=new Map(d.tests.map(c=>[c.record_id,c]));
  const items=draft.tests.map(c=>oldItems.has(c.record_id)?Object.assign(oldItems.get(c.record_id),c):c);
  d.tests.splice(0,d.tests.length,...items);
  d.project.current_plan_version=draft.project.current_plan_version;
  return d.tasks.find(t=>t.task_id===result.task_id);
}
function configureDeploymentDraft(d, input) {
  const old = d.tasks.find((t) => t.task_id === input.task_id);
  if (input.task_id && !old) throw Error("原动作已不存在，请重新选择已有动作");
  if (old && d.tasks.some((c) => c.parent_id === old.task_id))
    throw Error("请选择具体任务，不能覆盖汇总节点");
  if (old && !deploymentCandidates(d).some((t) => t.task_id === old.task_id))
    throw Error("请选择适用且未取消的任务，联调测试不能转为设备部署");
  const direct = isDirectRoot(old);
  const parent = direct ? null : d.tasks.find(t => t.task_id === (old?.parent_id || input.parent_id));
  if (
    !direct && (!parent || isDirectRoot(parent) ||
      parent.measure === "数量" ||
      parent.applicability !== "适用" ||
      parent.status === "已取消")
  )
    throw Error("请选择有效的主归属工作节点");
  if (!input.name?.trim()) throw Error("请填写动作名称");
  if (
    !old &&
    parent.node_type !== "大节点" &&
    !d.tasks.some((t) => t.parent_id === parent.task_id) &&
    (parent.status === "已完成" ||
      parent.actual_start ||
      parent.actual_finish ||
      d.quantities.some((e) => e.task_id === parent.task_id))
  )
    throw Error(
      "该节点已有执行事实；请先在主计划明确拆解方案，不能直接改成汇总节点",
    );
  const scopeId = input.scope_id || "";
  const scope = scopeId ? d.scopes.find((s) => s.scope_id === scopeId) : null;
  if (scopeId && (!isHardwareScope(scope) || scope.active===false)) throw Error("关联范围需选择已启用的硬件或施工范围；也可不关联范围");
  if (isConstructionScope(scope) && input.mode === "devices")
    throw Error("施工范围按数量或整体任务跟踪，不登记为逐台设备");
  if (
    isConstructionScope(scope) &&
    ["网络信息", "系统与网络"].includes(input.work_content)
  )
    throw Error("施工任务不适用设备入网，可选择检查与质量记录等工作内容");
  const ownEvents = d.quantities.filter((e) => e.task_id === old?.task_id);
  const progressMode = usesPercentProgress(input.mode) ? input.mode : null;
  if ((progressMode || old?.progress_mode) && (old?.progress_mode || null) !== progressMode &&
      (old?.status === '已完成' || ownEvents.some(event => usesPercentProgress(event.progress_mode))))
    throw Error('已有百分比登记或已确认完成，请保留原登记方式');
  if (input.mode === "overall" || progressMode) {
    if (
      old &&
      isDeployment(old) &&
      (ownEvents.length || deploymentItems(d, old.task_id).length)
    )
      throw Error("已有数量执行或设备明细，不能改为整体确认");
    if (old && ownEvents.length && (old.scope_id || "") !== scopeId)
      throw Error("已有执行记录，不能直接改变工作范围");
    if (
      deploymentConflict(d, {
        ...input,
        parent_id: parent?.task_id ?? null,
        scope_id: scopeId,
      })
    )
      throw Error("该节点已有同名动作，请选择已有动作维护");
    const t = {
      ...old,
      task_id: old?.task_id || id("HW"),
      name: input.name.trim(),
      detail: input.detail ?? old?.detail,
      parent_id: parent?.task_id ?? null,
      major_no: parent?.major_no ?? old.major_no,
      wbs:
        old?.wbs ||
        `${parent.wbs}.${Math.max(0, ...d.tasks.filter((x) => x.parent_id === parent.task_id).map((x) => Number(x.wbs.split(".").at(-1)) || 0)) + 1}`,
      // 未拆分动作的小节点直接承担现场工作时保留节点类型，之后仍可按计划拆分。
      node_type: direct ? "大节点" : old?.node_type === "小节点" ? "小节点" : "实施动作",
      applicability: "适用",
      category: "硬件实施",
      scope_id: scopeId || null,
      hardware_category: Object.hasOwn(input, "hardware_category") ? input.hardware_category?.trim() || "" : old?.hardware_category || "",
      work_area: Object.hasOwn(input, "area") ? input.area?.trim() || "" : old?.work_area || "",
      measure: "完成确认",
      progress_mode: progressMode,
      quantity_source: null,
      planned_quantity: null,
      unit: null,
      owner_id: input.owner_id,
      owner_name: d.members.find((m) => m.member_id === input.owner_id)?.name,
      planned_start: input.planned_start,
      planned_finish: input.planned_finish,
      status: old?.status || "未开始",
      work_content: input.work_content || "无",
    };
    if (!t.owner_name) throw Error("请选择负责人");
    if (old) d.tasks[d.tasks.indexOf(old)] = t;
    else d.tasks.push(t);
    applyPlanSchedule(d);
    d.project.current_plan_version++;
    return d.tasks.find(x=>x.task_id===t.task_id);
  }
  if (input.hardware_category?.trim() && input.hardware_category.trim()!==old?.hardware_category && d.projectOptions?.inactive?.hardwareGroups?.includes(input.hardware_category.trim())) throw Error("该硬件分类已停用");
  const source = input.mode === "devices" ? "逐项用例" : "手工数量";
  if (
    old &&
    ownEvents.length &&
    (!isDeployment(old) ||
      old.quantity_source !== source ||
      (old.scope_id || "") !== scopeId ||
      old.unit !== input.unit)
  )
    throw Error("已有执行记录，不能直接改统计方式、设备范围或单位");
  if (input.area?.trim()) {
    if (scope?.device_kind === "AGV")
      throw Error("AGV不能设置固定安装区域；请按设备或实施批次选择");
  }
  const taskId = old?.task_id || id("DEP");
  if (
    deploymentConflict(d, {
      ...input,
      parent_id: parent?.task_id ?? null,
      scope_id: scopeId,
    })
  )
    throw Error("该节点已有同名动作或相同范围的工作项，请选择已有动作维护");
  if (old && !isDeployment(old) && (old.status === "已完成" || old.actual_finish))
    throw Error("原动作已有完成事实，请保留整体任务确认；不能直接改为数量或逐设备统计，也不会自动复制设备完成记录");
  const selected = [...new Set(input.device_ids || [])];
  const previousItems = deploymentItems(d, taskId);
  if (source === "逐项用例") {
    if (!selected.length) throw Error("至少选择一台设备");
    if (previousItems.some((c) => !selected.includes(c.device_id)))
      throw Error("已有设备关联请保留；范围缩减需要单独核对历史记录");
    for (const deviceId of selected) {
      const device = d.devices.find((x) => x.device_id === deviceId);
      if (!device) throw Error('所选设备不存在，请从实际台账选择');
    }
  } else if (previousItems.length)
    throw Error("已有逐设备明细，不可直接切换为数量填报");
  const target = source === "逐项用例" ? selected.length : Number(input.target);
  if (source === "逐项用例" && scope?.unit && input.unit !== scope.unit)
    throw Error("逐设备统计单位须与设备范围一致");
  if (!Number.isInteger(target) || target <= 0 || !input.unit?.trim())
    throw Error("请填写正整数目标量和单位");
  const t = {
    ...old,
    task_id: taskId,
    name: input.name.trim(),
    detail: input.detail ?? old?.detail,
    parent_id: parent?.task_id ?? null,
    major_no: parent?.major_no ?? old.major_no,
    wbs:
      old?.wbs ||
      `${parent.wbs}.${Math.max(0, ...d.tasks.filter((x) => x.parent_id === parent.task_id).map((x) => Number(x.wbs.split(".").at(-1)) || 0)) + 1}`,
    node_type: direct ? "大节点" : old?.node_type === "小节点" ? "小节点" : "实施动作",
    applicability: "适用",
    category: "设备部署",
    scope_id: scopeId || null,
    hardware_category: Object.hasOwn(input, "hardware_category") ? input.hardware_category?.trim() || "" : old?.hardware_category || "",
    work_area: Object.hasOwn(input, "area") ? input.area?.trim() || "" : old?.work_area || "",
    measure: "数量",
    progress_mode: null,
    quantity_source: source,
    planned_quantity: target,
    unit: input.unit.trim(),
    work_content: input.work_content || old?.work_content || "无",
    quantity_precision: 0,
    owner_id: input.owner_id,
    owner_name: d.members.find((m) => m.member_id === input.owner_id)?.name,
    planned_start: input.planned_start,
    planned_finish: input.planned_finish,
    status: old?.status || "未开始",
    actual_start: old?.actual_start || null,
    actual_finish: isDeployment(old) ? old.actual_finish : null,
  };
  if (old && !isDeployment(old))
    t.notes = [
      old.notes,
      `转换前整体状态：${old.status}；原实际完成：${old.actual_finish || "未填写"}。重新关联后不推断逐台完成事实。`,
    ]
      .filter(Boolean)
      .join("\n");
  if (!t.owner_name) throw Error("请选择负责人");
  if (t.status === "已完成" && target !== old.planned_quantity) {
    t.status = "进行中";
    t.actual_finish = null;
  }
  if (old) d.tasks[d.tasks.indexOf(old)] = t;
  else d.tasks.push(t);
  if (source === "逐项用例")
    for (const deviceId of selected)
      if (!previousItems.some((c) => c.device_id === deviceId))
        d.tests.push({
          record_id: id("DEPITEM"),
          task_id: taskId,
          device_id: deviceId,
          category: "部署检查",
          content: t.name,
          active: "是",
        });
  applyPlanSchedule(d);
  validate(d);
  d.project.current_plan_version++;
  return d.tasks.find(x=>x.task_id===t.task_id);
}
export function recordDeployment(d, taskId, input, today) {
  const t = requireTask(d, taskId);
  checkDate(input.date, today);
  const person = d.members.find(m => m.member_id === input.performer && m.active !== '否' && m.name?.trim());
  if (!person) throw Error("请选择在用项目成员作为实际执行人");
  const base = {
    task_id: taskId,
    record_kind: "实际执行",
    business_date: input.date,
    performed_by: person.member_id,
    performer_name: person.name,
    reason: input.reason || "",
  };
  const added = [];
  if (t.quantity_source === "逐项用例") {
    const selected = [...new Set(input.item_ids || [])];
    if (!selected.length) throw Error("请选择要确认的设备");
    const items = deploymentItems(d, taskId);
    const checkedItems = selected.map(itemId => {
      const c = items.find(c => c.record_id === itemId);
      if (!c) throw Error("设备明细不属于当前动作");
      if (confirmation(d, c)) throw Error("所选设备已完成，请勿重复确认");
      return c;
    });
    requireDeviceIps(d, t, checkedItems);
    for (const item of checkedItems) {
      added.push({
        ...base,
        record_id: id("EXEC"),
        test_case_id: item.record_id,
        execution_kind: "完成确认",
      });
    }
  } else {
    const quantity = Number(input.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0)
      throw Error("本次完成数量须为正整数");
    if (deploymentProgress(d, t).completed + quantity > t.planned_quantity)
      throw Error("本次完成量超过剩余数量，请先核对计划范围");
    added.push({
      ...base,
      record_id: id("EXEC"),
      execution_kind: "数量确认",
      quantity,
      unit: t.unit,
    });
  }
  d.quantities.push(...added);
  t.actual_start = [t.actual_start, input.date].filter(Boolean).sort()[0];
  if (t.status !== "已完成") t.status = "进行中";
  validate(
    d,
    added.map((e) => e.record_id),
  );
}
export function reverseDeployment(
  d,
  recordId,
  { date, reason, performer },
  today,
) {
  const original = d.quantities.find((e) => e.record_id === recordId);
  if (!original) throw Error("原记录不存在");
  const t = requireTask(d, original.task_id);
  checkDate(date, today);
  const person = d.members.find(m => m.member_id === performer && m.active !== '否' && m.name?.trim());
  if (!person || !reason?.trim()) throw Error("请填写更正原因并选择执行人");
  const delta =
    original.execution_kind === "数量确认"
      ? remainingCorrection(d, original)
      : 0;
  if (original.execution_kind === "数量确认" && delta <= 0)
    throw Error("原记录已全部撤销");
  const event = {
    record_id: id("EXEC"),
    task_id: t.task_id,
    record_kind: "实际执行",
    execution_kind:
      original.execution_kind === "完成确认" ? "撤销确认" : "数量更正",
    test_case_id: original.test_case_id,
    reverses_id: recordId,
    business_date: date,
    performed_by: person.member_id,
    performer_name: person.name,
    reason: reason.trim(),
    ...(original.execution_kind === "数量确认"
      ? { quantity: -delta, unit: t.unit }
      : {}),
  };
  d.quantities.push(event);
  t.status = "进行中";
  t.actual_finish = null;
  validate(d, [event.record_id]);
}
export function finishDeployment(d, taskId, date, today) {
  assertCompletionReady(d,taskId);
  const t = requireTask(d, taskId);
  checkDate(date, today);
  if (deploymentProgress(d, t).completed !== t.planned_quantity)
    throw Error("完成量尚未达到目标");
  const last = d.quantities
    .filter((e) => e.task_id === taskId && e.record_kind === "实际执行")
    .map((e) => e.business_date)
    .sort()
    .at(-1);
  if (last && date < last)
    throw Error("工作项完成日期不能早于最后一条执行记录");
  t.status = "已完成";
  t.actual_finish = date;
  validate(d);
}
export function batchDevices(d, input) {
  const scope = d.scopes.find(
    (s) =>
      s.scope_id === input.scope_id &&
      s.kind === "设备范围" &&
      !isConstructionScope(s),
  );
  const count = Number(input.count),
    start = Number(input.start);
  if (
    !scope ||
    !input.prefix?.trim() ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 500 ||
    !Number.isInteger(start) ||
    start < 1
  )
    throw Error("请选择范围，填写编号前缀、起始号和1—500台数量");
  const numbers = new Set(
    d.devices.flatMap((x) => [x.vehicle_no, x.equipment_no]).filter(Boolean),
  );
  const rows = Array.from({ length: count }, (_, i) => {
    const number = input.prefix + String(start + i).padStart(3, "0");
    if (numbers.has(number)) throw Error(`设备编号重复：${number}`);
    return {
      device_id: id("DEVICE"),
      kind: scope.device_kind,
      nameplate: scope.device_model,
      scope_id: scope.scope_id,
      mobility: scope.device_kind === "AGV" ? "移动设备" : "固定设备",
      ...(scope.device_kind === "AGV"
        ? { vehicle_no: number }
        : { equipment_no: number }),
      implementation_batch: input.batch || "",
    };
  });
  d.devices.push(...rows);
  return rows;
}

export function planDeploymentDay(d, taskId, date, quantity) {
  const t = requireTask(d, taskId);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date ||
    date < t.planned_start ||
    date > t.planned_finish
  )
    throw Error("日计划须在工作项计划日期内");
  const n = Number(quantity);
  if (!Number.isInteger(n) || n < 0) throw Error("日计划数量须为非负整数");
  const other = d.quantities.filter(
    (e) =>
      !(
        e.task_id === taskId &&
        e.record_kind === "日计划" &&
        e.business_date === date
      ),
  );
  const total =
    other
      .filter((e) => e.task_id === taskId && e.record_kind === "日计划")
      .reduce((sum, e) => sum + e.quantity, 0) + n;
  if (total > t.planned_quantity)
    throw Error("每日计划合计不能超过工作项目标，请先调整原计划");
  d.quantities = [
    ...other,
    {
      record_id: id("DAYPLAN"),
      task_id: taskId,
      record_kind: "日计划",
      business_date: date,
      quantity: n,
      unit: t.unit,
    },
  ];
  validate(d);
}

export function seedDeploymentDemo(d, day) {
  const scope = d.scopes.find((s) => s.scope_id === "SC1");
  scope.planned_quantity = 100;
  for (const device of d.devices) device.scope_id = "SC1";
  batchDevices(d, {
    scope_id: "SC1",
    count: 88,
    start: 13,
    prefix: "AGV-",
    batch: "第二批",
  });
  d.deliveries.push({
    delivery_id: "DEL-AGV-2",
    material_id: "MAT1",
    name: "Q1P机器人",
    batch: "第二批",
    planned_quantity: 88,
    received_quantity: 88,
    usable_quantity: 88,
    unit: "台",
    planned_date: "2026-09-21",
    actual_date: "2026-09-21",
    receiver_name: "李工",
  });
  d.devices.forEach((device, i) => {
    device.arrival_date = i < 12 ? "2026-09-20" : "2026-09-21";
    device.delivery_id = i < 12 ? "DEL1" : "DEL-AGV-2";
  });
  const ids = d.devices.map((x) => x.device_id);
  for (const [taskId, n] of [
    ["A1", 100],
    ["A2", 80],
    ["A3", 20],
  ]) {
    const t = d.tasks.find((t) => t.task_id === taskId);
    // This function only constructs a fresh demonstration. Its device-level facts
    // are recorded below; converting a real completed action remains prohibited.
    if (t.status === "已完成") Object.assign(t, {status:"未开始", actual_start:null, actual_finish:null});
    configureDeployment(d, {
      ...t,
      scope_id: "SC1",
      mode: "devices",
      device_ids: ids,
      unit: "台",
    });
    const items = deploymentItems(d, taskId).filter(
      (c) => taskId === "A1" || c.device_id !== "D7",
    );
    const date = taskId === "A1" ? "2026-09-23" : day;
    recordDeployment(
      d,
      taskId,
      {
        date,
        performer: "U2",
        item_ids: items.slice(0, n).map((c) => c.record_id),
      },
      day,
    );
    if (n === 100) finishDeployment(d, taskId, date, day);
  }
  // Fixed racks are counted by area, not fabricated as individually numbered robots.
  d.scopes.push(
    {
      scope_id: "RACK-A",
      name: "A区货架",
      kind: "设备范围",
      device_kind: "货架",
      device_model: "项目定制",
      planned_quantity: 60,
      unit: "套",
      work_area: "A区",
    },
    {
      scope_id: "RACK-B",
      name: "B区货架",
      kind: "设备范围",
      device_kind: "货架",
      device_model: "项目定制",
      planned_quantity: 40,
      unit: "套",
      work_area: "B区",
    },
  );
  const p = d.tasks.find((t) => t.wbs === "7.2");
  p.planned_finish = "2026-10-02";
  // This initializer only builds a fresh synthetic fixture, never loads saved user records.
  p.status = "未开始";
  p.actual_start = null;
  p.actual_finish = null;
  for (const [s, n] of [
    ["RACK-A", 42],
    ["RACK-B", 10],
  ]) {
    const t = configureDeployment(d, {
      name: "货架搭建",
      parent_id: p.task_id,
      scope_id: s,
      mode: "quantity",
      target: s === "RACK-A" ? 60 : 40,
      unit: "套",
      owner_id: "U3",
      planned_start: "2026-09-21",
      planned_finish: "2026-10-02",
    });
    recordDeployment(
      d,
      t.task_id,
      { date: day, performer: "U3", quantity: n },
      day,
    );
  }
  for (const m of d.materials.filter((m) => m.record_id === "MAT1")) {
    m.contract_quantity = 100;
    m.ordered_quantity = 100;
  }
  return d;
}
