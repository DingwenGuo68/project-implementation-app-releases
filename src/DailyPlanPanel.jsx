import React, { useMemo, useState } from "react";
import { useApp } from "./store.jsx";
import { leafTasks } from "./domain.mjs";
import { isDeployment } from "./deployment.mjs";
import { comparePlanWbs } from "./project-config.mjs";
import { addGanttDays } from "./gantt-view.mjs";
import { dailyPlanProgress } from "./daily-plan-progress.mjs";
import { DailyPlanChart } from "./DailyPlanChart.jsx";
import { Btn, Field, Tag } from "./ui.jsx";
import "./daily-plan.css";

const displayQuantity = value => value === null ? "—" : value.toLocaleString("zh-CN", { maximumFractionDigits: 6 });

function PlanComparison({ row }) {
  return <div className="daily-plan-figures" aria-label={`${row.name}的当日计划与净完成`}>
    <div><span>当日计划</span><b>{displayQuantity(row.planned)} {row.planned !== null && row.unit}</b></div>
    <div className={row.actual < 0 ? "daily-plan-negative" : undefined}><span>{row.actual < 0 ? "实际净更正" : "实际净完成"}</span><b>{displayQuantity(row.actual)} {row.actual !== null && row.unit}</b></div>
  </div>;
}

export function DailyPlanPanel({ date, onDateChange, onOpen, chartView, onChartViewChange }) {
  const { data, today, role } = useApp();
  const [selectedTaskId, setSelectedTaskId] = useState("");
  const progress = useMemo(() => dailyPlanProgress(data, date), [data, date]);
  const tasks = useMemo(() => leafTasks(data).filter(task => task.measure === "数量").sort(comparePlanWbs), [data]);
  const selectedTask = tasks.find(task => task.task_id === selectedTaskId);
  const selectedRow = progress.rows.find(row => row.taskId === selectedTaskId);
  const readOnly = role === "项目总监";
  const tomorrow = addGanttDays(today, 1);
  const { planned, achieved, pending, unplanned } = progress.summary;
  const completionRatio = planned > 0 && !progress.isFuture ? achieved / planned : null;
  const percentage = ratio => `${(ratio * 100).toLocaleString("zh-CN", { maximumFractionDigits: 1 })}%`;

  function openPlan(task) {
    onOpen({
      route: isDeployment(task) ? "devices" : "tests",
      selection: {
        taskId: task.task_id,
        tab: isDeployment(task) ? "deployment" : "每日计划",
        ...(isDeployment(task) ? { detailView: "每日计划" } : {}),
        planDate: date,
        planEntry: true,
      },
    });
  }

  function openExecution(task) {
    onOpen({
      route: isDeployment(task) ? "devices" : "tests",
      selection: {
        taskId: task.task_id,
        tab: isDeployment(task) ? "deployment" : "测试与用例",
        ...(isDeployment(task) ? { detailView: "完成明细" } : {}),
      },
    });
  }

  return <section className="daily-plan-panel" aria-label="每日计划与执行">
    <div className="daily-plan-toolbar">
      <Field label="计划日期">
        <input type="date" aria-label="计划日期" value={date} onChange={event => {
          if (event.target.value) onDateChange(event.target.value);
        }} />
      </Field>
      <Btn small aria-pressed={date === today} onClick={() => onDateChange(today)}>今天</Btn>
      <Btn small aria-pressed={date === tomorrow} onClick={() => onDateChange(tomorrow)}>明天</Btn>
    </div>
    <div className="daily-plan-heading">
      <div>
        <h2>任务计划与实际</h2>
        <p className="muted">每项任务按自身单位对照，当日净完成包含撤销和更正。</p>
      </div>
      <span className="muted">{progress.rows.length} 项任务</span>
    </div>
    <section className="daily-plan-summary" aria-label="当天计划达成概览">
      <div className="daily-plan-summary-heading">
        <h3>已达成日目标的任务占比</h3>
        <strong>{progress.isFuture && planned > 0 ? "待执行" : completionRatio === null ? "—" : percentage(completionRatio)}</strong>
      </div>
      <div className="daily-plan-summary-counts">
        <span>可统计日目标 <b>{planned}</b> 项</span>
        {progress.isFuture ? <span>待执行 <b>{planned}</b> 项</span> : <>
          <span>已达成 <b>{achieved}</b> 项</span>
          <span>未达成 <b>{pending}</b> 项</span>
        </>}
        <span>有实际、未设日目标 <b>{unplanned}</b> 项</span>
      </div>
      {planned > 0 ? <>
        <div className="daily-plan-summary-track" aria-hidden="true">
          <i style={{ width: `${(completionRatio || 0) * 100}%` }} />
        </div>
        <p>{progress.isFuture ? "所选日期尚未到执行日。" : "按当前可执行、数据有效且日目标大于 0 的任务数计算；历史与待核对记录在下方单独展示。"}</p>
      </> : <p>当前没有可纳入达成统计的日目标，历史与待核对记录见下方明细。</p>}
    </section>
    <DailyPlanChart progress={progress} onOpen={onOpen} view={chartView} onViewChange={onChartViewChange} />
    {progress.rows.length ? <div className="daily-plan-list">
      {progress.rows.map(row => <article className="daily-plan-row" key={row.taskId}>
        <div className="daily-plan-task">
          <h3>{row.wbs && <span>{row.wbs} </span>}{row.name}</h3>
          <p>{row.ownerName || "待分配"}{row.scope && ` · ${row.scope}`}</p>
          <Tag tone={row.readOnly ? "gray" : row.status === "已达成" ? "teal" : undefined}>{row.status}</Tag>
          {row.status === "历史记录" && <small>历史任务记录</small>}
        </div>
        <div>
          <PlanComparison row={row} />
          {row.actualError && <p className="daily-plan-error">{row.actualError}</p>}
        </div>
        <div className="daily-plan-result">
          <span>当日达成率</span>
          <strong className={row.ratio < 0 ? "daily-plan-negative" : undefined}>
            {row.ratio === null ? "—" : percentage(row.ratio)}
          </strong>
        </div>
        <div className="daily-plan-actions">
          <Btn small disabled={readOnly || row.readOnly || !row.task} onClick={() => openPlan(row.task)}>
            {row.plan ? "调整计划" : "安排计划"}
          </Btn>
          <Btn small disabled={readOnly || row.readOnly || !row.task} onClick={() => openExecution(row.task)}>去登记执行</Btn>
          <Btn small disabled={!row.task} onClick={() => onOpen({ route: "plan", selection: { taskId: row.taskId } })}>查看主计划</Btn>
        </div>
      </article>)}
    </div> : <p className="daily-plan-empty">这一天尚无日计划或执行记录，可在下方选择任务安排。</p>}
    <div className="daily-plan-arrange">
      <Field label="选择数量任务">
        <select aria-label="选择数量任务" value={selectedTaskId} disabled={readOnly} onChange={event => setSelectedTaskId(event.target.value)}>
          <option value="">请选择任务</option>
          {tasks.map(task => <option key={task.task_id} value={task.task_id}
            disabled={progress.rows.some(row => row.taskId === task.task_id && row.readOnly)}>
            {task.wbs} {task.name} · {task.owner_name || "待分配"}
          </option>)}
        </select>
      </Field>
      <Btn primary disabled={readOnly || !selectedTask || selectedRow?.readOnly} onClick={() => openPlan(selectedTask)}>安排 / 调整计划</Btn>
      {!tasks.length && <p className="muted">请先在主计划中设置数量任务的目标、单位和排期。</p>}
    </div>
    <details className="daily-plan-help">
      <summary>每日计划怎么用</summary>
      <ol>
        <li>在主计划中准备数量任务，核对目标总量、单位、负责人和排期。</li>
        <li>选择今天或明天，点击「安排计划」，填写该任务当天计划完成的数量。</li>
        <li>点击「去登记执行」，在部署或测试页面记录实际情况并确认完成量。实际执行日期默认项目业务日。</li>
        <li>回到这里查看计划与净完成，在「日报概览」检查当天工作记录并归档。</li>
      </ol>
      <p>普通任务和百分比任务在主计划中维护。人工补充的「下一步计划」保存为文字，需要安排数量时在这里填写日计划。</p>
      <p>日计划可补充和调整，历史日期按当前登记的数据展示。已归档日报保留归档时的数字。数量日计划用于分配每天的工作量，主计划排期须在主计划中单独调整。</p>
    </details>
  </section>;
}
