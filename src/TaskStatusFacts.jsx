import React from "react";
import { useApp } from "./store.jsx";
import { Tag } from "./ui.jsx";
import { taskBlockers, taskState } from "./domain.mjs";
import { isDeployment, deploymentProgress } from "./deployment.mjs";
import { activeModules } from "./project-config.mjs";

export function ExecutionCount({ task, onOpen, interactive = true }) {
  const { data, navigate } = useApp();
  const progress = deploymentProgress(data, task);
  const text = `已确认 ${progress.completed} / ${progress.planned} ${task.unit || ""}`;
  const route = activeModules(data).find(module => module.capability === "devices");
  if (!interactive || (!onOpen && !route)) return <span>{text}</span>;
  const byDevice = task.quantity_source === "逐项用例";
  return <span className="execution-count">{byDevice && <span>{text}</span>}
    <button type="button" className="link-btn" onClick={event => {
    event.stopPropagation();
    if (onOpen) onOpen();
    else navigate(route.module_id, { tab: "deployment", taskId: task.task_id, rosterFilter: "all" });
  }}>{byDevice ? "查看全部设备" : text}</button></span>;
}

export function TaskStatusFacts({ task, quantity = false, interactive = true }) {
  const { data, navigate } = useApp();
  const blockers = taskBlockers(data, task.task_id);
  const modules = activeModules(data);
  const issues = modules.find(module => module.capability === "issues");
  const singleIssue = blockers.length === 1 && blockers[0].source_type === "issues";
  const text = `有 ${blockers.length} 项阻隔`;
  return <span className="task-status-facts">
    <Tag>{taskState(task, data).status}</Tag>
    {quantity && isDeployment(task) && <ExecutionCount task={task} interactive={interactive}/>}
    {blockers.length > 0 && (interactive && issues
      ? <button type="button" className="tag red task-blocker-link" onClick={event => {
        event.stopPropagation();
        navigate(issues.module_id, singleIssue
          ? { issueId: blockers[0].source_id }
          : { blockerTaskId: task.task_id });
      }}>{text}</button> : <Tag tone="red">{text}</Tag>)}
  </span>;
}
