import React, { useState } from 'react';
import { blockerFollowUp } from './daily-blocker-follow-up.mjs';
import { Btn, Tag } from './ui.jsx';
import { operationIssueSelection, operationTaskSelection } from './daily-operations.mjs';
import './daily-operations.css';

const PAGE_SIZE = 3;
const knownNumber = value => typeof value === 'number' && Number.isFinite(value);
const number = value => knownNumber(value) ? value.toLocaleString('zh-CN', { maximumFractionDigits: 3 }) : '未记录';
const percentage = value => knownNumber(value) ? `${number(value * 100)}%` : '未记录';
const quantity = (value, unit = '') => knownNumber(value) ? `${number(value)}${unit ? ` ${unit}` : ''}` : '未记录';
const unique = values => [...new Set(values)];
const taskTitle = task => `${task.wbs ? `${task.wbs} ` : ''}${task.name}`;

function openTasks(onOpen, summary, label, taskIds, archived) {
  if (onOpen && taskIds.length) onOpen({ route: 'plan', selection: operationTaskSelection(summary, label, taskIds, { archived }) });
}

function openIssues(onOpen, summary, label, issueIds, archived) {
  if (onOpen && issueIds.length) onOpen({ route: 'issues', selection: operationIssueSelection(summary, label, issueIds, { archived }) });
}

function Paging({ label, page, pages, total, onChange }) {
  if (pages < 2) return null;
  return <div className="daily-op-paging" aria-label={label}>
    <span aria-live="polite">第 {page + 1} / {pages} 页 · 共 {total} 项</span>
    <Btn small type="button" disabled={page === 0} onClick={() => onChange(page - 1)} aria-label={`${label}上一页`}>上一页</Btn>
    <Btn small type="button" disabled={page === pages - 1} onClick={() => onChange(page + 1)} aria-label={`${label}下一页`}>下一页</Btn>
  </div>;
}

function MissingSection({ title, archived }) {
  return <section className="daily-op-section" aria-label={title}>
    <h2>{title}</h2>
    <p className="daily-op-note">{archived ? '此归档未保存这一部分的摘要。' : '这一部分的统计暂不可用。'}</p>
  </section>;
}

function SummaryMetric({ label, value, note, onClick }) {
  // Numbers use the large stat size; status words ("未配置") use a smaller size.
  const content = <><span>{label}</span><strong className={/^\d/.test(String(value)) ? undefined : 'is-text'}>{value}</strong><small>{note}</small></>;
  return onClick
    ? <button className="daily-op-metric" type="button" onClick={onClick} aria-label={`${label}，${value}，查看详情`}>{content}</button>
    : <div className="daily-op-metric">{content}</div>;
}

function YesterdayBaseline({ baseline }) {
  if (baseline.status !== 'available') return <p className="daily-op-baseline-note">昨日 {baseline.date} 尚无可用归档，暂不展示昨日增减。</p>;
  const changed = baseline.planVersionChanged === true || baseline.calendarVersionChanged === true;
  const comparable = baseline.planVersionChanged === false && baseline.calendarVersionChanged === false;
  return <div className="daily-op-baseline">
    <p className="daily-op-baseline-note">对照昨日 {baseline.date}（第 {baseline.revision} 版归档）
      {comparable ? '，累计数字的变化如下。' : changed ? '。计划或工作日历已变化，只列数字，不计算增减。' : '。版本信息不完整，只列数字，不计算增减。'}</p>
    <div className="daily-op-baseline-values">
      {baseline.metrics.map(metric => <span key={metric.key}>
        <span>{metric.label}</span>
        <b>昨 {number(metric.previous)} → 今 {number(metric.current)}</b>
        {comparable && knownNumber(metric.delta) && <small>{`${metric.delta > 0 ? '+' : ''}${number(metric.delta)} ${metric.unit}`}</small>}
      </span>)}
    </div>
  </div>;
}

