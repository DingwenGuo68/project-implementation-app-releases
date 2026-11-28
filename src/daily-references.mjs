import { localBusinessDate, validDate, isDirectRoot } from "../data-model/engineering/rules.mjs";
import { projectTimezone } from "./project-time.mjs";
import { describePercentProgress } from "./percent-progress.mjs";
import { workEnvironment } from "./work-environment.mjs";
import { taskAreaLabel } from "./hardware.mjs";
import { isDeployment } from "./deployment.mjs";

export function groupDailyImplementation(data, records, day) {
  const tasks = new Map(data.tasks.map(task => [task.task_id, task]));
  const groups = new Map();
  for (const row of records) {
    const taskId = row.selection?.taskId;
    const task = tasks.get(taskId);
    const key = taskId || row.id;
    if (!groups.has(key)) {
      const area = task ? taskAreaLabel(data, task) : "";
      groups.set(key, { ...row, id: key,
        title: [task?.wbs && task.wbs + " " + row.title || row.title, area].filter(Boolean).join(" · "),
        ...(isDeployment(task) && { route: "devices", selection: {
          tab: "deployment", taskId, detailView: "执行记录", executionDay: day,
        }}),
        details: [],
      });
    }
    groups.get(key).details.push(row.detail);
  }
  return [...groups.values()];
}

export function dailyReferences(data, day) {
  const implementation = [], issues = [], verification = [];
  if (!validDate(day)) return { implementation, issues, verification };
  const tasks = new Map(data.tasks.map(row => [row.task_id, row]));
  const cases = new Map(data.tests.map(row => [row.record_id, row]));
  const releases = new Map((data.releases || []).map(row => [row.id, row]));
  const upgrades = new Map(data.upgrades.map(row => [row.record_id, row]));
  const parentIds = new Set(data.tasks.map(row => row.parent_id).filter(Boolean));
  const timezone = projectTimezone(data);
  const matches = value => validDate(value) ? value === day
    : typeof value === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
      Number.isFinite(Date.parse(value)) && localBusinessDate(value, timezone) === day;

  const progressByTask = new Map();
  for (const event of data.quantities) {
    if (event.execution_kind === '百分比进度' && event.business_date === day)
      progressByTask.set(event.task_id, event);
  }
  for (const task of data.tasks) {
    if (parentIds.has(task.task_id) || (task.node_type === "大节点" && !isDirectRoot(task))) continue;
    const progress = progressByTask.get(task.task_id);
    const actions = [
      progress && '登记进度 ' + describePercentProgress(progress).label,
      matches(task.actual_start) && "实际开始",
      matches(task.actual_finish) && "实际完成",
    ].filter(Boolean);
    if (actions.length) implementation.push({
      id: `task:${task.task_id}`, title: task.name, detail: actions.join("、"),
      route: "plan", selection: { taskId: task.task_id },
    });
  }

  const executionGroups = new Map();
  for (const event of data.quantities) {
    if (event.record_kind !== "实际执行" || event.business_date !== day || event.execution_kind === "百分比进度") continue;
    const task = tasks.get(event.task_id);
    const testCase = cases.get(event.test_case_id);
    const caseConfirmation = event.execution_kind === "完成确认" && testCase && !testCase.device_id;
    if (["用例执行", "发布验证", "动作验证"].includes(event.execution_kind) || caseConfirmation) {
      const release = releases.get(event.release_id);
      const upgrade = upgrades.get(event.upgrade_id);
      const detail = [
        event.execution_kind,
        workEnvironment(event.environment) || "环境未标注",
        release?.name,
        upgrade?.device_name,
        event.actual_version && `版本 ${event.actual_version}`,
        event.test_result,
        event.execution_kind === "发布验证" && (event.work_confirmed ? "已确认执行" : "待确认"),
        event.performer_name,
      ].filter(Boolean).join(" · ");
      verification.push({
        id: event.record_id,
        title: testCase?.content || task?.name || event.verification_id || event.task_id,
        detail,
        route: release || testCase ? "tests" : "plan",
        selection: release ? { tab: "发布与验证", releaseId: release.id }
          : testCase ? { tab: "执行记录", taskId: event.task_id, executionId: event.record_id }
            : { taskId: event.task_id },
      });
      continue;
    }
    const key = JSON.stringify([event.task_id, event.execution_kind, event.unit || ""]);
    const group = executionGroups.get(key) || { event, count: 0, quantity: 0 };
    group.count += 1;
    if (Number.isFinite(event.quantity)) group.quantity += event.quantity;
    executionGroups.set(key, group);
  }
  for (const [key, { event, count, quantity }] of executionGroups) {
    const amount = event.unit ? ` · ${Number(quantity.toFixed(8))} ${event.unit}` : "";
    implementation.push({
      id: key, title: tasks.get(event.task_id)?.name || event.task_id,
      detail: `${event.execution_kind} · ${count} 条执行记录${amount}`,
      route: "plan", selection: { taskId: event.task_id },
    });
  }

  for (const row of data.custom_fields || []) {
    if (!row.work_kind || row.entity_type !== "tasks" || !matches(row.updated_at)) continue;
    const task = tasks.get(row.entity_id);
    implementation.push({
      id: row.custom_value_id, title: task?.name || row.entity_id,
      detail: `${row.work_kind} · ${row.label} · 工作记录更新`,
      route: "plan", selection: { taskId: row.entity_id },
    });
  }

  const updates = new Map();
  for (const row of data.issue_updates || []) {
    if (row.date !== day) continue;
    const list = updates.get(row.issue_id) || [];
    list.push(row);
    updates.set(row.issue_id, list);
  }
  for (const issue of data.issues) {
    const progress = updates.get(issue.issue_id);
    const actions = [
      matches(issue.occurred_at) && "发生",
      matches(issue.registered_at) && "登记",
      progress?.length && `${progress.length} 条处理进展`,
      matches(issue.resolved_at) && "解决",
      matches(issue.closed_at) && "关闭",
    ].filter(Boolean);
    if (!actions.length) continue;
    issues.push({
      id: issue.issue_id, title: issue.title || issue.description,
      detail: [workEnvironment(issue.environment) || "环境未标注", issue.issue_type, actions.join("、")].filter(Boolean).join(" · "),
      note: progress?.at(-1)?.note,
      route: "issues", selection: { issueId: issue.issue_id },
    });
  }
  return { implementation, issues, verification };
}

export const dailyReferenceCounts = references => Object.fromEntries(
  Object.entries(references).map(([key, rows]) => [key, rows.length]),
);
