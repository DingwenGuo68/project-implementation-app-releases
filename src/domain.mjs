import { projectBusinessDay, projectTimezone, isStoredProjectTime } from "./project-time.mjs";
import { repairDocumentLink } from "./document-link.mjs";
import { productionReview, productionReviewCounts } from "./release-review.mjs";
import { workEnvironment } from "./work-environment.mjs";
import { dailyReferences, groupDailyImplementation } from "./daily-references.mjs";
import { dailyWorkComposition } from "./daily-work-summary.mjs";
import { MAJORS, uid, idKey } from "./data.mjs";
import { isDeployment } from "./deployment.mjs";
import { planRoots, rootOf, descendants } from './project-config.mjs';
import { taskAreaLabel, isHardwareScope, saveHardwareScope, isRobotDevice } from './hardware.mjs';
import { currentTaskStatus, currentTaskFinish, assertCompletionReady, progressHolds } from './progress-impact.mjs';
import { preparePlanSchedule } from './plan-schedule.mjs';
import { assertOverallDeploymentResult } from './work-content.mjs';
import {
  workdays,
  isOverdue,
  quantityState,
  validateIssue,
  validateBusinessRow,
  validateExecutions,
  localBusinessDate,
  validDate,
  isPlanSummary,
  isExecutablePlanTask,
} from "../data-model/engineering/rules.mjs";
export { workdays };
export const businessDate = (value, d) =>
  isStoredProjectTime(value) ? localBusinessDate(value, projectTimezone(d)) : "";
export const issueAge = (issue, d) => {
  const date = businessDate(issue.occurred_at, d);
  return date ? workdays(date, projectBusinessDay(d), exceptions(d)) : null;
};
export const leafTasks = d => d.tasks.filter(t => isExecutablePlanTask(t, d.tasks));
export const exceptions = (d) =>
  Object.fromEntries(d.calendar.map((r) => [r.date, r.is_workday === "是"]));
export const overdue = (i, d, day = projectBusinessDay(d)) =>
  isStoredProjectTime(i.occurred_at) && isOverdue(
    i,
    day,
    Number(d.project[i.severity?.toLowerCase() + "_days"] || 5),
    exceptions(d),
    [1, 2, 3, 4, 5],
    projectTimezone(d),
  );
export function taskState(t, d) {
  const children = d.tasks.filter(
    (c) =>
      c.parent_id === t.task_id &&
      c.applicability === "适用" &&
      c.status !== "已取消",
  );
  if (isPlanSummary(t, d.tasks)) {
    const states = children.map((c) => taskState(c, d));
    return {
      group: true,
      status: states.length && states.every((s) => s.status === "已完成")
        ? "已完成"
        : states.some((s) => s.start)
          ? "进行中"
          : "未开始",
      start: states
        .map((s) => s.start)
        .filter(Boolean)
        .sort()[0],
      recordedFinish: states.length && states.every(s=>s.recordedFinish) ? states.map(s=>s.recordedFinish).sort().at(-1) : null,
      finish: states.length && states.every((s) => s.status === '已完成' && s.finish)
        ? states
            .map((s) => s.finish)
            .sort()
            .at(-1)
        : null,
    };
  }
  return {
    group: false,
    status: currentTaskStatus(t,d),
    start: t.actual_start,
    finish: currentTaskFinish(t,d),
    recordedFinish: t.actual_finish,
  };
}
export const blocks = (d) =>
  d.links.filter(
    (l) =>
      l.relation === "阻隔" &&
      l.status === "有效" &&
      (l.target_type!=='tasks' || d.tasks.some(t=>t.task_id===l.target_id&&t.applicability==='适用'&&t.status!=='已取消')) &&
      !d.issues.some(
        (i) => l.source_type === "issues" && i.issue_id === l.source_id && i.status === "已作废",
      ),
  );