export function DailyExecutiveSummary({ summary, archived = false, onOpen, children }) {
  if (!summary) return <MissingSection title="今日结论" archived={archived} />;
  const today = summary.today.summary;
  const groups = summary.rectification.groups;
  const rectificationTasks = unique(groups.flatMap(group => group.taskIds));
  const completedRectificationTasks = unique(groups.flatMap(group => group.rows.filter(task => task.completed).map(task => task.taskId)));
  const affectedTasks = unique([...summary.blockers.blockedTaskIds, ...summary.blockers.reviewTaskIds]);
  const issueIds = unique(summary.issueActivity.rows.map(issue => issue.issueId));
  const planStatement = today.planned > 0
    ? `当日 ${number(today.planned)} 项日目标，已达标 ${number(today.achieved)} 项，未达标 ${number(today.pending)} 项`
    : '当日尚无可统计的日目标';
  const issueStatement = knownNumber(summary.issueActivity.counts.issues)
    ? `当日记录涉及 ${number(summary.issueActivity.counts.issues)} 个问题的推进`
    : '今日问题推进尚未记录';
  const blockerStatement = affectedTasks.length
    ? `${affectedTasks.length} 项任务存在阻隔或进度待复核`
    : '已登记关联中暂无受阻或待复核任务';
  return <section className="daily-op-executive" aria-label="今日结论">
    <div className="daily-op-heading"><h2>今日结论</h2><span>{summary.date}{archived ? ' · 归档时' : ' · 当前登记'}</span></div>
    <p className="daily-op-conclusion">{planStatement}；{issueStatement}；{blockerStatement}。</p>
    {children || <div className="daily-op-metrics">
      <SummaryMetric label="当日达标 / 计划任务" value={today.planned > 0 ? `${number(today.achieved)} / ${number(today.planned)}` : '未设日目标'}
        note={today.planned > 0 ? `达标率 ${percentage(today.achieved / today.planned)}` : '登记每日目标后统计'} />
      <SummaryMetric label="当日推进问题" value={quantity(summary.issueActivity.counts.issues, '个')}
        note="按当日推进记录的问题去重"
        onClick={onOpen && issueIds.length ? () => openIssues(onOpen, summary, '当日推进问题', issueIds, archived) : undefined} />
      <SummaryMetric label="整改完成 / 范围任务" value={summary.rectification.errors.length ? '配置待核对' : summary.rectification.configured ? `${completedRectificationTasks.length} / ${rectificationTasks.length}` : '未配置'}
        note={summary.rectification.errors.length ? `${rectificationTasks.length} 项原选择保留待核对` : summary.rectification.configured ? `${groups.length} 个整改专项 · 按任务去重` : '从主计划选择整改范围'}
        onClick={onOpen && rectificationTasks.length ? () => openTasks(onOpen, summary, '整改专项范围', rectificationTasks, archived) : undefined} />
      <SummaryMetric label="卡点影响任务" value={`${affectedTasks.length} 项`}
        note={`受阻 ${summary.blockers.blockedTaskIds.length} · 待复核 ${summary.blockers.reviewTaskIds.length}，重叠去重`}
        onClick={onOpen && affectedTasks.length ? () => openTasks(onOpen, summary, '卡点影响的任务', affectedTasks, archived) : undefined} />
    </div>}
    <YesterdayBaseline baseline={summary.baseline} />
  </section>;
}

