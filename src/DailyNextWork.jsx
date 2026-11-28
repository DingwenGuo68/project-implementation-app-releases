import React, { useMemo, useState } from 'react';
import { Btn } from './ui.jsx';
import { buildDailyNextWorkChart, dailyNextWorkChartPage, dailyNextWorkPlanSelection, DAILY_NEXT_WORK_KINDS } from './daily-next-work.mjs';
import './daily-next-work.css';

const describe = group => Object.entries(DAILY_NEXT_WORK_KINDS)
  .filter(([kind]) => group.counts[kind] > 0)
  .map(([kind, label]) => `${label} ${group.counts[kind]} 项`).join('，');

export function DailyNextWork({ summary, onOpen, archived = false, view, onViewChange }) {
  const [localView, setLocalView] = useState({});
  const chart = useMemo(() => buildDailyNextWorkChart(summary), [summary]);
  const current = dailyNextWorkChartPage(chart, view ?? localView, summary?.date);
  const interactive = Boolean(onOpen);
  function changePage(page) {
    const next = { date: summary.date, page };
    if (view == null) setLocalView(next);
    onViewChange?.(next);
  }
  function openPlan(group) {
    onOpen?.({ route: 'plan', selection: dailyNextWorkPlanSelection(summary, group, archived) });
  }
  return <section className="daily-next-work" aria-label="下一步工作">
    <div className="daily-next-heading">
      <div><h2>下一步工作</h2><p className="muted">按任务类型查看后续工作；每项任务只计一次。</p></div>
      {summary && <span>共 <b>{chart.total}</b> 项任务</span>}
    </div>
    {!summary ? <p className="muted">该版本未归档下一步工作。</p>
      : !chart.total ? <p className="muted">暂无待跟进任务、后续日计划或未来 7 天将开始的任务。</p>
        : <>
          <div className="daily-next-legend" aria-label="下一步工作图例">
            {Object.entries(DAILY_NEXT_WORK_KINDS).map(([kind, label]) => <span key={kind}>
              <i data-kind={kind} aria-hidden="true" />{label}<b>{summary.counts[kind]}</b>
            </span>)}
          </div>
          <div className="daily-next-chart" aria-label="按任务类型的下一步工作数量">
            <div className="daily-next-axis" aria-hidden="true">
              <span>任务类型</span>
              <div>{chart.axis.ticks.map(value => <span key={value} style={{ left: `${value / chart.axis.max * 100}%` }}>{value}</span>)}</div>
              <span>任务数</span><span />
            </div>
            {current.groups.map(group => <div className="daily-next-chart-row" key={group.key}>
              <strong className="daily-next-type">{group.displayLabel}</strong>
              <div className="daily-next-plot">
                <div className="daily-next-bar" role="img" aria-label={`${group.displayLabel}，共 ${group.count} 项任务；${describe(group)}`}>
                  {chart.axis.ticks.map(value => <i className="daily-next-gridline" key={value} style={{ left: `${value / chart.axis.max * 100}%` }} aria-hidden="true" />)}
                  <div className="daily-next-segments" aria-hidden="true">
                    {Object.entries(DAILY_NEXT_WORK_KINDS).map(([kind]) => group.counts[kind] > 0 && <span key={kind}
                      data-kind={kind} style={{ width: `${group.counts[kind] / chart.axis.max * 100}%` }}>{group.counts[kind]}</span>)}
                  </div>
                </div>
                <small>{describe(group)}</small>
              </div>
              <b className="daily-next-type-count">{group.count} <small>项</small></b>
              {interactive ? <button type="button" className="trace-link daily-next-details"
                aria-label={`查看${group.displayLabel}的下一步计划`} onClick={() => openPlan(group)}>查看计划</button> : <span />}
            </div>)}
          </div>
          {current.pageCount > 1 && <div className="daily-next-paging" aria-label="下一步任务类型翻页">
            <span aria-live="polite">第 {current.page + 1} / {current.pageCount} 页 · {chart.groups.length} 个任务类型</span>
            <Btn small aria-label="上一页任务类型" disabled={current.page === 0} onClick={() => changePage(current.page - 1)}>上一页</Btn>
            <Btn small aria-label="下一页任务类型" disabled={current.page === current.pageCount - 1} onClick={() => changePage(current.page + 1)}>下一页</Btn>
          </div>}
        </>}
    {summary && <p className="daily-next-footnote">{archived
      ? `以上为 ${summary.date} 归档时的安排。${interactive ? '查看计划打开这些任务的当前记录。' : ''}`
      : '优先跟进包含当日未达目标、到期未完成和待复核任务；即将开始展示未来 7 天。'}</p>}
  </section>;
}
