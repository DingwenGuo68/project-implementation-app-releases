import React from 'react';
import { operationIssueSelection, operationTaskSelection } from './daily-operations.mjs';
import { blockerFollowUp } from './daily-blocker-follow-up.mjs';
import './daily-kpis.css';

const n = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const pct = (part, whole) => whole > 0 ? Math.round(part / whole * 100) : null;

// A count that opens its list when there is something to show.
function Drill({ label, value, tone, onClick }) {
  const content = <><span>{label}</span><b data-tone={tone}>{value ?? '—'}</b></>;
  return onClick && value
    ? <button type="button" className="daily-kpi-drill" onClick={onClick} aria-label={`${label} ${value}，查看明细`}>{content}</button>
    : <span className="daily-kpi-drill is-static">{content}</span>;
}

function Ring({ part, whole }) {
  const r = 26, c = 2 * Math.PI * r, share = whole > 0 ? Math.min(1, part / whole) : 0;
  return <svg className="daily-kpi-ring" viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="32" cy="32" r={r} className="track" />
    <circle cx="32" cy="32" r={r} className="value" strokeDasharray={`${share * c} ${c}`} transform="rotate(-90 32 32)" />
  </svg>;
}

export function DailyKpis({ metrics: m, ids, delayed, operations, comparison, onOpen, archived = false }) {
  const live = !archived && onOpen && ids;
  const date = operations?.date || comparison?.date;
  const tasks = (label, taskIds) => live && taskIds?.length
    ? () => onOpen({ route: 'plan', selection: operationTaskSelection({ date }, label, taskIds) }) : undefined;
  const issues = (label, issueIds) => live && issueIds?.length
    ? () => onOpen({ route: 'issues', selection: operationIssueSelection({ date }, label, issueIds) }) : undefined;

  const today = operations?.today?.summary || {};
  const planned = n(today.planned) ?? 0, achieved = n(today.achieved) ?? 0;
  const targetIds = (comparison?.rows || []).filter(row => row.planned > 0).map(row => row.taskId);
  const shortIds = (operations?.today?.shortfalls || []).map(row => row.taskId);

  const due = n(m.planned) ?? 0, done = n(m.completed) ?? 0, late = n(m.late) ?? 0;
  const blocked = operations?.blockers?.blockedTaskIds || [], review = operations?.blockers?.reviewTaskIds || [];
  const affected = [...new Set([...blocked, ...review])];
  const stale = blockerFollowUp(operations).staleIssueIds;
  const issueMax = Math.max(1, n(m.new) ?? 0, n(m.closed) ?? 0, n(m.overdue) ?? 0);

  return <div className="daily-kpis" role="group" aria-label="今日关键指标">
    <section className="daily-kpi">
      <h3>当日目标</h3>
      <div className="daily-kpi-body">
        <Ring part={achieved} whole={planned} />
        <div>
          <strong>{planned ? <>{achieved}<small> / {planned} 项</small></> : <small className="is-text">未设日目标</small>}</strong>
          <p>{planned ? `达标率 ${pct(achieved, planned)}%` : '在“每日计划”安排后统计'}</p>
        </div>
      </div>
      <div className="daily-kpi-drills">
        <Drill label="全部日目标" value={planned} onClick={tasks('当日日目标', targetIds)} />
        <Drill label="未达标" value={planned - achieved} tone="warn" onClick={tasks('当日未达标任务', shortIds)} />
      </div>
    </section>

    <section className="daily-kpi">
      <h3>累计进度</h3>
      <div className="daily-kpi-body is-column">
        <strong>{done}<small> / {due} 项</small></strong>
        <div className="daily-kpi-bar" role="img" aria-label={`截至今日应完成 ${due} 项，已完成 ${done} 项`}>
          <i className="planned" style={{ width: '100%' }} />
          <i className="actual" style={{ width: `${due ? Math.min(100, done / due * 100) : 0}%` }} />
        </div>
        <p>完成 {pct(done, due) ?? '—'}%（截至今日应完成为基准）</p>
      </div>
      <div className="daily-kpi-drills">
        <Drill label="应完成" value={due} onClick={tasks('截至今日应完成', ids?.planned)} />
        <Drill label="已完成" value={done} tone="good" onClick={tasks('已完成任务', ids?.completed)} />
        <Drill label="到期未完成" value={late} tone="bad" onClick={tasks('到期未完成', ids?.late)} />
        {delayed && <Drill label="进度落后" value={delayed.length} tone="warn" onClick={tasks('进度落后的数量任务', delayed)} />}
      </div>
    </section>

    <section className="daily-kpi">
      <h3>问题</h3>
      <div className="daily-kpi-body is-column">
        <strong>{n(m.open) ?? '—'}<small> 个未解决</small></strong>
        <div className="daily-kpi-mini">
          {[['今日新增', m.new, 'new'], ['今日关闭', m.closed, 'closed'], ['超时', m.overdue, 'overdue']].map(([label, value, key]) =>
            <div key={key}><span>{label}</span><span className="daily-kpi-mini-track"><i data-kind={key} style={{ width: `${(n(value) ?? 0) / issueMax * 100}%` }} /></span><b>{n(value) ?? '—'}</b></div>)}
        </div>
      </div>
      <div className="daily-kpi-drills">
        <Drill label="未解决" value={n(m.open)} onClick={issues('未解决问题', ids?.open)} />
        <Drill label="今日新增" value={n(m.new)} onClick={issues('今日新增问题', ids?.new)} />
        <Drill label="超时" value={n(m.overdue)} tone="bad" onClick={issues('超时未解决问题', ids?.overdue)} />
      </div>
    </section>

    <section className="daily-kpi">
      <h3>卡点</h3>
      <div className="daily-kpi-body is-column">
        <strong>{affected.length}<small> 项任务受影响</small></strong>
        <div className="daily-kpi-bar split" role="img" aria-label={`受阻 ${blocked.length} 项，待复核 ${review.length} 项`}>
          {affected.length ? <>
            <i className="blocked" style={{ width: `${blocked.length / (blocked.length + review.length) * 100}%` }} />
            <i className="review" style={{ width: `${review.length / (blocked.length + review.length) * 100}%` }} />
          </> : <i className="none" style={{ width: '100%' }} />}
        </div>
        <p>{affected.length ? (stale.length ? `其中 ${stale.length} 个卡点问题今日无人推进` : '卡点问题今日都已登记推进') : '已登记关联中暂无受阻或待复核任务'}</p>
      </div>
      <div className="daily-kpi-drills">
        <Drill label="受阻" value={blocked.length} tone="bad" onClick={tasks('受阻任务', blocked)} />
        <Drill label="待复核" value={review.length} tone="warn" onClick={tasks('进度待复核任务', review)} />
        {affected.length > 0 && <Drill label="今日无推进" value={stale.length} tone="bad" onClick={issues('今日无推进的卡点问题', stale)} />}
      </div>
    </section>
  </div>;
}