export function DailyDeviationFocus({ summary, onOpen, archived = false }) {
  if (!summary) return <MissingSection title="进度差额与追赶安排" archived={archived} />;
  const rows = summary.today.shortfalls;
  return <section className="daily-op-section daily-op-deviations" aria-label="进度差额与追赶安排">
    <div className="daily-op-heading"><div><h3>进度差额与追赶安排</h3><p>日目标尚未达成的任务，集中看原因和后续安排。</p></div>
      {onOpen && rows.length > PAGE_SIZE && <Btn small type="button" onClick={() => openTasks(onOpen, summary, '当日日目标差额', rows.map(task => task.taskId), archived)}>查看全部 {rows.length} 项</Btn>}
    </div>
    {rows.length ? <div className="daily-op-card-grid">
      {rows.slice(0, PAGE_SIZE).map(task => {
        const linked = summary.blockers.rows.filter(issue => task.issueIds.includes(issue.issueId));
        const actionIssue = linked.find(issue => issue.nextAction);
        const reason = linked.length ? `已关联卡点：${linked.slice(0, 2).map(issue => issue.title).join('；')}${linked.length > 2 ? `等 ${linked.length} 个问题` : ''}` : '';
        return <article className="daily-op-card" key={task.taskId}>
        <h4>{onOpen ? <button type="button" className="daily-op-title" onClick={() => onOpen({ route: 'plan', selection: { taskId: task.taskId } })}>{taskTitle(task)}</button> : taskTitle(task)}</h4>
        <div className="daily-op-task-figures">
          <span>计划<b>{quantity(task.planned, task.unit)}</b></span>
          <span>实际净完成<b>{quantity(task.actual, task.unit)}</b></span>
          <span className="daily-op-gap">尚差<b>{quantity(task.gap, task.unit)}</b></span>
        </div>
        <div className="daily-op-gap-bar" role="img" aria-label={`计划 ${quantity(task.planned, task.unit)}，实际 ${quantity(task.actual, task.unit)}`}>
          <i style={{ width: `${task.planned > 0 ? Math.max(0, Math.min(100, task.actual / task.planned * 100)) : 0}%` }} />
          <span>{task.planned > 0 ? `${Math.round(Math.max(0, task.actual) / task.planned * 100)}%` : ''}</span>
        </div>
        {task.hasActivity === false && <p className="daily-op-execution-note">当日暂无实际执行登记。</p>}
        {(() => {
          const owner = actionIssue ? actionIssue.nextOwnerName : task.nextDate ? task.ownerName : '';
          const date = actionIssue ? actionIssue.followUpDate : task.nextDate;
          const next = actionIssue ? actionIssue.nextAction : task.nextDate ? (knownNumber(task.nextQuantity) ? `按后续日计划完成 ${quantity(task.nextQuantity, task.unit)}` : '后续日计划目标待核对') : '';
          const facts = [
            reason && ['差额原因', reason, 'daily-op-long-text'],
            next && ['下一动作', next, 'daily-op-long-text'],
            owner && owner !== '待分配' && ['行动负责人', owner],
            date && [actionIssue ? '跟进日期' : '计划日期', date],
            task.nextDate && ['后续日目标', `${task.nextDate} · ${quantity(task.nextQuantity, task.unit)}`],
          ].filter(Boolean);
          const missing = [!reason && '差额原因', !next && '下一动作', (!owner || owner === '待分配') && '行动负责人', !date && '日期', !task.nextDate && '后续日目标'].filter(Boolean);
          return <>
            {facts.length > 0 && <dl className="daily-op-facts">{facts.map(([label, value, cls]) => <div key={label}><dt>{label}</dt><dd className={cls}>{value}</dd></div>)}</dl>}
            {missing.length > 0 && <p className="daily-op-missing-line">待登记：{missing.join('、')}</p>}
          </>;
        })()}
        {!!task.issueIds.length && onOpen && <button type="button" className="daily-op-link" onClick={() => openIssues(onOpen, summary, `${taskTitle(task)}的关联问题`, task.issueIds, archived)}>查看 {task.issueIds.length} 个关联问题</button>}
      </article>; })}
    </div> : <p className="daily-op-empty">{summary.today.summary.planned > 0 && summary.today.summary.achieved === summary.today.summary.planned ? '已登记的日目标均已达成。' : '暂无可比较差额，实际记录或每日目标需核对。'}</p>}
    {archived && rows.length > 0 && <p className="daily-op-note">差额与安排保留归档值；查看任务打开当前记录。</p>}
  </section>;
}

function ComparisonBar({ label, value, max, kind, onClick, detailLabel }) {
  const content = <><span>{label}</span><span className="daily-op-bar-track" aria-hidden="true"><i data-series={kind} style={{ width: knownNumber(value) ? `${Math.max(0, value) / max * 100}%` : 0 }} /></span><b>{quantity(value, '项')}</b></>;
  return onClick
    ? <button type="button" className="daily-op-comparison-bar" onClick={onClick} aria-label={`${detailLabel}，${label} ${quantity(value, '项')}，查看任务`}>{content}</button>
    : <div className="daily-op-comparison-bar">{content}</div>;
}

