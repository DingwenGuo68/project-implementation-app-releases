import React from 'react';
import { nodeGanttRows, ganttAxis } from './node-gantt.mjs';
import './node-gantt.css';

export function NodeGantt({ data, snap }) {
  const rows = nodeGanttRows(data, snap);
  const axis = ganttAxis(rows, snap.date);
  return <section className="node-gantt" aria-label="项目节点计划与实际对比">
    <div className="node-gantt-heading">
      <div><h3>项目节点 · 计划与实际</h3>
        <p>{snap.date} · 紫色为计划时间，青色为实际执行（斜纹表示仍在进行），红线为当前业务日</p></div>
      <div className="node-gantt-legend"><span><i className="planned" />计划</span><span><i className="actual" />实际</span><span><i className="today" />今日</span></div>
    </div>
    {(() => { const late = rows.filter(r => r.behind > 0 || r.overdueDays > 0); return <p className="node-gantt-summary">
      {late.length ? <>落后或超期的节点 <b>{late.length}</b> 个：{late.map(r => r.name).join('、')}</> : '没有落后或超期的节点'}</p>; })()}
    <div className="node-gantt-rows">
      {rows.map(row => {
        const planned = row.plannedStart && row.plannedFinish ? axis.bar(row.plannedStart, row.plannedFinish) : null;
        const actual = row.actualStart ? axis.bar(row.actualStart, row.actualEnd) : null;
        const counts = row.planned === null ? '未记录' : `应完成 ${row.planned} / 实际完成 ${row.completed} 项`;
        const delay = [row.overdueDays > 0 && `超期 ${row.overdueDays} 天`, row.behind > 0 && `落后 ${row.behind} 项`].filter(Boolean).join(' · ');
        return <div className={`node-gantt-row${delay ? ' is-late' : ''}`} key={row.id} data-node-id={row.id}
          aria-label={`${row.wbs} ${row.name}：${counts}${row.plannedStart ? `，计划 ${row.plannedStart} 至 ${row.plannedFinish}` : '，未排期'}${row.actualStart ? `，实际自 ${row.actualStart}${row.done ? ` 至 ${row.actualEnd} 完成` : '，进行中'}` : '，尚未开始实际执行'}`}>
          <div className="node-gantt-label">
            <small>{row.wbs}</small>
            <strong title={row.name}>{row.name}</strong>
            <span>{counts}</span>
            {delay && <em className="node-gantt-delay">{delay}</em>}
          </div>
          <div className="node-gantt-track">
            {planned && <i className="node-gantt-bar planned" style={{ left: `${planned.left}%`, width: `${planned.width}%` }} />}
            {actual && <i className={`node-gantt-bar actual${row.done ? '' : ' ongoing'}`} style={{ left: `${actual.left}%`, width: `${actual.width}%` }} />}
            <i className="node-gantt-today" style={{ left: `${axis.today}%` }} />
            {!row.plannedStart && <em className="node-gantt-note">未排期</em>}
          </div>
        </div>;
      })}
    </div>
    <div className="node-gantt-axis"><span aria-hidden="true" /><div><span>{axis.first}</span><span>{axis.last}</span></div></div>
    <p className="node-gantt-footnote">计划时间取自主计划的节点日期；实际时间取其下叶子任务的首个实际开始和最后完成。未完成的实际条延伸到当前业务日。</p>
  </section>;
}
