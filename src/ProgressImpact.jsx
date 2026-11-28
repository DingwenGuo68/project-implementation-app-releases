import React, { useState } from 'react';
import { useApp } from './store.jsx';
import { blocks } from './domain.mjs';
import { PROGRESS_HOLD, progressHolds } from './progress-impact.mjs';
import { CORRECTION, correctIssueLink, reviewIssueProgress, reviewOutcome } from './issue-workflow.mjs';
import { Modal, Field, Btn, Notice, Tag } from './ui.jsx';
import { entityName } from './linked-work.mjs';

export function RestoreProgressForm({ link, links = [], onClose }) {
  const { today, data, commit } = useApp();
  const options = link ? [link] : links;
  const [selected, setSelected] = useState(link ? [link.link_id] : []);
  const [date, setDate] = useState(today), [basis, setBasis] = useState(''),
    [performer, setPerformer] = useState(''), [error, setError] = useState('');
  return <Modal title="复核任务完成条件" subtitle="逐项勾选已检查通过的任务" onClose={onClose}>
    <form onSubmit={e => {
      e.preventDefault();
      try {
        commit(d => reviewIssueProgress(d, selected, date, basis, performer), `完成 ${selected.length} 项任务复核`);
        onClose();
      } catch (e) { setError(e.message); }
    }}>
      <div className="form-body">
        <p className="muted">可共用复核人员、日期和依据。原执行记录保留；独立阻隔仍需另行解除。</p>
        {options.map(l => {
          const task = data.tasks.find(t => t.task_id === l.target_id), issue = data.issues.find(i => i.issue_id === l.source_id);
          const outcome = reviewOutcome(data, l.target_id, selected);
          return <div className="review-task" key={l.link_id}>
            <label><input type="checkbox" checked={selected.includes(l.link_id)} onChange={e => setSelected(s => e.target.checked ? [...s, l.link_id] : s.filter(id => id !== l.link_id))}/>
              <span><b>{task?.wbs} {task?.name}</b><small>问题：{issue?.title} · {issue?.status}</small></span>
            </label>
            <small>本次提交后：{outcome.status}{outcome.remaining.length ? `（仍有 ${outcome.remaining.length} 项进度影响）` : ''}{outcome.blockers.length ? `；另有 ${outcome.blockers.length} 项阻隔未解除` : ''}。</small>
            {outcome.remaining.filter(other => other.link_id !== l.link_id).map(other => <small key={other.link_id}>其他待处理问题：{data.issues.find(i => i.issue_id === other.source_id)?.title || other.source_id}</small>)}
          </div>;
        })}
        <div className="form-grid">
          <Field label="复核人员" required><select value={performer} onChange={e => { setPerformer(e.target.value); setError(''); }}><option value="">请选择实施人员或项目经理</option>{data.members.filter(m => ['技术实施', '项目经理'].includes(m.role) && m.active !== '否').map(m => <option key={m.member_id}>{m.name}</option>)}</select></Field>
          <Field label="复核日期" required><input type="date" max={today} value={date} onChange={e => { setDate(e.target.value); setError(''); }}/></Field>
          <Field label="复核依据" wide required><textarea rows={3} placeholder="说明检查结果，例如：故障排除，现场复测通过。" value={basis} onChange={e => { setBasis(e.target.value); setError(''); }}/></Field>
        </div>
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer><Btn type="button" onClick={onClose}>稍后复核</Btn><Btn primary type="submit" disabled={!selected.length}>确认所选 {selected.length} 项复核通过</Btn></footer>
    </form>
  </Modal>;
}
export function ProgressImpact({ taskId, issueId, readOnly = false, onReview }) {
  const { data, navigate, role } = useApp();
  const [selected, setSelected] = useState(null);
  const openReview = onReview || setSelected;
  const links = data.links.filter(l => l.relation === PROGRESS_HOLD && l.source_type === 'issues' && l.target_type === 'tasks' && (!taskId || l.target_id === taskId) && (!issueId || l.source_id === issueId));
  const taskBlockers = taskId ? blocks(data).filter(l => l.source_type === 'issues' && l.target_type === 'tasks' && l.target_id === taskId) : [];
  const ready = links.filter(l => l.status === '有效' && ['已关闭', '已作废'].includes(data.issues.find(i => i.issue_id === l.source_id)?.status));
  const active = links.filter(l => l.status === '有效');
  if (!links.length && !taskBlockers.length) return null;
  return <section className="linked-section progress-impact"><h3>{taskId ? '问题与进度影响' : '任务完成条件复核'}</h3>
    {!!taskBlockers.length && <div className="issue-review-next" role="status">
      <strong>仍有 {taskBlockers.length} 项阻隔未解除</strong>
      <p>完成数量已登记也可能受阻。请到对应问题中确认处理结果并解除阻隔；关闭问题或复核通过均不会自动解除。</p>
      {taskBlockers.map(l => {
        const issue = data.issues.find(i => i.issue_id === l.source_id);
        const handled = ['已解决', '已关闭'].includes(issue?.status);
        return <div className="impact-item" key={l.link_id}>
          <div><b>{issue?.title || issue?.description || l.source_id}</b>
            <small>问题状态：{issue?.status || '记录待核对'} · 阻隔状态：未解除</small>
            <small>{handled ? '下一步：确认现场具备继续执行条件，再在问题详情解除此项阻隔。' : '下一步：先处理问题；具备继续执行条件后，在问题详情解除此项阻隔。'}</small>
          </div>
          <Tag>受阻</Tag>
          <Btn small onClick={() => navigate('issues', { issueId: l.source_id })}>{role === '项目总监' ? '查看问题与阻隔' : handled ? '查看并解除阻隔' : '处理问题'}</Btn>
        </div>;
      })}
    </div>}
    {!!ready.length && <div className="issue-review-next" role="status"><strong>问题已关闭或作废，还有 {ready.length} 项任务关联待复核</strong>
      <p>关闭问题后需由实施人员确认工作条件是否恢复；当前仍有 {active.length} 项有效进度影响。{taskBlockers.length ? `另有 ${taskBlockers.length} 项阻隔，复核通过后仍须单独解除。` : ''}</p>
      {!readOnly && <Btn disabled={role === '项目总监'} onClick={() => openReview({ links: ready })}>逐项复核任务</Btn>}</div>}
    {!!links.length && <p className="muted">待复核期间暂不计入当前已完成进度，原完成日期及设备执行量保留。先处理并关闭相关问题，再由实施人员复核恢复；仍有阻隔时继续处理上方阻隔。</p>}
    {links.map(l => {
      const issue = data.issues.find(i => i.issue_id === l.source_id), task = data.tasks.find(t => t.task_id === l.target_id);
      const closed = ['已关闭', '已作废'].includes(issue?.status), corrected = l.release_method === CORRECTION;
      const remaining = progressHolds(data, l.target_id).filter(other => other.link_id !== l.link_id);
      return <div className="impact-item" key={l.link_id}>
        <div><b>{task?.wbs} {task?.name}</b><small>{issue?.title} · {issue?.status} · 原完成：{task?.actual_finish || '未确认'}</small>
          <small>{l.status === '有效' ? (closed ? '下一步：复核工作条件' : '下一步：处理并关闭问题') : `${l.released_date} · ${l.release_basis}`}</small>
          {l.status === '已解除' && !!remaining.length && <small>该任务仍有 {remaining.length} 项进度影响未处理，当前仍待复核。</small>}
        </div>
        <Tag>{l.status === '有效' ? '待复核' : corrected ? '已更正误关联' : '已复核'}</Tag>
        {l.status === '有效' && (closed ? !readOnly && <Btn small disabled={role === '项目总监'} onClick={() => openReview({ link: l })}>复核此项</Btn>
          : <Btn small onClick={() => navigate('issues', { issueId: l.source_id })}>处理问题</Btn>)}
      </div>;
    })}
    {selected && <RestoreProgressForm {...selected} onClose={() => setSelected(null)}/>}
  </section>;
}
export function CorrectIssueLinkForm({ link, onClose }) {
  const { data, commit } = useApp();
  const [basis, setBasis] = useState(''), [performer, setPerformer] = useState(''), [error, setError] = useState('');
  return <Modal title="更正误关联" subtitle={entityName(data, link.target_type, link.target_id)} onClose={onClose}>
    <form onSubmit={e => { e.preventDefault(); try { commit(d => correctIssueLink(d, link.link_id, basis, performer), '已更正误关联并保留历史'); onClose(); } catch (e) { setError(e.message); } }}>
      <div className="form-body"><Notice>仅在对象选错或影响判断有误时使用。实际问题已经处理完成，请使用解除阻隔或任务复核。此操作只更正所选的“{link.relation}”关系，其他关联保持原状。</Notice>
        <Field label="更正人员" required><select value={performer} onChange={e => { setPerformer(e.target.value); setError(''); }}><option value="">请选择</option>{data.members.filter(m => ['项目经理', '技术实施'].includes(m.role) && m.active !== '否').map(m => <option key={m.member_id}>{m.name}</option>)}</select></Field>
        <Field label="更正原因" required><textarea value={basis} onChange={e => { setBasis(e.target.value); setError(''); }} placeholder="说明选错了哪个对象或影响判断为何有误"/></Field>
        <p className="muted">记录更正日期、人员、原因及原关联；不会新增执行或复核完成记录。</p>
        {error && <Notice tone="red">{error}</Notice>}
      </div><footer><Btn type="button" onClick={onClose}>取消</Btn><Btn primary type="submit">确认更正误关联</Btn></footer>
    </form>
  </Modal>;
}

export function TaskReviewLinks({ taskId }) {
  const { data, navigate } = useApp();
  const issueIds = [...new Set(progressHolds(data, taskId).map(link => link.source_id))];
  return <span className="task-issue-status">{issueIds.map(id =>
    <button type="button" className="link-btn" key={id} onClick={e => {
      e.stopPropagation(); navigate('issues', { issueId: id });
    }}>复核来源：{entityName(data, 'issues', id)}</button>
  )}</span>;
}
