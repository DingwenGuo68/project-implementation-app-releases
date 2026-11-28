import { projectBusinessDay, projectTimezone } from "./project-time.mjs";
import { uid } from './data.mjs';
import { percentProgress } from './percent-progress.mjs';
import { requireDeviceIps } from './network-confirmation.mjs';
import { activeTask, validDate, localBusinessDate, isExecutablePlanTask } from '../data-model/engineering/rules.mjs';

export const PROGRESS_HOLD = '进度待复核';
// This relation changes current readiness, never the stored execution facts.
export function progressHolds(d, taskId, day = projectBusinessDay(d)) {
  return d.links.filter(l => l.relation === PROGRESS_HOLD && l.source_type === 'issues' && l.target_type === 'tasks' &&
    (!taskId || l.target_id === taskId) && (!l.effective_date || l.effective_date <= day) &&
    (l.status === '有效' || l.status === '已解除' && l.released_date > day));
}
export function currentTaskStatus(t, d, day = projectBusinessDay(d)) {
  return progressHolds(d, t.task_id, day).length ? '待复核' : t.status;
}
export function currentTaskFinish(t, d, day = projectBusinessDay(d)) {
  if (currentTaskStatus(t, d, day) !== '已完成' || !t.actual_finish || t.actual_finish > day) return null;
  const restored = d.links.filter(l => l.relation === PROGRESS_HOLD && l.target_type === 'tasks' &&
    l.target_id === t.task_id && l.status === '已解除' && l.release_method !== '误关联更正' && l.released_date <= day).map(l => l.released_date);
  return [t.actual_finish, ...restored].sort().at(-1);
}
export function assertCompletionReady(d, taskId) {
  const task = d.tasks.find(t => t.task_id === taskId);
  if (task && !activeTask(task)) throw Error('任务已移除或取消，仅可查看历史');
  const percent = percentProgress(d, task);
  if (percent && !percent.ready) throw Error('请先保存整体 100% 或确认每个已登记区域都达到 100%');
  if (progressHolds(d, taskId).length) throw Error('此动作待复核：请先关闭相关问题，再确认恢复进度');
  if (['设备部署', '硬件实施'].includes(task?.category) && d.links.some(l =>
    l.relation === '阻隔' && l.status === '有效' && l.source_type === 'issues' &&
    l.target_type === 'tasks' && l.target_id === taskId &&
    !d.issues.some(issue => issue.issue_id === l.source_id && issue.status === '已作废')))
    throw Error('此硬件任务仍有有效阻隔：请核对实际条件并记录解除依据，解除阻隔后再确认完成');
  if (task?.status !== '已完成') requireDeviceIps(d, task);
}
export function holdProgress(d, issueId, taskId, description = '') {
  const issue = d.issues.find(i => i.issue_id === issueId), task = d.tasks.find(t => t.task_id === taskId);
  if (!issue || ['已关闭','已作废'].includes(issue.status)) throw Error('请选择尚未关闭的问题建立进度影响');
  if (!isExecutablePlanTask(task, d.tasks))
    throw Error('进度影响请选择有效的具体任务，父节点由下级汇总');
  const old = progressHolds(d, taskId).find(l => l.source_id === issueId);
  if (old) return old;
  const row = {link_id:uid('LINK'),relation:PROGRESS_HOLD,source_type:'issues',source_id:issueId,target_type:'tasks',target_id:taskId,
    status:'有效',description,effective_date:projectBusinessDay(d)};
  d.links.push(row);
  return row;
}
export function restoreProgress(d, linkId, date, basis, performer) {
  const link = d.links.find(l => l.link_id === linkId);
  if (!link || link.relation !== PROGRESS_HOLD || link.status !== '有效') throw Error('该进度影响已恢复或不存在');
  const issue = d.issues.find(i => i.issue_id === link.source_id);
  if (!['已关闭','已作废'].includes(issue?.status)) throw Error('请先关闭相关问题，再由实施人员确认恢复');
  const closedDate = issue.closed_at ? localBusinessDate(issue.closed_at,projectTimezone(d)) : link.effective_date;
  if (!validDate(date) || date > projectBusinessDay(d) || date < link.effective_date || date < closedDate || !basis?.trim())
    throw Error('请填写有效恢复日期和复核依据，不能早于问题关闭日期');
  if (!d.members.some(m => m.name === performer && ['项目经理','技术实施'].includes(m.role) && m.active !== '否'))
    throw Error('请选择项目中的实施人员或项目经理确认恢复');
  Object.assign(link,{status:'已解除',released_date:date,release_basis:basis.trim()});
  d.journal.push({id:uid('LOG'),time:date,text:`${performer}复核恢复：${d.tasks.find(t=>t.task_id===link.target_id)?.name}；${basis.trim()}`,
    issue_id:issue.issue_id,task_id:link.target_id,link_id:linkId,performer_name:performer});
  return link;
}