function RectificationQuantityProgress({ tasks, onOpen }) {
  if (!tasks.length) return null;
  return <div className="daily-op-quantity-progress" aria-label="逐项执行进度">
    <div className="daily-op-quantity-heading"><strong>逐项执行进度</strong><span>每项按自身目标显示</span></div>
    {tasks.map(task => {
      const ratio = !task.quantityError && knownNumber(task.actual) && knownNumber(task.target) && task.target > 0 ? task.actual / task.target : null;
      const progressLabel = ratio === null ? '比例未记录' : `${task.review ? '原登记比例 ' : ''}${percentage(ratio)}${ratio > 1 ? ' · 超过目标' : ''}`;
      return <div className="daily-op-quantity-row" key={task.taskId} data-task-id={task.taskId}>
        <div className="daily-op-quantity-caption">{onOpen ? <button type="button" className="daily-op-link" onClick={() => onOpen({ route: 'plan', selection: { taskId: task.taskId } })}>{taskTitle(task)}</button> : <span>{taskTitle(task)}</span>}
          {task.quantityError ? <span className="daily-op-quantity-error">数量待核对</span> : <b>{task.review ? '原登记量 ' : ''}{number(task.actual)} / {number(task.target)} {task.unit}{task.review && ' · 待复核'}</b>}
        </div>
        <div className="daily-op-quantity-track" role="img" aria-label={`${taskTitle(task)}，${progressLabel}${task.review ? '，待复核' : ''}${ratio > 1 ? '，条形显示至100%' : ''}`}>
          <i data-review={task.review ? 'true' : 'false'} style={{ width: ratio === null ? 0 : `${Math.max(0, Math.min(100, ratio * 100))}%` }} />
        </div>
        <div className="daily-op-quantity-details"><span>{progressLabel}{ratio > 1 && '（条形显示至100%）'}</span><small>{task.quantityError ? task.quantityError : <>
          {knownNumber(task.todayActual) ? `${task.review ? '原登记' : ''}${task.todayActual < 0 ? '今日净更正' : '今日净完成'} ${quantity(task.todayActual, task.unit)}` : '今日数量未登记'}
          {knownNumber(task.todayPlanned) ? ` · 日目标 ${quantity(task.todayPlanned, task.unit)}` : ' · 日目标未登记'}
        </>}</small></div>
      </div>;
    })}
  </div>;
}

