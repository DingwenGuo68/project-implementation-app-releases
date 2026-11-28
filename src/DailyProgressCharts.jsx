import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DailyPlanChart } from './DailyPlanChart.jsx';
import { NodeGantt } from './NodeGantt.jsx';
import { TaskProgress } from './TaskProgress.jsx';
import { buildDailyCumulativeGroups, resolveDailyCumulativeView } from './daily-cumulative-progress.mjs';
import { Btn } from './ui.jsx';
import './daily-progress-charts.css';

const MODES = [
  ['daily', '当日完成量'], ['nodes', '项目节点'], ['tests', '测试进展'], ['deployments', '设备部署'],
];
const LIVE_MODES = [['tasks', '任务进度'], ['nodes', '项目节点'], ['daily', '当日完成量']];
const TITLES = {
  nodes: '项目节点 · 累计计划与实际',
  tests: '测试进展 · 总目标与累计完成',
  deployments: '设备部署 · 总目标与累计完成',
};
const amount = value => value === null || value === undefined ? '未记录'
  : value.toLocaleString('zh-CN', { maximumFractionDigits: 6 });
const shortAmount = value => Math.abs(value) >= 100000
  ? value.toLocaleString('zh-CN', { notation: 'compact', maximumFractionDigits: 2 }) : amount(value);
const count = value => typeof value === 'number' && Number.isFinite(value) ? `${amount(value)} 项` : '未记录';

function ProductionVerification({ snap, archived, onOpen }) {
  return <div className="daily-production-summary" aria-label="测试异常与生产发布验证">
    <h4>测试异常与生产发布验证</h4>
    <div className="daily-production-counts">
      <span>常规用例最近失败 <b>{count(snap.failed)}</b></span>
      {snap.productionVerification && <>
        <span>生产验证失败 <b>{count(snap.productionVerification.failed)}</b></span>
        <span>生产待验证 <b>{count(snap.productionVerification.pending)}</b></span>
      </>}
      {!archived && onOpen && <Btn small onClick={() => onOpen({ route: 'tests', selection: { tab: '发布与验证' } })}>查看发布与验证</Btn>}
    </div>
    {!snap.productionVerification && <p>此版本未记录生产验证统计。</p>}
    <p>生产验证按发布对象当前批次统计，常规用例完成量独立统计。</p>
  </div>;
}

