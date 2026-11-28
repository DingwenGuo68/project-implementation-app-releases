import { taskBlockers } from './domain.mjs';
import { deploymentProgress, isDeployment } from './deployment.mjs';
import { related } from './linked-work.mjs';
import { currentTaskStatus, progressHolds } from './progress-impact.mjs';
import { devicesMissingRequiredIp } from './network-confirmation.mjs';

const closed = issue => ['已关闭', '已作废'].includes(issue?.status);

// A view of shared facts: never rewrites completion events, tasks, or issue links.
export function deploymentWorkflow(d, task) {
  const progress = isDeployment(task) ? deploymentProgress(d, task) : null;
  const holds = progressHolds(d, task.task_id);
  const blockers = taskBlockers(d, task.task_id);
  const issueById = new Map(d.issues.map(issue => [issue.issue_id, issue]));
  const issueIds = new Set([
    ...related(d, 'tasks', task.task_id, 'issues').map(issue => issue.issue_id),
    ...holds.map(l => l.source_id),
    ...blockers.filter(l => l.source_type === 'issues').map(l => l.source_id),
  ]);
  const issues = d.issues.filter(issue => issueIds.has(issue.issue_id));
  const readyHolds = holds.filter(l => closed(issueById.get(l.source_id)));
  const pendingImpact = [...holds, ...blockers].some(l =>
    l.source_type !== 'issues' || !closed(issueById.get(l.source_id)));
  const active = task.applicability === '适用' && task.status !== '已取消' &&
    !d.tasks.some(t => t.parent_id === task.task_id);
  const missingIps = active && task.status !== '已完成' ? devicesMissingRequiredIp(d, task) : [];
  const canFinish = !!progress && active && progress.completed === progress.planned &&
    task.status !== '已完成' && !holds.length && !blockers.length && !missingIps.length;

  let finishHint;
  if (!active) finishHint = '仅有效的具体实施任务可以确认完成；汇总节点由下级任务计算。';
  else if (holds.length) finishHint = `仍有 ${holds.length} 项完成条件待复核，原执行数量保留；相关问题关闭后由实施人员复核。${blockers.length ? `另有 ${blockers.length} 项阻隔需单独解除。` : ''}`;
  else if (blockers.length) finishHint = `有 ${blockers.length} 项阻隔，整项暂不能确认完成。现场可继续登记实际完成量，已登记的执行数量保留。`;
  else if (task.status === '已完成') finishHint = '任务已确认完成，原执行记录保留，无需重复登记。';
  else if (!progress) finishHint = '此任务按整体完成条件确认，请在任务详情中维护进度。';
  else if (missingIps.length) finishHint = `还有 ${missingIps.length} 台需由我方登记 IP。请先补录 IP，再确认入网。`;
  else if (!canFinish) finishHint = `已登记 ${progress.completed} / ${progress.planned} ${task.unit || ''}，请先登记剩余完成量。`;
  else finishHint = '执行数量已达到目标，仍需确认任务完成；确认后同一任务汇总到项目计划。';

  let nextStep;
  if (pendingImpact) {
    nextStep = {
      kind: 'issues', label: '处理关联问题',
      text: `先查看造成阻隔或待复核的问题。${readyHolds.length ? `另有 ${readyHolds.length} 项关联已具备复核前提，可逐项检查。` : ''}${blockers.length ? '问题状态与阻隔解除分别维护。' : ''}`,
    };
  } else if (readyHolds.length) {
    nextStep = {
      kind: 'review', label: '复核工作条件',
      text: `相关问题已关闭或作废，由实施人员逐项复核；原完成记录保留。${blockers.length ? `另有 ${blockers.length} 项阻隔需单独记录解除依据，复核不会自动解除。` : ''}`,
    };
  } else if (blockers.length) {
    nextStep = { kind: 'issues', label: '核对并解除阻隔', text: '相关问题已关闭或作废，但阻隔仍有效；请核对实际条件并单独记录解除依据。' };
  } else if (canFinish) {
    nextStep = { kind: 'confirm', label: '确认任务完成', text: finishHint };
  } else {
    nextStep = { kind: 'progress', label: task.status === '已完成' ? '查看执行记录' : '登记与查看进度', text: finishHint };
  }
  return { progress, holds, blockers, issues, readyHolds, status: currentTaskStatus(task, d), canFinish, finishHint, nextStep, missingIps };
}
