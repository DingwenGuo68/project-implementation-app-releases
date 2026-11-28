import React, { useState } from "react";
import { IssueDateTimeField } from "./IssueDateTimeField.jsx";
import { projectDateTimeNow, projectDateTimeValue } from "./project-time.mjs";
import { activeExecutionMembers } from "./domain.mjs";
import { appendIssueUpdate, canStartIssueOnFirstUpdate } from "./issue-workflow.mjs";
import { related, saveIssue } from "./linked-work.mjs";
import { productionReview } from "./release-review.mjs";
import { useApp } from "./store.jsx";
import { Btn, Field, Modal, Notice } from "./ui.jsx";

export function IssueStatusForm({ issue, action, onClose }) {
  const { data, today, commit, navigate } = useApp();
  const closing = action === "close";
  const [date, setDate] = useState(() => projectDateTimeNow(data));
  const [resolutionFields, setResolutionFields] = useState(() => ({
    root_cause: issue.root_cause || '',
    temporary_solution: issue.temporary_solution || '',
    permanent_solution: issue.permanent_solution || '',
  }));
  const [error, setError] = useState("");
  const label = closing ? "确认关闭问题" : "确认问题已解决";
  const pending = closing ? productionReview(data, related(data, "issues", issue.issue_id, "releases", "发布")) : [];
  return <Modal title={label} subtitle={issue.title} onClose={onClose}>
    <form onSubmit={event => {
      event.preventDefault();
      try {
        commit(d => {
          const latest = d.issues.find(row => row.issue_id === issue.issue_id);
          if (!latest || latest.status !== issue.status) throw Error("问题状态已更新，请重新核对");
          const timestamp = projectDateTimeValue(date, d);
          const changes = {};
          if (!closing) for (const [key, value] of Object.entries(resolutionFields)) {
            if (value === (issue[key] || '')) continue;
            if ((latest[key] || '') !== (issue[key] || '')) throw Error('问题处理内容已更新，请重新核对');
            changes[key] = value.trim();
          }
          saveIssue(d, closing ? { ...latest, status: "已关闭", closed_at: timestamp }
            : { ...latest, ...changes, status: "已解决", resolved_at: timestamp });
        }, closing ? "已关闭问题" : "已记录问题解决");
        onClose();
      } catch (failure) { setError(failure.message); }
    }}>
      <div className="form-body">
        <IssueDateTimeField label={closing ? "关闭时间" : "实际解决时间"} required data={data}
          value={date} max={today + 'T23:59'} onChange={setDate} />
        {!closing && [['root_cause', '根因分析'], ['temporary_solution', '临时解决措施'], ['permanent_solution', '永久解决方案']]
          .map(([key, fieldLabel]) => <Field key={key} label={fieldLabel + '（选填）'}>
            <textarea rows={3} value={resolutionFields[key]}
              onChange={event => setResolutionFields(current => ({ ...current, [key]: event.target.value }))} />
          </Field>)}
        {issue.resolution && <details className="issue-link-history">
          <summary>历史处理记录</summary><p className="issue-long-text">{issue.resolution}</p>
        </details>}
        {pending.length > 0 && <Notice tone="amber">
          <strong>关联发布有生产验证需核对</strong>
          <ul>{pending.map(item => <li key={item.release.id + ":" + item.key}>
            <button type="button" className="trace-link"
              onClick={() => navigate("tests", { tab: "发布与验证", releaseId: item.release.id })}>{item.release.name}</button>
            {" · "}{item.target?.name || item.upgrade?.device_name || "生产环境"}{" · "}{item.status}
          </li>)}</ul>
        </Notice>}
        <p className="muted">关联阻隔或待复核任务需分别确认。</p>
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer><Btn type="button" onClick={onClose}>取消</Btn><Btn primary type="submit">{label}</Btn></footer>
    </form>
  </Modal>;
}

export function IssueProgress({ issue }) {
  const { data } = useApp();
  const entries = (data.issue_updates || []).filter(row => row.issue_id === issue.issue_id).reverse();
  return (
    <section className="inspector-section">
      <div className="section-heading">
        <h3>处理进展</h3>
      </div>
      {!entries.length && <p className="muted">暂无处理进展</p>}
      {entries.length > 0 && <ol className="issue-timeline">
        {entries.map(row => <li key={row.id}>
          <small className="muted"><time dateTime={row.date}>{row.date}</time> · {row.author}{row.status_after && ` · 转为${row.status_after}`}</small>
          <p>{row.note}</p>
          {(row.next_action || row.owner || row.follow_up) && <p>下一步 {[row.next_action, row.owner, row.follow_up].filter(Boolean).join(" · ")}</p>}
          {row.evidence && <a href={row.evidence} target="_blank" rel="noreferrer">查看证据</a>}
        </li>)}
      </ol>}
    </section>
  );
}