export const taskBlockers = (d, taskId) => blocks(d).filter(link => link.target_type === "tasks" && link.target_id === taskId);
export const blocked = (id, d) => blocks(d).some((l) => l.target_id === id);
export const testProgress = (t, d) => quantityState(t, d.quantities, d.tests);
export function caseState(c, d) {
  const e = d.quantities.filter((e) => e.test_case_id === c.record_id);
  const revoked = new Set(
    e.filter((e) => e.execution_kind === "撤销确认").map((e) => e.reverses_id),
  );
  const last = e
      .filter((e) => e.execution_kind === "用例执行")
      .sort((a, b) => (a.attempt || 0) - (b.attempt || 0))
      .at(-1);
  const strict = d.tasks.find(task => task.task_id === c.task_id)?.test_completion_policy === '通过后完成';
  return {
    last,
    confirmed: e.some(
      (e) => e.execution_kind === "完成确认" && !revoked.has(e.record_id) &&
        (!strict || last?.test_result === '通过' && e.confirms_run_id === last.record_id &&
          (last.case_definition_revision || 0) === (c.definition_revision || 0)),
    ),
  };
}
export const PLAN_METRIC_LABELS = {
  planned: '截至今日计划应完成',
  completed: '实际已完成',
  late: '到期未完成',
};
const planMetricMatches = {
  planned: (t, d, day) => !!t.planned_finish && t.planned_finish <= day,
  completed: (t, d, day) => !!currentTaskFinish(t, d, day),
  late: (t, d, day) => !!t.planned_finish && t.planned_finish < day && !currentTaskFinish(t, d, day),
};
export function planMetricTasks(d, metric, day = projectBusinessDay(d), leaves = leafTasks(d)) {
  return leaves.filter(t => planMetricMatches[metric](t, d, day));
}
export const isOpenIssue = issue => !['已解决', '已关闭', '已作废'].includes(issue.status);
export const confirmedTasksOn = (d, day, leaves = leafTasks(d)) =>
  leaves.filter(task => task.status === "已完成" && task.actual_finish === day);

export function completedTaskList(data, day) {
  return confirmedTasksOn(data, day).map(task => ({ task_id: task.task_id, wbs: task.wbs, name: task.name, area: taskAreaLabel(data, task) }));
}