function CumulativeProgressChart({ snap, kind, labels, confirmedTasks, archived, onOpen, view, onViewChange }) {
  const groups = useMemo(() => buildDailyCumulativeGroups(snap, kind, labels, confirmedTasks),
    [snap, kind, labels, confirmedTasks]);
  const { group, page, pages, rows } = resolveDailyCumulativeView(groups, view, snap.date);
  const viewport = useRef(null);
  const [viewportWidth, setViewportWidth] = useState(600);
  useEffect(() => {
    if (!viewport.current) return;
    const node = viewport.current;
    const measure = () => setViewportWidth(Math.max(260, Math.floor(node.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [kind, Boolean(group)]);
  useEffect(() => {
    if (viewport.current) viewport.current.scrollLeft = 0;
  }, [kind, group?.key, page, snap.date]);
  const select = (unit, nextPage = 0) => onViewChange({ unit, page: nextPage, date: snap.date });
  const plannedLabel = kind === 'nodes' ? '截至当日应完成' : '计划总量';
  const actualLabel = kind === 'nodes' ? '累计有效完成' : '累计确认';
  const left = group ? Math.max(44, Math.min(90, Math.max(...group.axis.ticks.map(value => shortAmount(value).length)) * 7 + 14)) : 44;
  const right = 18, top = 28, plotHeight = 184, svgHeight = 240;
  const width = Math.max(viewportWidth, left + right + rows.length * 144);
  const columnWidth = (width - left - right) / Math.max(1, rows.length);
  const y = value => top + (group.axis.max - value) / (group.axis.max - group.axis.min) * plotHeight;
  const description = row => `${row.label}：${plannedLabel}${amount(row.planned)}${row.unit}，${actualLabel}${amount(row.actual)}${row.unit}`;
  return <section className="daily-plan-chart daily-cumulative-chart" data-progress-kind={kind} aria-label={TITLES[kind]}>
    <div className="daily-plan-chart-heading">
      <div><h3>{TITLES[kind]}</h3><p>{snap.date} · {archived ? '归档时的累计进度' : '截至当前业务日的累计进度'}{kind === 'nodes' ? '，单位为叶子任务数' : '，按各任务的计量单位比较'}</p></div>
      <div className="daily-plan-chart-legend"><span><i className="planned"/>{plannedLabel}</span><span><i className="actual"/>{actualLabel}</span></div>
    </div>
    {!groups.length ? <p className="daily-plan-chart-empty">{archived ? Array.isArray(snap[kind]) ? '归档时暂无' : '此归档未保存' : '当前暂无'}{kind === 'nodes' ? '项目节点' : kind === 'tests' ? '测试任务' : '设备部署'}进度。</p>
      : <>
        <div className="daily-plan-chart-toolbar">
          <span>{kind === 'nodes' ? '累计任务数' : '总目标与累计确认量'} · 共 {groups.reduce((sum, item) => sum + item.rows.length, 0)} {kind === 'nodes' ? '个节点' : '项任务'}</span>
          {groups.length > 1 ? <label className="daily-plan-chart-unit-picker"><span>计量单位</span>
            <select aria-label="累计进度计量单位" value={group.key} onChange={event => select(event.target.value)}>
              {groups.map(item => <option key={item.key} value={item.key}>{item.unit || '未标注'} · {item.rows.length} 项任务</option>)}
            </select>
          </label> : <span>单位：{group.unit || '未标注'} · 同单位使用同一刻度</span>}
        </div>
        <div className="daily-plan-chart-viewport" ref={viewport} tabIndex={width > viewportWidth ? 0 : undefined}
          aria-label="累计进度柱状图，必要时可左右滚动">
          <div style={{ width }}>
            <svg width={width} height={svgHeight} viewBox={`0 0 ${width} ${svgHeight}`} role="img"
              aria-label={`${TITLES[kind]}，单位${group.unit || '未标注'}。${rows.map(description).join('；')}`}>
              {group.axis.ticks.map(tick => <g key={tick}>
                <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} className={tick === 0 ? 'daily-column-zero' : 'daily-column-grid'}/>
                <text x={left - 10} y={y(tick) + 4} textAnchor="end" className="daily-column-tick">{shortAmount(tick)}</text>
              </g>)}
              {rows.map((row, index) => {
                const center = left + columnWidth * (index + .5);
                const barWidth = Math.max(22, Math.min(42, columnWidth * .23));
                const gap = 10;
                return <g key={row.key} data-task-id={kind !== 'nodes' ? row.taskId : undefined}
                  data-node-id={kind === 'nodes' ? row.taskId || row.key : undefined}>
                  {[['planned', row.planned, center - gap / 2 - barWidth], ['actual', row.actual, center + gap / 2]].map(([series, value, x]) => {
                    const baseline = y(0), negative = value !== null && value < 0;
                    const height = value === null ? 0 : Math.abs(y(value) - baseline);
                    const textY = value === null ? baseline - 8 : negative ? y(value) + 16 : y(value) - 8;
                    return <g key={series} data-series={series} data-value={value === null ? 'unknown' : value}>
                      {value !== null && <rect x={x} y={Math.min(y(value), baseline)} width={barWidth} height={height}
                        className={`daily-column-bar ${series}${negative ? ' negative' : ''}`}/>}
                      {value === 0 && <line x1={x} x2={x + barWidth} y1={baseline} y2={baseline} className={`daily-column-zero-value ${series}`}/>}
                      <text x={x + barWidth / 2} y={textY} textAnchor="middle" className={`daily-column-value${value === null ? ' unknown' : ''}${negative ? ' negative' : ''}`}>{value === null ? '未记录' : shortAmount(value)}</text>
                    </g>;
                  })}
                </g>;
              })}
            </svg>
            <div className="daily-plan-chart-labels" style={{ marginLeft: left, marginRight: right, gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
              {rows.map(row => <div key={row.key} className="daily-plan-chart-task">
                {onOpen && !archived && row.taskId ? <button type="button" title={row.label} onClick={() => onOpen({ route: 'plan', selection: { taskId: row.taskId } })}>{row.label}</button> : <strong title={row.label}>{row.label}</strong>}
                {row.scope && <small title={row.scope}>{row.scope}</small>}
                <span>{plannedLabel} {amount(row.planned)} {row.unit}</span>
                <span>{actualLabel} {amount(row.actual)} {row.unit}</span>
                {row.auxLabel && <span className="daily-cumulative-aux">{row.auxLabel} {amount(row.auxValue)} {row.unit}</span>}
                {kind !== 'nodes' && row.planned > 0 && row.actual !== null && <b>累计完成 {Number((row.actual / row.planned * 100).toFixed(1))}%</b>}
                {row.blocked > 0 && <em>受阻 {amount(row.blocked)} 项任务</em>}
              </div>)}
            </div>
          </div>
        </div>
        <div className="daily-plan-chart-footer">
          <p>{kind === 'nodes'
            ? '按累计有效叶子任务数比较；数量任务按一项计入，待复核任务不计入有效完成。'
            : '总目标与累计确认量按相同单位比较；当日增量请切换到“当日完成量”查看。'}</p>
          {pages > 1 && <div className="actions" aria-label="累计进度分页">
            <span>第 {page + 1} / {pages} 组 · 本单位共 {group.rows.length} {kind === 'nodes' ? '个节点' : '项任务'}</span>
            <Btn small disabled={page === 0} onClick={() => select(group.key, page - 1)}>上一组</Btn>
            <Btn small disabled={page === pages - 1} onClick={() => select(group.key, page + 1)}>下一组</Btn>
          </div>}
          {width > viewportWidth + 1 && <small>左右滑动图表可查看本组内容</small>}
        </div>
      </>}
    {kind === 'tests' && <ProductionVerification snap={snap} archived={archived} onOpen={onOpen}/>}
  </section>;
}

export function DailyProgressCharts({ snap, labels, confirmedTasks, comparison, archived = false, onOpen,
  chartView, onChartViewChange, view = {}, onViewChange, data }) {
  // Live report: one merged task-progress view (deployment + tests) replaces the separate cumulative tabs.
  const live = Boolean(data) && !archived;
  const modes = live ? LIVE_MODES : MODES;
  const mode = modes.some(([key]) => key === view.mode) ? view.mode : modes[0][0];
  return <div className="daily-progress-charts">
    <div className="daily-progress-views" role="group" aria-label="进展图表视图">
      {modes.map(([key, label]) => <Btn key={key} small aria-pressed={mode === key}
        onClick={() => onViewChange({ ...view, mode: key })}>{label}</Btn>)}
    </div>
    {mode === 'tasks' && live ? <>
        <TaskProgress data={data} day={snap.date} onOpen={onOpen}/>
        <ProductionVerification snap={snap} archived={archived} onOpen={onOpen}/>
      </>
      : mode === 'daily' ? <DailyPlanChart progress={comparison} archived={archived} onOpen={onOpen}
      view={chartView} onViewChange={onChartViewChange}/>
      : mode === 'nodes' && live ? <NodeGantt data={data} snap={snap}/>
      : <CumulativeProgressChart snap={snap} kind={mode} labels={labels} confirmedTasks={confirmedTasks} archived={archived}
        onOpen={onOpen} view={view[mode] || {}} onViewChange={next => onViewChange({ ...view, [mode]: next })}/>}
  </div>;
}
