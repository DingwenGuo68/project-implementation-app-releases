import React, { useMemo, useState } from 'react';
import { Btn } from './ui.jsx';
import { taskProgressRows } from './task-progress.mjs';
import './task-progress.css';

const amount = v => Number.isInteger(v) ? String(v) : Number(v).toFixed(1);
const FILTERS = ['全部', '设备部署', '测试'];
const PAGE = 12;

function StatusTag({ row }) {
  if (row.status === 'overdue') return <span className="tp-tag bad">逾期 {row.overdueDays} 天</span>;
  if (row.status === 'behind') return <span className="tp-tag warn">落后 {Math.round(row.lag)}%</span>;
  if (row.status === 'done') return <span className="tp-tag good">已完成</span>;
  return <span className="tp-tag">正常</span>;
}

export function TaskProgress({ data, day, onOpen }) {
  const all = useMemo(() => taskProgressRows(data, day), [data, day]);
  const [filter, setFilter] = useState('全部');
  const [showAll, setShowAll] = useState(false);
  const rows = all.filter(r => filter === '全部' || r.kind === filter);
  const shown = showAll ? rows : rows.slice(0, PAGE);
  const count = s => rows.filter(r => r.status === s).length;
  return <section className="task-progress" aria-label="任务进度：计划与实际">
    <div className="tp-heading">
      <div><h3>任务进度 · 计划与实际</h3>
        <p>{day} · 条形为累计完成（深色为今日新增），竖线为截至今日应完成的位置；落后最多的排在最前</p></div>
      <div className="tp-legend"><span><i className="done" />累计完成</span><span><i className="today" />今日新增</span><span><i className="mark" />应完成</span></div>
    </div>
    <div className="tp-toolbar">
      <div className="tp-filters" role="group" aria-label="任务类型">
        {FILTERS.map(f => <Btn key={f} small aria-pressed={filter === f} onClick={() => { setFilter(f); setShowAll(false); }}>
          {f} · {all.filter(r => f === '全部' || r.kind === f).length}</Btn>)}
      </div>
      <div className="tp-counts">
        <span className="bad">逾期 <b>{count('overdue')}</b></span>
        <span className="warn">落后 <b>{count('behind')}</b></span>
        <span>正常 <b>{count('ok')}</b></span>
        <span className="good">已完成 <b>{count('done')}</b></span>
      </div>
    </div>
    {!rows.length ? <p className="tp-empty">当前没有已开始的{filter === '全部' ? '' : filter}数量任务。</p> : <div className="tp-rows">
      {shown.map(r => <button type="button" key={r.taskId} className={`tp-row is-${r.status}`} onClick={() => onOpen?.({ route: 'plan', selection: { taskId: r.taskId } })}
        aria-label={`${r.wbs} ${r.name}：累计 ${amount(r.done)} / ${r.total} ${r.unit}，今日 ${amount(r.today)}，${r.expected === null ? '未排期' : `应完成 ${amount(r.expected)}`}`}>
        <span className="tp-label"><strong>{r.wbs} {r.name}</strong><small>{r.kind} · {r.owner || '未分配'} · 计划完成 {r.plannedFinish || '—'}</small></span>
        <span className="tp-bar">
          <i className="done" style={{ width: `${r.donePct}%` }} />
          <i className="today" style={{ left: `${r.donePct - r.todayPct}%`, width: `${r.todayPct}%` }} />
          {r.expectedPct !== null && <i className="mark" style={{ left: `${r.expectedPct}%` }} title={`应完成（${r.basis}）`} />}
        </span>
        <span className="tp-figures"><b>{amount(r.done)} / {r.total} {r.unit}</b><small>今日 {r.today > 0 ? '+' : ''}{amount(r.today)} · 应完成 {r.expected === null ? '—' : amount(r.expected)}（{r.basis}）</small></span>
        <StatusTag row={r} />
      </button>)}
    </div>}
    {rows.length > PAGE && <div className="tp-more"><Btn small onClick={() => setShowAll(!showAll)}>{showAll ? '收起' : `显示全部 ${rows.length} 项`}</Btn></div>}
    <p className="tp-note">应完成：有每日计划的任务按日计划累计，否则按计划起止的工作日线性推算。落后指完成比例低于应完成 {5} 个百分点以上；逾期指已过计划完成日仍未完成。</p>
  </section>;
}
