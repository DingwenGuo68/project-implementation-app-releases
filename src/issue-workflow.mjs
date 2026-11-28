import { projectBusinessDay } from "./project-time.mjs";
import { uid } from './data.mjs';
import { metrics, blocks } from './domain.mjs';
import { PROGRESS_HOLD, currentTaskStatus, progressHolds, restoreProgress } from './progress-impact.mjs';
import { validDate } from '../data-model/engineering/rules.mjs';

export const CORRECTION = '误关联更正';
export function canStartIssueOnFirstUpdate(d, issue) {
  return issue?.status === '待处理' && !(d.issue_updates || []).some(update => update.issue_id === issue.issue_id);
}
export function appendIssueUpdate(d, issueId, input) {
  const issue = d.issues.find(row => row.issue_id === issueId);
  if (!issue) throw Error('问题已不存在');
  const note = input.note?.trim();
  if (!note) throw Error('请填写本次进展');
  if (!validDate(input.date) || input.date > projectBusinessDay(d)) throw Error('请填写有效的处理日期，且不能在未来');
  const member = d.members.find(row => row.member_id === input.memberId && row.active !== '否');
  if (!member) throw Error('请选择在用项目成员作为记录人');
  if (input.followUp && !validDate(input.followUp)) throw Error('请填写有效的预计跟进日期');
  const owner = d.members.find(row => row.member_id === input.ownerId && row.active !== '否');
  if (input.ownerId && !owner) throw Error('下一步负责人已不可用，请重新选择');
  const evidence = input.evidence?.trim();
  if (evidence && !/^https?:\/\/[^\s]+$/i.test(evidence)) throw Error('证据请填写 http 或 https 链接');
  const startProcessing = input.startProcessing === true;
  if (startProcessing && !canStartIssueOnFirstUpdate(d, issue))
    throw Error('仅待处理问题的首次进展可以转为处理中，请重新核对问题状态');
  const row = {
    id: uid('ISSUE-UPDATE'), issue_id: issueId, date: input.date,
    member_id: member.member_id, author: member.name, note,
    next_action: input.nextAction?.trim() || '', owner_id: owner?.member_id || '',
    owner: owner?.name || '', follow_up: input.followUp || '', evidence: evidence || '',
  };
  if (startProcessing) {
    issue.status = '处理中';
    row.status_after = issue.status;
  }
  (d.issue_updates ??= []).push(row);
  return row;
}
export function issueTaskLinks(d, issueId) {
  return d.links.filter(l => l.source_type === 'issues' && l.source_id === issueId &&
    l.target_type === 'tasks' && l.status === '有效' && ['关联', '影响', '阻隔', PROGRESS_HOLD].includes(l.relation));
}
export function issueTaskIds(d, draft) {
  return [...new Set([...(draft._taskIds || []), ...issueTaskLinks(d, draft.issue_id).map(l => l.target_id)])];
}
export function issueImpactPreview(d, draft) {
  const links = issueTaskLinks(d, draft.issue_id), taskIds = issueTaskIds(d, draft);
  const blocking = new Set([...links.filter(l => l.relation === '阻隔').map(l => l.target_id), ...(draft._blockingTaskIds || [])]);
  const held = new Set([...links.filter(l => l.relation === PROGRESS_HOLD).map(l => l.target_id), ...(draft._progressHoldTaskIds || [])]);
  const preview = { ...d, links: [...d.links, ...[...held].filter(id => taskIds.includes(id)).map(id => ({
    relation: PROGRESS_HOLD, source_type: 'issues', source_id: draft.issue_id || 'draft',
    target_type: 'tasks', target_id: id, status: '有效', effective_date: projectBusinessDay(d),
  }))] };
  return { tasks: taskIds.length, blocked: blocking.size, held: held.size,
    completedBefore: metrics(d).completed, completedAfter: metrics(preview).completed };
}

// A correction ends a mistaken link, retaining its recorded interval and audit trail.
// It is not a new execution or a verification of the task's completion conditions.
export function correctIssueLink(d, linkId, basis, performer) {
  const link = d.links.find(l => l.link_id === linkId);
  if (!link || link.status !== '有效' || link.source_type !== 'issues' ||
      !['tasks', 'devices', 'scopes', 'milestones'].includes(link.target_type) ||
      !['关联', '影响', '阻隔', PROGRESS_HOLD].includes(link.relation)) throw Error('请选择有效的问题关联');
  if (!basis?.trim()) throw Error('请填写误关联更正原因');
  if (link.effective_date && link.effective_date > projectBusinessDay(d)) throw Error('关联生效日期晚于当前业务日，请先核对');
  if (!d.members.some(m => m.name === performer && ['项目经理', '技术实施'].includes(m.role) && m.active !== '否'))
    throw Error('请选择项目中的实施人员或项目经理');
  if (link.target_type === 'tasks' && ['关联', '影响'].includes(link.relation) &&
      issueTaskLinks(d, link.source_id).some(l => l.target_id === link.target_id && ['阻隔', PROGRESS_HOLD].includes(l.relation)))
    throw Error('请先逐条更正该任务的阻隔和进度影响，再移除普通关联');
  const before = { ...link };
  Object.assign(link, { status: '已解除', released_date: projectBusinessDay(d), release_basis: basis.trim(), release_method: CORRECTION });
  d.journal.push({ id: uid('LOG'), time: projectBusinessDay(d), text: `${performer}更正误关联：${basis.trim()}`,
    issue_id: link.source_id, task_id: link.target_type === 'tasks' ? link.target_id : undefined,
    link_id: linkId, performer_name: performer, before, after: { ...link } });
  return link;
}

export function reviewOutcome(d, taskId, selectedLinkIds = []) {
  const remaining = progressHolds(d, taskId).filter(l => !selectedLinkIds.includes(l.link_id));
  const task = d.tasks.find(t => t.task_id === taskId);
  return { remaining, blockers: blocks(d).filter(l => l.target_type === 'tasks' && l.target_id === taskId),
    status: remaining.length ? '待复核' : task?.status };
}
export function reviewIssueProgress(d, linkIds, date, basis, performer) {
  if (!linkIds.length) throw Error('请逐项勾选已复核通过的任务');
  const selected = [...new Set(linkIds)];
  // Validate every selection before mutating: even direct callers cannot partially apply a batch.
  const probe = structuredClone(d);
  for (const id of selected) restoreProgress(probe, id, date, basis, performer);
  for (const id of selected) restoreProgress(d, id, date, basis, performer);
  return selected.map(id => {
    const link = d.links.find(l => l.link_id === id);
    return { taskId: link.target_id, status: currentTaskStatus(d.tasks.find(t => t.task_id === link.target_id), d) };
  });
}
