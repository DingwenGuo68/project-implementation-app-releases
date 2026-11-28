import React, { useMemo, useState } from 'react';
import {
  DAILY_ISSUE_DIMENSIONS, DAILY_ISSUE_RANGES, dailyIssueDrilldown,
  dailyIssueDistributionPage, filterDailyIssueFocus,
} from './daily-issue-focus.mjs';
import { Btn } from './ui.jsx';
import { MAJORS } from './data.mjs';
import { DailyIssueActivity } from './DailyOperations.jsx';
import './daily-issue-focus.css';

const percent = ratio => `${(ratio * 100).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}%`;

const issueCount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const countLabel = value => value === null ? '未记录' : `${value.toLocaleString('zh-CN')} 个`;
const IMPACT_PAGE_SIZE = 6;

function IssueChanges({ metrics, nodes, date, archived, page, onPageChange, onOpen }) {
  const opened = issueCount(metrics?.new), closed = issueCount(metrics?.closed);
  const unresolved = issueCount(metrics?.open), overdue = issueCount(metrics?.overdue);
  const remaining = unresolved !== null && overdue !== null && overdue <= unresolved ? unresolved - overdue : null;
  const peak = Math.max(opened || 0, closed || 0, 1);
  const nodeRows = Array.isArray(nodes) ? nodes : [];
  const recordedNodes = nodeRows.filter(node => issueCount(node?.blocked) !== null);
  const unknownNodeCount = nodeRows.length - recordedNodes.length;
  const affected = recordedNodes.filter(node => node.blocked > 0);
  const pages = Math.max(1, Math.ceil(affected.length / IMPACT_PAGE_SIZE));
  const currentPage = Number.isInteger(page) ? Math.max(0, Math.min(page, pages - 1)) : 0;
  const impactPeak = Math.max(1, ...affected.map(node => node.blocked));
  const rows = affected.slice(currentPage * IMPACT_PAGE_SIZE, (currentPage + 1) * IMPACT_PAGE_SIZE);
  return <div className="daily-issue-changes" aria-label="当日变化与影响">
    <p className="daily-issue-changes-scope">{date || '日期未记录'} · 全项目{archived ? '归档数字' : '统计'}，不随问题分布范围筛选。</p>
    <div className="daily-issue-change-grid">
      <section className="daily-issue-change-panel" aria-label="当日问题变化">
        <h3>当日新增与关闭</h3>
        <div className="daily-issue-change-axis" aria-hidden="true"><span>0</span><span>{peak}</span></div>
        {[["新增", opened, "opened"], ["关闭", closed, "closed"]].map(([label, count, tone]) =>
          <div className="daily-issue-change-bar" key={tone}>
            <span>{label}</span>
            <span className="daily-issue-change-track" aria-hidden="true"><i className={tone} data-series={tone === 'opened' ? 'new' : 'closed'} data-value={count ?? 'unknown'} style={{ width: count === null ? 0 : `${count / peak * 100}%` }}/></span>
            <b>{countLabel(count)}</b>
          </div>
        )}
        <p className="daily-issue-change-note">新增按问题登记日期，关闭按关闭日期统计。</p>
      </section>
      <section className="daily-issue-change-panel" aria-label="未解决问题及超时分布">
        <h3>截至统计时未解决 <strong data-series="unresolved" data-value={unresolved ?? 'unknown'}>{countLabel(unresolved)}</strong></h3>
        <div className="daily-issue-unresolved-track" aria-hidden="true">
          {unresolved > 0 && remaining !== null && <i style={{ width: `${overdue / unresolved * 100}%` }}/>}
        </div>
        <div className="daily-issue-unresolved-legend"><span data-series="overdue" data-value={overdue ?? 'unknown'}><i className="overdue"/>已超时 {countLabel(overdue)}</span><span data-series="not-overdue" data-value={remaining ?? 'unknown'}><i/>未超时 {countLabel(remaining)}</span></div>
        <p className="daily-issue-change-note">未解决不含已解决、已关闭和已作废；分布中的“未关闭”包含已解决待关闭。</p>
      </section>
    </div>
    <section className="daily-issue-impact" aria-label="受影响节点">
      <div className="daily-issue-impact-heading"><h3>受影响节点</h3>{!archived && onOpen && <Btn small onClick={() => onOpen({ route: 'issues', selection: {} })}>跟进问题与阻隔</Btn>}</div>
      {!!recordedNodes.length && unknownNodeCount > 0 && <p className="daily-issue-change-note">部分节点未记录阻隔数量，下方仅展示已有记录。</p>}
      {affected.length ? <>
        <p className="daily-issue-change-note">直接关联的受阻叶子任务，每项任务计一次。</p>
        <div className="daily-issue-impact-bars">
          {rows.map((node, index) => <div className="daily-issue-impact-row" data-node-id={node.node_id || 'unknown'} data-major-no={node.major_no ?? 'unknown'} key={node.node_id || `${node.major_no}-${currentPage}-${index}`}>
            <span>{node.name || MAJORS[node.major_no - 1] || (node.major_no != null ? `历史节点 ${node.major_no}` : '未命名节点')}</span>
            <span className="daily-issue-change-track" aria-hidden="true"><i data-series="blocked" data-value={node.blocked} style={{ width: `${node.blocked / impactPeak * 100}%` }}/></span>
            <b>受阻 {node.blocked} 项</b>
          </div>)}
        </div>
        {pages > 1 && <div className="daily-issue-chart-pages" aria-label="受影响节点分页">
          <span>第 {currentPage + 1} / {pages} 页 · 共 {affected.length} 个节点</span>
          <Btn small disabled={!currentPage} onClick={() => onPageChange(currentPage - 1)}>上一页</Btn>
          <Btn small disabled={currentPage === pages - 1} onClick={() => onPageChange(currentPage + 1)}>下一页</Btn>
        </div>}
      </> : <p className="muted">{!Array.isArray(nodes) || nodeRows.length > 0 && !recordedNodes.length
        ? '该版本未记录受影响节点。' : unknownNodeCount > 0 ? '已记录节点中暂无直接关联的受阻叶子任务' : '暂无直接关联的受阻叶子任务'}</p>}
    </section>
  </div>;
}

