import React, { useEffect, useMemo, useRef, useState } from "react";
import { buildDailyPlanChartGroups, resolveDailyPlanChartView } from "./daily-plan-chart.mjs";
import { Btn } from "./ui.jsx";
import "./daily-plan-chart.css";

const PAGE_SIZE = 6;
const amount = value => value === null ? "—" : value.toLocaleString("zh-CN", { maximumFractionDigits: 6 });
const shortAmount = value => Math.abs(value) >= 100000
  ? value.toLocaleString("zh-CN", { notation: "compact", maximumFractionDigits: 2 }) : amount(value);

export function DailyPlanChart({ progress, archived = false, onOpen, view, onViewChange }) {
  const groups = useMemo(() => buildDailyPlanChartGroups(progress), [progress]);
  const [localView, setLocalView] = useState({});
  const currentView = view || localView;
  const changeView = onViewChange || setLocalView;
  const { group, unit, pages, page, rows } = resolveDailyPlanChartView(groups, currentView, progress?.date, PAGE_SIZE);
  const viewport = useRef(null);
  const [viewportWidth, setViewportWidth] = useState(600);
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const measure = () => setViewportWidth(Math.max(260, Math.floor(node.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [Boolean(group)]);
  useEffect(() => {
    if (viewport.current) viewport.current.scrollLeft = 0;
  }, [group?.key, unit?.key, page, progress?.date]);

  const left = unit ? Math.max(44, Math.min(90, Math.max(...unit.axis.ticks.map(value => shortAmount(value).length)) * 7 + 14)) : 44;
  const right = 18, top = 28, plotHeight = 188, svgHeight = 246;
  const width = Math.max(viewportWidth, left + right + rows.length * 132);
  const plotWidth = width - left - right;
  const columnWidth = plotWidth / Math.max(1, rows.length);
  const y = value => top + (unit.axis.max - value) / (unit.axis.max - unit.axis.min) * plotHeight;
  const describe = row => `${row.wbs} ${row.name}：计划${row.planned === null ? "未安排" : amount(row.planned) + row.unit}，实际${row.actual === null ? "未知" : amount(row.actual) + row.unit}`;
  const changeSelection = (taskType, unitKey, nextPage = 0) => changeView({ taskType, unit: unitKey, page: nextPage, date: progress?.date });
  const selectType = item => {
    const preferredUnit = item.units.find(part => part.rows.some(row => row.planned > 0)) || item.units[0];
    changeSelection(item.key, preferredUnit.key);
  };

  return <section className="daily-plan-chart" aria-label="计划与实际完成量对比">
    <div className="daily-plan-chart-heading">
      <div><h3>当日计划与实际完成量</h3><p>{archived ? "按归档时的任务类型比较日目标与实际净完成量" : "按任务类型比较日目标与实际净完成量"}</p></div>
      <div className="daily-plan-chart-legend"><span><i className="planned" />计划</span><span><i className="actual" />实际净完成</span></div>
    </div>
    {!progress ? <p className="daily-plan-chart-empty">此归档未保存当日计划与实际明细，保留原有数字摘要。</p>
      : !groups.length ? <p className="daily-plan-chart-empty">这一天尚无数量日计划或实际执行记录。可在「每日计划」安排日目标，再从原任务登记实际。</p>
        : <>
          <div className="daily-plan-chart-toolbar">
            <div className="daily-plan-chart-types" role="group" aria-label="选择任务类型">
              {groups.map(item => <button key={item.key} type="button" aria-pressed={item.key === group.key}
                title={item.path || item.label} onClick={() => selectType(item)}>
                <span>{item.displayLabel}</span><small>{item.rows.length} 项任务</small></button>)}
            </div>
            {group.units.length > 1 ? <label className="daily-plan-chart-unit-picker">
              <span>计量单位</span>
              <select aria-label="选择计量单位" value={unit.key} onChange={event => changeSelection(group.key, event.target.value)}>
                {group.units.map(item => <option key={item.key} value={item.key}>{item.unit || "未标注"} · {item.rows.length} 项任务</option>)}
              </select>
            </label> : <span>单位：{unit.unit || "未标注"} · 同单位使用同一刻度</span>}
          </div>
          <div className="daily-plan-chart-viewport" ref={viewport} tabIndex={width > viewportWidth ? 0 : undefined}
            aria-label="计划与实际柱状图，必要时可左右滚动">
            <div style={{ width }}>
              <svg width={width} height={svgHeight} viewBox={`0 0 ${width} ${svgHeight}`} role="img"
                aria-label={`${group.displayLabel}，单位${unit.unit || "未标注"}的计划实际对比。${rows.map(describe).join("；")}`}>
                {unit.axis.ticks.map(tick => <g key={tick}>
                  <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} className={tick === 0 ? "daily-column-zero" : "daily-column-grid"} />
                  <text x={left - 10} y={y(tick) + 4} textAnchor="end" className="daily-column-tick">{shortAmount(tick)}</text>
                </g>)}
                {rows.map((row, index) => {
                  const center = left + columnWidth * (index + .5);
                  const barWidth = Math.max(22, Math.min(42, columnWidth * .23));
                  const gap = 10;
                  return <g key={row.taskId} data-task-id={row.taskId}>
                    {[["planned", row.planned, center - gap / 2 - barWidth], ["actual", row.actual, center + gap / 2]].map(([kind, value, x]) => {
                      const baseline = y(0);
                      const negative = value !== null && value < 0;
                      const height = value === null ? 0 : Math.abs(y(value) - baseline);
                      const topY = value === null ? baseline : Math.min(y(value), baseline);
                      const textY = value === null ? baseline - 8 : negative ? y(value) + 16 : y(value) - 8;
                      const text = value === null ? kind === "planned" ? "未安排" : progress.isFuture ? "待执行" : "待核对" : shortAmount(value);
                      return <g key={kind} data-series={kind} data-value={value === null ? "unknown" : value}>
                        {value !== null && <rect x={x} y={topY} width={barWidth} height={height}
                          className={`daily-column-bar ${kind}${negative ? " negative" : ""}`} />}
                        {value === 0 && <line x1={x} x2={x + barWidth} y1={baseline} y2={baseline} className={`daily-column-zero-value ${kind}`} />}
                        <text x={x + barWidth / 2} y={textY} textAnchor="middle"
                          className={`daily-column-value${value === null ? " unknown" : ""}${negative ? " negative" : ""}`}>{text}</text>
                      </g>;
                    })}
                  </g>;
                })}
              </svg>
              <div className="daily-plan-chart-labels" style={{ marginLeft: left, marginRight: right, gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
                {rows.map(row => <div key={row.taskId} className="daily-plan-chart-task">
                  <small>{[row.typeLabel, row.wbs].filter(Boolean).join(" · ") || "任务"}</small>
                  {onOpen && !archived ? <button type="button" title={row.name} onClick={() => onOpen({ route: "plan", selection: { taskId: row.taskId } })}>{row.name}</button> : <strong title={row.name}>{row.name}</strong>}
                  <span>计划 {row.planned === null ? "未安排" : amount(row.planned) + " " + row.unit}</span>
                  <span>实际 {row.actual === null ? "待确认" : amount(row.actual) + " " + row.unit}</span>
                  <b>{row.planned > 0 && row.actual !== null ? `达成 ${Number((row.actual / row.planned * 100).toFixed(1))}%` : row.status}</b>
                  {row.actualError && <em>{row.actualError}</em>}
                </div>)}
              </div>
            </div>
          </div>
          <div className="daily-plan-chart-footer">
            <p>{progress.version === "daily-plan-comparison.v1" ? "此历史归档未记录任务类型，按原计量单位查看。" : "同类型任务按各自计量单位比较。"}负数表示当日净撤销或更正；未安排日目标的任务保留实际量。</p>
            {pages > 1 && <div className="actions"><span>{page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, unit.rows.length)} / {unit.rows.length} 项</span>
              <Btn small disabled={!page} onClick={() => changeSelection(group.key, unit.key, page - 1)}>上一组</Btn>
              <Btn small disabled={page === pages - 1} onClick={() => changeSelection(group.key, unit.key, page + 1)}>下一组</Btn>
            </div>}
            {width > viewportWidth + 1 && <small>左右滑动图表可查看本组任务</small>}
          </div>
        </>}
  </section>;
}