export function metrics(d, day = projectBusinessDay(d)) {
  const leaves = leafTasks(d);
  const confirmed = confirmedTasksOn(d, day, leaves);
  return {
    planned: planMetricTasks(d, 'planned', day, leaves).length,
    completed: planMetricTasks(d, 'completed', day, leaves).length,
    late: planMetricTasks(d, 'late', day, leaves).length,
    today: confirmed.length,
    early: confirmed.filter(task => task.actual_finish < task.planned_finish).length,
    open: d.issues.filter(isOpenIssue).length,
    overdue: d.issues.filter((i) => overdue(i, d, day)).length,
    new: d.issues.filter((i) => businessDate(i.registered_at, d) === day)
      .length,
    closed: d.issues.filter((i) => businessDate(i.closed_at, d) === day).length,
  };
}
// The records behind each number in metrics(), so every count on the daily report can open its list.
export function metricIds(d, day = projectBusinessDay(d)) {
  const leaves = leafTasks(d);
  const ids = rows => rows.map(row => row.task_id);
  const issueIds = rows => rows.map(row => row.issue_id);
  return {
    planned: ids(planMetricTasks(d, 'planned', day, leaves)),
    completed: ids(planMetricTasks(d, 'completed', day, leaves)),
    late: ids(planMetricTasks(d, 'late', day, leaves)),
    open: issueIds(d.issues.filter(isOpenIssue)),
    overdue: issueIds(d.issues.filter(i => overdue(i, d, day))),
    new: issueIds(d.issues.filter(i => businessDate(i.registered_at, d) === day)),
    closed: issueIds(d.issues.filter(i => businessDate(i.closed_at, d) === day)),
  };
}
export function validateTask(r, d) {
  const old = d.tasks.find((t) => t.task_id === r.task_id);
  if (
    isDeployment(old) &&
    [
      "category",
      "scope_id",
      "planned_quantity",
      "quantity_source",
      "measure",
      "unit",
    ].some((k) => r[k] !== old[k])
  )
    throw Error(
      "硬件任务的工作对象与目标量，请在硬件实施的设置任务中修改",
    );
  if (
    old &&
    d.quantities.some(
      (e) => e.task_id === r.task_id && e.record_kind === "实际执行",
    ) &&
    (old.measure !== r.measure || old.quantity_source !== r.quantity_source)
  )
    throw Error("已有执行记录，不可直接切换计量方式");
  if (!r.name) throw Error("请填写任务名称");
  const parent = d.tasks.find((t) => t.task_id === r.parent_id);
  if (!parent && r.node_type !== "大节点") throw Error("请选择主归属节点");
  r.major_no = parent?.major_no ?? r.major_no;
  if (r.actual_finish > projectBusinessDay(d) || r.actual_start > projectBusinessDay(d))
    throw Error("实际日期不能晚于当前项目业务日");
  if (r.actual_start && r.actual_finish && r.actual_start > r.actual_finish)
    throw Error("实际开始晚于完成日期");
  if (r.status === "已完成" && !r.actual_finish)
    throw Error("完成任务须填写实际完成日期");
  if (r.status === '已完成' && (old?.status !== '已完成' || old?.actual_finish !== r.actual_finish)) {
    if (r.applicability === '不适用') throw Error('任务已移除或取消，仅可查看历史');
    assertCompletionReady(d,r.task_id);
    assertOverallDeploymentResult(d,r.task_id);
  }
  if(old && progressHolds(d,r.task_id).length && (old.status!==r.status || old.actual_finish!==r.actual_finish))throw Error('进度待复核期间保留原完成记录，请从问题详情确认恢复');
  if (r.status !== "已完成") r.actual_finish = null;
  const branch=descendants(d,r.task_id);
  const proposed=d.tasks.some(t=>t.task_id===r.task_id)?d.tasks.map(t=>t.task_id===r.task_id?r:branch.has(t.task_id)?{...t,major_no:r.major_no}:t):[...d.tasks,r];
  const {tasks:scheduled}=preparePlanSchedule(d,proposed);
  if (r.measure === "数量")
    validateExecutions(
      scheduled,
      d.quantities,
      d.tests,
    );
}
export function validateRow(key, r, d) {
  if (key==='devices' && isRobotDevice(r,d) && !r.nameplate?.trim()) throw Error('机器人请填写铭牌型号');
  if (key === "tasks") validateTask(r, d);
  if (key === "issues") {
    if (r.environment && !workEnvironment(r.environment)) throw Error("请选择有效的发生环境");
    validateIssue(r, projectTimezone(d));
    const previous = d.issues.find((issue) => issue.issue_id === r.issue_id);
    for (const [field, label] of [["reported_at", "报障时间"], ["discovered_at", "发现时间"]]) {
      if (r[field] && r[field] !== previous?.[field] && !isStoredProjectTime(r[field])) {
        throw Error(`${label}无效，请选择有效的日期和时间`);
      }
    }
    if (businessDate(r.occurred_at, d) > projectBusinessDay(d))
      throw Error("发生时间不能晚于当前项目业务日");
    for (const [field, label] of [["resolved_at", "解决时间"], ["closed_at", "关闭时间"]])
      if (r[field] && businessDate(r[field], d) > projectBusinessDay(d))
        throw Error(`${label}不能晚于当前项目业务日`);
  }
  if(key==='scopes'&&isHardwareScope(r))saveHardwareScope(structuredClone(d),r);
  else validateBusinessRow(key, r);
  if (key === 'daily_records' && (!validDate(r.date) || r.date > projectBusinessDay(d)))
    throw Error('请填写有效的实施记录日期，且不能晚于当前项目业务日');
  if (key === 'materials') {
    const old = d.materials.find(m => m.record_id === r.record_id);
    if (old && unitText(old.unit) !== unitText(r.unit) && d.deliveries.some(row =>
      row.material_id === r.record_id && hasDeliveryQuantity(row) && deliveryUnit(d, row) !== unitText(r.unit)))
      throw Error('此物料已有到货数量记录，单位须与既有批次一致；请保留原单位或修正为历史一致的单位');
  }
  if (key === 'deliveries') {
    const old = existingDelivery(d, r);
    const material = d.materials.find(m => m.record_id === r.material_id);
    const actualChanged = !old || old.material_id !== r.material_id || old.actual_date !== r.actual_date ||
      ['received_quantity', 'usable_quantity'].some(k => String(old[k] ?? '') !== String(r[k] ?? ''));
    if (r.actual_date && actualChanged && (!validDate(r.actual_date) || r.actual_date > projectBusinessDay(d)))
      throw Error('实际到货日期须有效且不能晚于当前业务日；未来时间填写预计到达。');
    if (old && hasDeliveryQuantity(old) && deliveryUnit(d, old) !== unitText(r.unit ?? material?.unit))
      throw Error('此到货批次已有数量记录，不能直接更换单位或关联不同单位的物料；原数量与单位保留');
  }
  if (
    key === "members" &&
    r.role === "项目经理" &&
    r.active !== "否" &&
    d.members.some(
      (m) =>
        m.role === "项目经理" &&
        m.member_id !== r.member_id &&
        m.active !== "否",
    )
  )
    throw Error("一个项目只能有一位在用项目经理");
  if (key === "milestones") {
    if (!r.name || !r.planned_date) throw Error("请填写里程碑名称和计划日期");
    if (r.status === "已达成" && (!r.actual_date || r.actual_date > projectBusinessDay(d)))
      throw Error("请填写有效的实际达成日期");
  }
  if (key === "documents") {
    if (r.link) r.link = String(r.link).trim();
    repairDocumentLink(r);
    if (!r.name) throw Error("请填写资料名称");
    if (r.link && !/^https?:\/\//i.test(r.link))
      throw Error("资料链接须以 http:// 或 https:// 开头");
    if (["已提交", "已接收"].includes(r.status) && !r.link)
      throw Error("提交资料前请登记共享文件链接");
    if (r.kind === "文件夹" && r.status) r.status = "";
  }
  if (key === "tests") {
    if (!r.content?.trim()) throw Error("请填写测试内容");
    const t = d.tasks.find((t) => t.task_id === r.task_id);
    if (isDeployment(t)) throw Error("逐设备明细请从设备与部署中维护");
    if (!t || t.quantity_source !== "逐项用例")
      throw Error("请选择逐项测试任务");
    if (r.planned_date > t.planned_finish)
      throw Error("用例计划不能晚于所属任务计划完成日期");
  }
  return r;
}
const unitText = value => String(value ?? '').trim();
const hasDeliveryQuantity = row => ['planned_quantity', 'received_quantity', 'usable_quantity']
  .some(key => row[key] !== '' && row[key] != null);
const deliveryUnit = (d, row) => unitText(row.unit ?? d.materials.find(m => m.record_id === row.material_id)?.unit);
const existingDelivery = (d, row) => row[idKey('deliveries')]
  ? d.deliveries.find(old => old[idKey('deliveries')] === row[idKey('deliveries')]) : null;
export function prepareDeliveryRecord(d, input) {
  const material = d.materials.find(m => m.record_id === input.material_id);
  if (!material) throw Error('请选择合同或补充物料');
  const old = existingDelivery(d, input);
  const row = {
    ...input,
    name: material.name,
    unit: old && old.material_id === input.material_id ? old.unit ?? material.unit : material.unit,
  };
  validateRow('deliveries', row, d);
  return row;
}
export const testExecutionTasks = d => leafTasks(d).filter(task => task.measure === '数量' && !isDeployment(task));
export const activeExecutionMembers = d => (d.members || []).filter(member =>
  member.member_id && member.active !== '否' && member.name?.trim());

import { runSnapshot, validateDefinitionSteps, validateRunSteps } from "./uat-evidence.mjs";
export function addExecution(d, e, { planId } = {}) {
  const task = d.tasks.find(t => t.task_id === e.task_id);
  if (!task) throw Error('原任务不存在，请重新选择任务');
  const dayPlan = e.record_kind === '日计划';
  const sameDay = dayPlan && d.quantities.find(row => row.record_kind === '日计划' &&
    row.task_id === e.task_id && row.business_date === e.business_date);
  const original = dayPlan && planId ? d.quantities.find(row => row.record_id === planId &&
    row.record_kind === '日计划' && row.task_id === e.task_id) : sameDay;
  if (dayPlan && planId && !original) throw Error('原日计划不存在，请关闭后重新打开');
  if (planId && sameDay && original?.record_id !== sameDay.record_id)
    throw Error('目标日期已有日计划，请编辑该日计划或改选日期');
  const next = { ...original, ...e, record_id: original?.record_id || uid('EV') };
  if (e.business_date > projectBusinessDay(d) && !dayPlan)
    throw Error("实际执行日期不能在未来");
  if (dayPlan && e.business_date > task.planned_finish)
    throw Error("日计划不能晚于任务截止日期");
  if (!dayPlan) {
    if (e.execution_kind === '数量确认' && task.status === '已完成')
      throw Error('任务已确认完成，请先核对原执行记录');
    const performer = activeExecutionMembers(d).find(member => member.member_id === e.performed_by);
    if (!performer) throw Error('请选择在用项目成员作为执行人');
    next.performed_by = performer.member_id;
    next.performer_name = performer.name;
    if (e.execution_kind === '发布验证' && e.verification_scope === '单次系统升级') {
      const upgrade = (d.upgrades || []).find(row => row.record_id === e.upgrade_id);
      if (!upgrade || upgrade.release_id || e.release_id || !upgrade.system_id || upgrade.device_id ||
        !['测试环境', '生产环境'].includes(upgrade.environment) ||
        !(d.systems || []).some(row => row.record_id === upgrade.system_id && row.record_kind !== '设备网络'))
        throw Error('单次系统验证须选择本项目的真实系统升级对象');
      if (!['成功', '已回退'].includes(upgrade.result) || !upgrade.after_version)
        throw Error('请先登记该环境升级成功或实际回退版本');
      if (e.environment !== upgrade.environment || e.actual_version !== upgrade.after_version)
        throw Error('验证环境或版本与升级记录不一致');
      if (e.business_date < upgrade.date) throw Error('验证日期不能早于关联升级日期');
      if (!(d.links || []).some(link => link.source_type === 'upgrades' && link.source_id === upgrade.record_id &&
        link.target_type === e.verification_type && link.target_id === e.verification_id && link.relation === '验证' && link.status === '有效'))
        throw Error('验证动作或用例未关联该升级对象');
    }
    if (e.execution_kind === '用例执行') {
      const sourceCase = d.tests.find(row => row.record_id === e.test_case_id && row.task_id === task.task_id);
      const steps = sourceCase?.uat_steps?.length ? runSnapshot(sourceCase,
        Object.fromEntries((e.uat_steps || []).map(step => [step.id, step]))) : e.uat_steps;
      if (steps) { validateRunSteps(steps); next.uat_steps = steps; }
    }
    if (e.execution_kind === '用例执行' && !['通过', '失败', '受阻'].includes(e.test_result))
      throw Error('请选择实际测试结果');
    if (e.execution_kind === '用例执行' && e.environment && !workEnvironment(e.environment))
      throw Error('请选择有效的执行环境');
    if (task.test_completion_policy === '通过后完成') {
      const testCase = d.tests.find(row => row.record_id === e.test_case_id && row.task_id === task.task_id);
      if (e.execution_kind === '用例执行') {
        try { validateDefinitionSteps(testCase?.uat_steps); }
        catch (error) { throw Error('请先完善本用例：' + error.message); }
      }
      if (e.execution_kind === '用例执行') {
        if (e.case_definition_revision !== undefined && e.case_definition_revision !== (testCase.definition_revision || 0))
          throw Error('用例定义已更新，请重新打开当前用例再执行');
        next.case_definition_revision = testCase.definition_revision || 0;
      }
      if (e.execution_kind === '完成确认') {
        const last = testCase && caseState(testCase, d).last;
        if (!last || last.test_result !== '通过' || e.confirms_run_id !== last.record_id ||
          (last.case_definition_revision || 0) !== (testCase.definition_revision || 0))
          throw Error('仅可确认本用例最近一轮已通过的测试结果');
      }
    }
  }
  const earlier = original ? d.quantities.filter(row => row.record_id !== original.record_id) : d.quantities;
  const candidate = [...earlier, next];
  validateExecutions(d.tasks, candidate, d.tests, { newRecordIds: [next.record_id] });
  if (!dayPlan && e.execution_kind === '数量确认' && quantityState(task, candidate, d.tests).overTarget) {
    const progress = quantityState(task, earlier, d.tests);
    const scale = 10 ** (task.quantity_precision ?? 0);
    const remaining = Math.max(0, Math.round((progress.planned - progress.completed) * scale)) / scale;
    throw Error(`本次完成量超过剩余目标，最多可登记 ${remaining} ${task.unit}`);
  }
  d.quantities = candidate;
  return next;
}
export const DAILY_SNAPSHOT_LIMIT = 8000;
export function assertDailyArchiveSize(payload) {
  const size = JSON.stringify(payload).length;
  if (size > DAILY_SNAPSHOT_LIMIT)
    throw Error(`归档摘要超过${DAILY_SNAPSHOT_LIMIT}字符，请按分类汇总`);
  return size;
}
// Store display labels beside the bounded numeric payload, as with confirmedTasks.
export function dailyTaskLabels(data, payload, confirmedTasks) {
  const included = new Set([...payload.tests, ...payload.deployments, ...confirmedTasks].map(row => row.task_id));
  const scopes = new Map(data.scopes.map(scope => [scope.scope_id, scope.name]));
  return Object.fromEntries(data.tasks.filter(task => included.has(task.task_id)).map(task => [
    task.task_id,
    { name: task.name, scope: scopes.get(task.scope_id) || task.work_area || "", unit: task.unit || "" },
  ]));
}

export function dailyTaskDisplay(row, labels, confirmedTasks = []) {
  const frozen = labels?.[row.task_id];
  const completed = confirmedTasks.find(task => task.task_id === row.task_id);
  return {
    name: frozen?.name || row.name || completed?.name || row.task_id,
    scope: frozen?.scope ?? row.scope ?? completed?.area ?? "",
    unit: frozen?.unit ?? row.unit ?? "",
  };
}

export function snapshot(d, now = new Date()) {
  const day = projectBusinessDay(d, now);
  const m = metrics(d, day),
    leaves = leafTasks(d),
    activeLeafIds = new Set(leaves.map(t => t.task_id));
  const references = dailyReferences(d, day);
  const workComposition = dailyWorkComposition({
    ...references,
    implementation: groupDailyImplementation(d, references.implementation, day),
  }, (d.daily_records || []).filter(row => row.date === day));
  const payload = {
    version: "demo.metrics.v2",
    date: day,
    timezone: projectTimezone(d),
    planVersion: d.project.current_plan_version,
    calendarVersion: d.project.calendar_version,
    cutoff: d.workspace_kind === "demo" ? day + "T16:30:00+02:00" : now.toISOString(),
    metrics: m,
    productionVerification: productionReviewCounts(productionReview(d)),
    referencedActivity: Object.fromEntries(workComposition.segments.map(segment => [segment.key, segment.count])),
    nodes: planRoots(d).map((root) => {
      const own = leaves.filter((t) => rootOf(d,t)?.task_id === root.task_id);
      return {
        major_no: root.major_no,
        node_id: root.task_id,
        name: root.name,
        planned: own.filter((t) => planMetricMatches.planned(t, d, day)).length,
        completed: own.filter((t) => !!currentTaskFinish(t,d,day)).length,
        blocked: new Set(
          blocks(d)
            .filter((l) => own.some((t) => t.task_id === l.target_id))
            .map((l) => l.target_id),
        ).size,
      };
    }),
    tests: leaves
      .filter((t) => t.measure === "数量" && !isDeployment(t))
      .map((t) => ({
        task_id: t.task_id,
        unit: t.unit,
        target: t.planned_quantity,
        confirmed: testProgress(t, d).completed,
        planned_today: d.quantities
          .filter(
            (e) =>
              e.task_id === t.task_id &&
              e.business_date === day &&
              e.record_kind === "日计划",
          )
          .reduce((a, e) => a + e.quantity, 0),
      })),
    deployments: leaves
      .filter(isDeployment)
      .map((t) => ({
        task_id: t.task_id,
        unit: t.unit,
        target: t.planned_quantity,
        confirmed: testProgress(t, d).completed,
        today: d.quantities
          .filter(
            (e) =>
              e.task_id === t.task_id &&
              e.record_kind === "实际执行" &&
              e.business_date === day,
          )
          .reduce(
            (n, e) =>
              n +
              (e.execution_kind === "完成确认"
                ? 1
                : e.execution_kind === "撤销确认"
                  ? -1
                  : ["数量确认", "数量更正"].includes(e.execution_kind)
                    ? e.quantity
                    : 0),
            0,
          ),
      })),
    failed: d.tests.filter(
      (c) =>
        c.active === "是" &&
        activeLeafIds.has(c.task_id) &&
        !isDeployment(d.tasks.find((t) => t.task_id === c.task_id)) &&
        caseState(c, d).last?.test_result === "失败",
    ).length,
  };
  return payload;
}
export function parseCSV(text) {
  const rows = [];
  let row = [],
    cell = "",
    quote = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quote && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quote = !quote;
    } else if (!quote && (ch === "," || ch === "\n")) {
      row.push(cell.replace(/\r$/, ""));
      cell = "";
      if (ch === "\n") {
        rows.push(row);
        row = [];
      }
    } else cell += ch;
  }
  if (quote) throw Error("CSV引号不闭合");
  row.push(cell.replace(/\r$/, ""));
  if (row.some(Boolean)) rows.push(row);
  if (rows[0]) rows[0][0] = rows[0][0].replace(/^\uFEFF/, "");
  return rows;
}