export function IssueProgressForm({ issue, onClose }) {
  const { today, data, commit, notify, storageKey } = useApp();
  const members = activeExecutionMembers(data);
  const draftKey = 'hik-issue-update-draft:' + JSON.stringify([storageKey, issue.issue_id]);
  const empty = { note: "", date: today, memberId: "", nextAction: "", ownerId: "", followUp: "", evidence: "" };
  const [restored] = useState(() => {
    try { return JSON.parse(localStorage.getItem(draftKey)); }
    catch { return null; }
  });
  const [draft, setDraft] = useState(() => Object.fromEntries(Object.entries(empty).map(([field, fallback]) =>
    [field, typeof restored?.[field] === "string" ? restored[field] : fallback])));
  const canStart = canStartIssueOnFirstUpdate(data, data.issues.find(row => row.issue_id === issue.issue_id));
  const [startProcessing, setStartProcessing] = useState(canStart && restored?.startProcessing === true);
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState(false);
  const set = (key, value) => setDraft(previous => ({ ...previous, [key]: value }));
  const requestClose = () => {
    if (leaving) setLeaving(false);
    else if (restored || startProcessing || Object.keys(empty).some(field => draft[field] !== empty[field])) setLeaving(true);
    else onClose();
  };
  const leave = keep => {
    try {
      if (keep) localStorage.setItem(draftKey, JSON.stringify({ ...draft, startProcessing: canStart && startProcessing }));
      else localStorage.removeItem(draftKey);
      onClose();
    } catch { setError("本机草稿无法保存或清除，请复制进展文字后再试"); }
  };
  return (
    <Modal title="追加处理进展" subtitle={issue.title || "问题详情"} onClose={requestClose}>
      <form onSubmit={event => {
        event.preventDefault();
        if (leaving) return;
        try {
          const start = canStart && startProcessing;
          commit(d => appendIssueUpdate(d, issue.issue_id, { ...draft, startProcessing: start }),
            start ? "已追加首次进展，问题转为处理中" : "已追加问题进展");
        }
        catch (failure) { setError(failure.message); return; }
        try { localStorage.removeItem(draftKey); }
        catch { notify("进展已保存，本机旧草稿未能清除"); }
        onClose();
      }}>
        <div className="form-body form-grid" inert={leaving || undefined}>
          <Field label="本次进展" wide required><textarea required value={draft.note} onChange={event => set("note", event.target.value)} /></Field>
          {canStart && <label className="issue-start-processing span2">
            <input type="checkbox" checked={startProcessing} onChange={event => setStartProcessing(event.target.checked)} />
            同时将问题转为处理中
          </label>}
          <Field label="处理日期" required><input required type="date" max={today} value={draft.date} onChange={event => set("date", event.target.value)} /></Field>
          <Field label="记录人" required><select required value={draft.memberId} onChange={event => set("memberId", event.target.value)}>
            <option value="">请选择在用成员</option>
            {members.map(member => <option key={member.member_id} value={member.member_id}>{member.name}</option>)}
          </select></Field>
          <Field label="下一步动作" wide><input value={draft.nextAction} onChange={event => set("nextAction", event.target.value)} /></Field>
          <Field label="下一步负责人"><select value={draft.ownerId} onChange={event => set("ownerId", event.target.value)}>
            <option value="">按需选择</option>
            {members.map(member => <option key={member.member_id} value={member.member_id}>{member.name}</option>)}
          </select></Field>
          <Field label="预计跟进日期"><input type="date" value={draft.followUp} onChange={event => set("followUp", event.target.value)} /></Field>
          <Field label="证据链接" wide><input type="url" value={draft.evidence} onChange={event => set("evidence", event.target.value)} /></Field>
        </div>
        {error && <div className="issue-draft-notice"><Notice tone="red">{error}</Notice></div>}
        <footer>{leaving ? <>
            <span>未提交的进展可保留在本机</span>
            <Btn type="button" onClick={() => setLeaving(false)}>继续编辑</Btn>
            <Btn type="button" onClick={() => leave(false)}>放弃修改</Btn>
            <Btn primary type="button" onClick={() => leave(true)}>保留草稿</Btn>
          </> : <>
            <Btn type="button" onClick={requestClose}>取消</Btn><Btn primary type="submit">追加进展</Btn>
          </>}</footer>
      </form>
    </Modal>
  );
}