export function DailyRectificationProgress({ summary, onOpen, onConfigure, archived = false, view, onViewChange }) {
  const [localView, setLocalView] = useState({});
  if (!summary) return <MissingSection title="整改专项进度" archived={archived} />;
  const state = view ?? localView;
  const section = summary.rectification;
  const pages = Math.max(1, Math.ceil(section.groups.length / PAGE_SIZE));
  const page = state.date === summary.date && Number.isInteger(state.page) ? Math.max(0, Math.min(state.page, pages - 1)) : 0;
  const groups = section.groups.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const peak = Math.max(1, ...section.groups.map(group => Math.max(group.plannedDue, group.completed)));
  const changePage = nextPage => {
    const next = { date: summary.date, page: nextPage };
    if (view == null) setLocalView(next);
    onViewChange?.(next);
  };
  return <section className="daily-op-section daily-op-rectification" aria-label="整改专项进度">
    <div className="daily-op-heading"><div><h2>整改专项进度</h2><p>截至 {summary.date}：应完成与实际完成的任务数。</p></div>
      {!archived && onConfigure && <Btn small type="button" onClick={onConfigure}>{section.configured ? '调整整改范围' : '选择整改任务'}</Btn>}
    </div>
    {section.errors.length > 0 && <p className="daily-op-warning" role="status">整改配置有 {section.errors.length} 项待核对：{section.errors.slice(0, 2).join('；')}{section.errors.length > 2 ? '；其余请在整改范围中核对。' : ''}</p>}
    {!section.configured ? <p className="daily-op-empty">{archived ? '归档时尚未配置整改专项。' : '尚未配置整改专项。选择已有的可执行任务并按专项归组后，这里将展示整改进度和卡点。'}</p>
      : !section.groups.length ? <p className="daily-op-empty">当前整改配置没有可统计的任务，请核对整改范围。</p> : <>
        <div className="daily-op-chart-legend"><span><i data-series="planned" />计划应完成</span><span><i data-series="actual" />实际完成</span><span className="daily-op-chart-scale">同一刻度：0–{peak} 项任务</span></div>
        <div className="daily-op-rectification-groups">
          {groups.map(group => {
            const priority = task => (task.completed ? 0 : 2) + Number(knownNumber(task.todayActual) && task.todayActual !== 0);
            const quantities = group.rows.filter(task => task.quantityTask).sort((a, b) => priority(b) - priority(a)).slice(0, 2);
            return <article className="daily-op-rectification-group" key={group.id}>
            <div className="daily-op-heading"><h3>{group.name}</h3><span className="daily-op-ratio"><b>{group.completed} / {group.total}</b> 项 · {group.ratio === null ? '待核对' : percentage(group.ratio)}</span></div>
            <ComparisonBar label="计划应完成" value={group.plannedDue} max={peak} kind="planned" detailLabel={group.name}
              onClick={onOpen && group.rows.some(task => task.plannedDue) ? () => openTasks(onOpen, summary, `${group.name} · 计划应完成`, group.rows.filter(task => task.plannedDue).map(task => task.taskId), archived) : undefined} />
            <ComparisonBar label="实际完成" value={group.completed} max={peak} kind="actual" detailLabel={group.name}
              onClick={onOpen && group.rows.some(task => task.completed) ? () => openTasks(onOpen, summary, `${group.name} · 实际完成`, group.rows.filter(task => task.completed).map(task => task.taskId), archived) : undefined} />
            <RectificationQuantityProgress tasks={quantities} onOpen={onOpen} />
            <div className="daily-op-group-footer">
              {onOpen && group.blocked > 0 ? <button type="button" className="daily-op-link daily-op-blocked" onClick={() => openTasks(onOpen, summary, `${group.name} · 受阻任务`, group.rows.filter(task => task.blocked).map(task => task.taskId), archived)}>受阻 {group.blocked} 项</button> : <span>受阻 {group.blocked} 项</span>}
              {onOpen && group.review > 0 ? <button type="button" className="daily-op-link" onClick={() => openTasks(onOpen, summary, `${group.name} · 待复核任务`, group.rows.filter(task => task.review).map(task => task.taskId), archived)}>待复核 {group.review} 项</button> : <span>待复核 {group.review} 项</span>}
              {onOpen && <button type="button" className="daily-op-link daily-op-all-tasks" onClick={() => openTasks(onOpen, summary, `整改专项 · ${group.name}`, group.taskIds, archived)}>查看 {group.total} 项任务</button>}
            </div>
          </article>; })}
        </div>
        <Paging label="整改专项分页" page={page} pages={pages} total={section.groups.length} onChange={changePage} />
        <p className="daily-op-note">以各专项的任务数统计完成比例。受阻与待复核按关联记录展示，可能重叠。{archived && '查看任务打开这些任务的当前记录。'}</p>
      </>}
  </section>;
}

const activitySeries = [
  ['updated', '更新进展', 'updatedIssueIds'],
  ['started', '开始处理', 'startedIssueIds'],
  ['solved', '登记解决', 'solvedIssueIds'],
  ['closed', '登记关闭', 'closedIssueIds'],
  ['reopened', '登记复开', 'reopenedIssueIds'],
];

function IssueHeading({ issue, onOpen }) {
  return <div className="daily-op-issue-heading"><h4>{onOpen
    ? <button type="button" className="daily-op-title" onClick={() => onOpen({ route: 'issues', selection: { issueId: issue.issueId } })}>{issue.title}</button>
    : issue.title}</h4><Tag>{issue.status || '状态未记录'}</Tag></div>;
}