export function DailyIssueFocus({ summary, metrics, nodes, date, operations, onOpen, archived = false, filterState, onFilterStateChange }) {
  const [localFilterState, setLocalFilterState] = useState({ filter: 'all', dimension: 'status', page: 0 });
  const state = filterState ?? localFilterState;
  const filter = Object.hasOwn(DAILY_ISSUE_RANGES, state.filter) ? state.filter : 'all';
  const dimension = Object.hasOwn(DAILY_ISSUE_DIMENSIONS, state.dimension) ? state.dimension : 'status';
  const view = useMemo(() => filterDailyIssueFocus(summary, filter), [summary, filter]);
  const currentDate = date || summary?.date;
  const chart = dailyIssueDistributionPage(view, dimension, state.date === currentDate ? state.page : 0);
  const panel = ['activity', 'distribution', 'changes'].includes(state.panel) ? state.panel : operations ? 'activity' : !view && metrics ? 'changes' : 'distribution';
  const impactPage = state.date === currentDate ? state.impactPage : 0;
  const changeFilterState = patch => {
    const next = { ...state, filter, dimension, panel, date: currentDate, page: chart.page, impactPage, ...patch };
    if (filterState == null) setLocalFilterState(next);
    onFilterStateChange?.(next);
  };
  const canOpen = Boolean(onOpen);
  function openDetails(group) {
    const dailyIssueDrilldownFilter = dailyIssueDrilldown(summary, filter, group ? dimension : '', group?.key || '', { archived });
    onOpen?.({ route: 'issues', selection: { dailyIssueDrilldown: dailyIssueDrilldownFilter } });
  }
  return <section className="daily-issue-focus" aria-label="问题跟进与分布">
    <div className="daily-issue-focus-heading">
      <div>
        <h2>问题推进与卡点</h2>
        <p className="muted">{panel === 'activity' ? '先看仍未解除的卡点及其下一步责任，再看今天登记了哪些问题推进。' : panel === 'changes'
          ? '查看当日问题变化、未解决问题与项目节点受到的影响。'
          : archived ? `${currentDate || '该业务日'} 归档时的问题分布，详情显示所选问题的当前记录。`
            : '汇总未关闭问题和当天有活动的问题，点击详情继续跟进。'}</p>
      </div>
      {panel === 'distribution' && view && <div className="daily-issue-focus-heading-actions">
        <span className="daily-issue-focus-total">共 <b>{view.counts.total}</b> 个问题</span>
        {canOpen && <Btn small onClick={() => openDetails()} disabled={!view.counts.total}>查看全部详情</Btn>}
      </div>}
    </div>
    <div className="daily-issue-view-tabs" role="group" aria-label="问题图表视图">
      <Btn small aria-pressed={panel === 'activity'} onClick={() => changeFilterState({ panel: 'activity' })}>卡点与今日推进</Btn>
      <Btn small aria-pressed={panel === 'distribution'} onClick={() => changeFilterState({ panel: 'distribution' })}>问题分布</Btn>
      <Btn small aria-pressed={panel === 'changes'} onClick={() => changeFilterState({ panel: 'changes' })}>当日变化与影响</Btn>
    </div>
    {panel === 'activity' ? <DailyIssueActivity summary={operations} archived={archived} onOpen={onOpen}
      view={state.activityView} onViewChange={activityView => changeFilterState({ activityView })}/>
      : panel === 'changes' ? <IssueChanges metrics={metrics} nodes={nodes} date={currentDate} archived={archived}
      page={impactPage} onPageChange={impactPage => changeFilterState({ impactPage })} onOpen={onOpen}/>
      : !view ? <p className="muted daily-issue-focus-empty">此归档未保存问题分布摘要，可切换查看已保存的当日变化与影响。</p> : <>
    <div className="daily-issue-focus-tools">
      <div className="daily-issue-focus-filters" role="group" aria-label="问题范围">
        {Object.entries(DAILY_ISSUE_RANGES).map(([key, label]) => <Btn key={key} small
          aria-pressed={filter === key} onClick={() => changeFilterState({ filter: key, page: 0 })}>{label}</Btn>)}
      </div>
      <div className="daily-issue-focus-dimensions" role="group" aria-label="问题分布维度">
        {Object.entries(DAILY_ISSUE_DIMENSIONS).map(([key, label]) => <Btn key={key} small
          aria-pressed={dimension === key} onClick={() => changeFilterState({ dimension: key, page: 0 })}>{label}</Btn>)}
      </div>
    </div>
    <div className="daily-issue-focus-counts">
      <span>未关闭 <b>{view.counts.open}</b></span>
      <span>当天活动 <b>{view.counts.activity}</b></span>
      <span>已超时 <b>{view.counts.overdue}</b></span>
      <span>责任人待分配 <b>{view.counts.unassigned}</b></span>
    </div>
    <div className="daily-issue-distribution" role="group" data-dimension={dimension} aria-label={`按${DAILY_ISSUE_DIMENSIONS[dimension]}的问题分布`}>
      <h3>{DAILY_ISSUE_DIMENSIONS[dimension]}分布</h3>
      <p>按当前范围的 {view.counts.total} 个问题计算占比，每个问题计一次。</p>
      {chart.groups.length ? <>
        <div className="daily-issue-distribution-axis" aria-hidden="true"><span>0%</span><span>50%</span><span>100%</span></div>
        <div className="daily-issue-distribution-bars">
          {chart.groups.map(group => <div className="daily-issue-distribution-row" key={group.key} data-group-key={group.key}>
            <span className="daily-issue-distribution-label">{group.label}</span>
            {canOpen ? <button type="button" className="daily-issue-distribution-mark"
              aria-label={`查看${group.label}详情，${group.count} 个问题，占比 ${percent(group.ratio)}`}
              onClick={() => openDetails(group)}>
              <span className="daily-issue-distribution-track" aria-hidden="true"><i style={{ width: `${group.ratio * 100}%` }} /></span>
            </button> : <span className="daily-issue-distribution-mark">
              <span className="daily-issue-distribution-track" aria-hidden="true"><i style={{ width: `${group.ratio * 100}%` }} /></span>
            </span>}
            <b className="daily-issue-distribution-value">{group.count} 个 <small>{percent(group.ratio)}</small></b>
            {canOpen && <button type="button" className="trace-link daily-issue-distribution-details"
              aria-label={`查看详情：${DAILY_ISSUE_DIMENSIONS[dimension]} · ${group.label}，${group.count} 个问题`}
              onClick={() => openDetails(group)}>查看详情</button>}
          </div>)}
        </div>
        {chart.pages > 1 && <div className="daily-issue-chart-pages" aria-label="问题分布分页">
          <span>第 {chart.page + 1} / {chart.pages} 页 · 共 {chart.total} 组</span>
          <Btn small disabled={chart.page === 0} onClick={() => changeFilterState({ page: chart.page - 1 })}>上一页</Btn>
          <Btn small disabled={chart.page === chart.pages - 1} onClick={() => changeFilterState({ page: chart.page + 1 })}>下一页</Btn>
        </div>}
      </> : <p className="daily-issue-focus-empty">当前范围没有问题。</p>}
    </div>
    </>}
  </section>;
}