function IssueActionFacts({ issue, includeRelease = false }) {
  return <dl className="daily-op-facts">
    <div><dt>处理结果</dt><dd className={`daily-op-long-text${issue.latestProgress ? '' : ' daily-op-missing'}`}>{issue.latestProgress || '未登记处理结果'}</dd></div>
    <div><dt>下一动作</dt><dd className={`daily-op-long-text${issue.nextAction ? '' : ' daily-op-missing'}`}>{issue.nextAction || '未登记下一动作'}</dd></div>
    <div><dt>行动负责人</dt><dd>{issue.nextOwnerName || '待分配'}</dd></div>
    <div><dt>跟进日期</dt><dd className={issue.followUpDate ? '' : 'daily-op-missing'}>{issue.followUpDate || '未登记'}</dd></div>
    {includeRelease && <>
      <div><dt>预计解除</dt><dd className={issue.expectedReleaseDate ? '' : 'daily-op-missing'}>{issue.expectedReleaseDate || '未登记'}</dd></div>
      <div><dt>解除要求</dt><dd className={`daily-op-long-text${issue.releaseCriteria ? '' : ' daily-op-missing'}`}>{issue.releaseCriteria || '未记录解除要求'}</dd></div>
      <div><dt>处理依据</dt><dd className={`daily-op-long-text${issue.evidence ? '' : ' daily-op-missing'}`}>{issue.evidence || '未填写处理依据'}</dd></div>
    </>}
  </dl>;
}

export function DailyIssueActivity({ summary, onOpen, archived = false, view, onViewChange }) {
  const [localView, setLocalView] = useState({});
  if (!summary) return <MissingSection title="当日问题推进与卡点" archived={archived} />;
  const state = view ?? localView;
  const activity = summary.issueActivity;
  const peak = Math.max(1, ...activitySeries.map(([key]) => knownNumber(activity.counts[key]) ? activity.counts[key] : 0));
  const followUp = blockerFollowUp(summary);
  const blockers = followUp.rows, staleCount = followUp.staleIssueIds.length;
  const pages = Math.max(1, Math.ceil(blockers.length / PAGE_SIZE));
  const page = state.date === summary.date && Number.isInteger(state.blockerPage) ? Math.max(0, Math.min(state.blockerPage, pages - 1)) : 0;
  const blockerIds = new Set(blockers.map(issue => issue.issueId));
  const recent = activity.rows.filter(issue => !blockerIds.has(issue.issueId)).slice(0, PAGE_SIZE);
  const changePage = blockerPage => {
    const next = { date: summary.date, blockerPage };
    if (view == null) setLocalView(next);
    onViewChange?.(next);
  };
  return <div className="daily-op-issue-activity" aria-label="当日问题推进与卡点">
    <section className="daily-op-blockers" aria-label="当前卡点（未解除）">
      <div className="daily-op-heading"><div><h3>当前卡点（未解除）</h3><p>仍有效的阻隔或进度待复核，不论哪天登记，解除前每天都会列出。今日无人推进的排在前面。</p></div>
        <span>{blockers.length} 个问题{staleCount > 0 && <> · <b className="daily-op-stale-count">今日无推进 {staleCount}</b></>}</span></div>
      {blockers.length ? <>
        <div className="daily-op-card-grid">
          {blockers.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(issue => <article className={`daily-op-card daily-op-blocker-card${issue.touchedToday ? '' : ' is-stale'}`} key={issue.issueId}>
            <IssueHeading issue={issue} onOpen={onOpen} />
            <p className={`daily-op-follow-up${issue.touchedToday ? ' is-touched' : ''}`}>{issue.touchedToday ? `${summary.date} 已登记推进` : `${summary.date} 无人登记推进，需要跟进`}</p>
            <p className="daily-op-owner">责任人 {issue.ownerName || '待分配'}</p>
            <div className="daily-op-impact">
              <span className="daily-op-impact-label">影响任务</span>
              <div>{issue.tasks.slice(0, 2).map(task => onOpen ? <button type="button" className="daily-op-link" key={task.taskId} onClick={() => onOpen({ route: 'plan', selection: { taskId: task.taskId } })}>{taskTitle(task)}</button> : <span className="daily-op-task-name" key={task.taskId}>{taskTitle(task)}</span>)}</div>
              <p className="daily-op-impact-description daily-op-long-text">关联说明：{unique(issue.links.map(link => link.description).filter(Boolean)).slice(0, 2).join('；') || '具体影响待补充'}</p>
              {issue.taskIds.length > 2 && (onOpen ? <button type="button" className="daily-op-link" onClick={() => openTasks(onOpen, summary, `${issue.title} · 受影响任务`, issue.taskIds, archived)}>查看全部 {issue.taskIds.length} 项</button> : <span className="daily-op-note">共 {issue.taskIds.length} 项任务</span>)}
              <div className="daily-op-impact-kinds">{issue.links.some(link => link.relation === '阻隔') && <Tag tone="red">阻隔</Tag>}{issue.links.some(link => link.relation === '进度待复核') && <Tag tone="amber">进度待复核</Tag>}</div>
            </div>
            <IssueActionFacts issue={issue} includeRelease />
          </article>)}
        </div>
        <Paging label="当前卡点分页" page={page} pages={pages} total={blockers.length} onChange={changePage} />
      </> : <p className="daily-op-empty">已登记关联中暂无阻隔或进度待复核的任务。</p>}
    </section>

    <section className="daily-op-today" aria-label="今日问题推进">
      <div className="daily-op-heading"><div><h3>今日问题推进</h3><p>只统计今天登记的处理动作（更新进展、状态变化），用来看今天有没有人在处理问题；为 0 表示今天没有登记。</p></div></div>
    <div className="daily-op-activity-overview">
      <div className="daily-op-activity-total"><span>今日登记推进</span><strong>{number(activity.counts.issues)} <small>个问题</small></strong><p>{summary.date} · {archived ? '归档记录' : '按登记的处理与状态记录'}</p></div>
      <div className="daily-op-activity-chart" aria-label="当日问题推进数量">
        {activitySeries.map(([key, label, idKey]) => {
          const value = activity.counts[key], ids = activity[idKey];
          const content = <><span>{label}</span><span className="daily-op-bar-track" aria-hidden="true"><i data-series={key} style={{ width: knownNumber(value) ? `${Math.max(0, value) / peak * 100}%` : 0 }} /></span><b>{quantity(value, '个')}</b></>;
          return onOpen && ids.length
            ? <button type="button" className="daily-op-activity-bar" key={key} onClick={() => openIssues(onOpen, summary, `当日推进 · ${label}`, ids, archived)} aria-label={`当日推进${label} ${quantity(value, '个')}，查看问题详情`}>{content}</button>
            : <div className="daily-op-activity-bar" key={key}>{content}</div>;
        })}
      </div>
    </div>
    <p className="daily-op-note">处理进展按处理日期；状态变化按登记业务日。各项按问题去重，同一问题可能出现在多类。{archived && '详情打开这些问题的当前记录。'}</p>

    </section>

    <section className="daily-op-recent" aria-label="今日推进的其他问题">
      <div className="daily-op-heading"><h3>今日推进的其他问题</h3>{onOpen && activity.rows.length > 0 && <Btn small type="button" onClick={() => openIssues(onOpen, summary, '当日推进问题', activity.rows.map(issue => issue.issueId), archived)}>查看全部推进 {activity.rows.length} 个</Btn>}</div>
      {recent.length ? <div className="daily-op-card-grid">
        {recent.map(issue => <article className="daily-op-card" key={issue.issueId}>
          <IssueHeading issue={issue} onOpen={onOpen} />
          <p className="daily-op-owner">责任人 {issue.ownerName || '待分配'}{issue.progressDate && ` · 最近处理记录 ${issue.progressDate}`}</p>
          {issue.events.some(event => event.before && event.after) && <p className="daily-op-event-note">状态登记：{unique(issue.events.filter(event => event.before && event.after).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).map(event => `${event.before} → ${event.after}`)).slice(0, 2).join('；')}</p>}
          <IssueActionFacts issue={issue} />
        </article>)}
      </div> : <p className="daily-op-empty">{activity.rows.length ? '今日推进的问题都在上方当前卡点中。' : '当日尚无问题推进登记。'}</p>}
    </section>
  </div>;
}
