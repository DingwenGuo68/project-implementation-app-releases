import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";
import { useApp } from "./store.jsx";
import { uid } from "./data.mjs";
import { snapshot, assertDailyArchiveSize, completedTaskList, dailyTaskLabels, metricIds } from "./domain.mjs";
import { DailyKpis } from "./DailyKpis.jsx";
import { taskProgressRows, delayedTaskIds } from "./task-progress.mjs";
import { dailyReferences, groupDailyImplementation } from "./daily-references.mjs";
import { dailyWorkComposition, compositionFromCounts } from "./daily-work-summary.mjs";
import { dailyPlanProgress } from "./daily-plan-progress.mjs";
import { DailyWorkSummary } from "./DailyWorkSummary.jsx";
import { DailyPlanPanel } from "./DailyPlanPanel.jsx";
import { DailyPlanChart } from "./DailyPlanChart.jsx";
import { DailyProgressCharts } from "./DailyProgressCharts.jsx";
import { archiveDailyPlanComparison, readArchivedDailyPlanComparison } from "./daily-plan-archive.mjs";
import { dailyNextWork, readArchivedDailyNextWork } from "./daily-next-work.mjs";
import { DailyNextWork } from "./DailyNextWork.jsx";
import { dailyIssueFocus, readArchivedDailyIssueFocus } from "./daily-issue-focus.mjs";
import { DailyIssueFocus } from "./DailyIssueFocus.jsx";
import { dailyOperations, readArchivedDailyOperations } from "./daily-operations.mjs";
import { DailyExecutiveSummary, DailyDeviationFocus, DailyRectificationProgress } from "./DailyOperations.jsx";
import { DailyRectificationEditor } from "./DailyRectificationEditor.jsx";
import { validDate } from '../data-model/engineering/rules.mjs';
import { EditForm, newDefaults } from "./forms.jsx";
import {
  Btn,
  AddBtn,
  Tabs,
  Table,
  Select,
  Modal,
  Field,
  Notice,
  Download,
} from "./ui.jsx";

import "./daily-report.css";

const referenceSections = [
  ["implementation", "实施"],
  ["issues", "问题"],
  ["verification", "验证"],
];

function DailyActivity({ date, comparison, chartView, onChartViewChange, showComparison = true, completed, references, notes, onAdd, onEdit, onOpen, onPlan, expanded, onToggle }) {
  const dated = validDate(date);
  const prefix = useId();
  const targets = useRef({});
  const controls = Object.fromEntries([...referenceSections.map(([key]) => key), "supplements"].map(key => [key, `${prefix}-${key}`]));
  const composition = useMemo(() => dailyWorkComposition(references, notes), [references, notes]);
  const reveal = key => {
    if (key !== "supplements") onToggle(key, true);
    requestAnimationFrame(() => {
      const target = targets.current[key];
      target?.scrollIntoView({ block: "center", behavior: "auto" });
      (target?.querySelector("summary") || target)?.focus({ preventScroll: true });
    });
  };
  return <section className="daily-activity" aria-label="当日记录">
    <div className="section-heading">
      <div>
        <h2>{dated ? "当天做了哪些工作" : "日期待补的人工记录"}</h2>
        <p className="muted">{dated ? "自动引用所选业务日的实施执行、问题活动和验证结果。" : "打开记录补全日期后，会按对应业务日汇总到日报。"}</p>
      </div>
      <div className="actions">
        {onPlan && <Btn onClick={onPlan}>查看当日日计划</Btn>}
        {onAdd && <AddBtn onClick={onAdd}>添加人工补充</AddBtn>}
      </div>
    </div>
    {dated && showComparison && <DailyPlanChart progress={comparison} onOpen={onOpen} view={chartView} onViewChange={onChartViewChange} />}
    {dated && <DailyWorkSummary composition={composition} onSelect={reveal} controls={controls} />}
    {dated && referenceSections.map(([key, label]) => (
      <details key={key} id={controls[key]} ref={node => { targets.current[key] = node; }} className="daily-reference" open={expanded.includes(key)}
        onToggle={event => onToggle(key, event.currentTarget.open)}>
        <summary>{label} <span className="muted">{references[key].length} {key === "implementation" ? "项任务" : "项"}</span></summary>
        {references[key].length ? <ul>
          {references[key].map(row => <li key={row.id}>
            <button type="button" className="trace-link" onClick={() => onOpen(row)}>{row.title}</button>
            {(row.details || [row.detail]).map((detail, index) => <small className="muted" key={index}>{detail}</small>)}
            {row.note && <p>{row.note}</p>}
          </li>)}
        </ul> : <p className="muted">当日暂无{label}记录</p>}
      </details>
    ))}
    {dated && <CompletedTasks tasks={completed} onOpen={onOpen}/>}
    <h3 id={controls.supplements} ref={node => { targets.current.supplements = node; }} tabIndex={-1}>人工补充</h3>
    <Table
      rows={notes}
      onRow={onEdit}
      empty={<p className="muted">暂无人工补充</p>}
      columns={[
        { key: "owner", label: "填写人" },
        { key: "work_note", label: "补充记录" },
        { key: "today_actual", label: "实际情况" },
        { key: "next_plan", label: "下一步计划" },
        { key: "coordination", label: "需要协调" },
      ]}
    />
  </section>;
}

function CompletedTasks({ tasks, onOpen }) {
  return <section className="daily-confirmed">
    <h2>当天确认完成的任务 · {tasks.length} 项</h2>
    {tasks.length ? <ul>{tasks.map(task => <li key={task.task_id}>{onOpen
      ? <button className="trace-link" type="button" onClick={() => onOpen({ route:"plan", selection:{ taskId:task.task_id } })}>{task.wbs} {task.name}{task.area && " · " + task.area}</button>
      : <span>{task.wbs} {task.name}{task.area && " · " + task.area}</span>}</li>)}</ul>
      : <p className="muted">当天没有整项任务确认完成。</p>}
    <p className="section-footnote">按整项任务的实际完成日期计数。逐台登记、工作进展和验证结果见当天工作。</p>
  </section>;
}

export function Daily() {
  const { today, timezone, data, commit, navigate, role, selection } = useApp();
  const restore = selection?.dailyView;
  const activityDateControl = useRef(null);
  const overviewRecordsControl = useRef(null);
  const [tab, setTab] = useState(restore?.tab || "日报概览"),
    [selected, setSelected] = useState(() => restore?.selected ||
      (data.daily_operations_demo?.day !== today && data.reports.some(r => r.id === data.daily_operations_demo?.archiveReportId)
        ? data.daily_operations_demo.archiveReportId : "live")),
    [edit, setEdit] = useState(null),
    [recordDate, setRecordDate] = useState(restore?.recordDate || ""),
    [planDate, setPlanDate] = useState(restore?.planDate || today),
    [chartView, setChartView] = useState(restore?.chartView || {}),
    [progressView, setProgressView] = useState(restore?.progressView || {}),
    [issueView, setIssueView] = useState(restore?.issueView || { filter: "all", dimension: "status" }),
    [nextView, setNextView] = useState(restore?.nextView || {}),
    [rectificationView, setRectificationView] = useState(restore?.rectificationView || {}),
    [configureRectification, setConfigureRectification] = useState(false),
    [supporting, setSupporting] = useState(restore?.supporting || []),
    [expanded, setExpanded] = useState(restore?.expanded || []),
    [archive, setArchive] = useState(""),
    [reason, setReason] = useState(""),
    [error, setError] = useState("");
  const liveIds = useMemo(() => metricIds(data, today), [data, today]);
  const liveDelayed = useMemo(() => delayedTaskIds(taskProgressRows(data, today)), [data, today]);
  const live = useMemo(() => snapshot(data), [data, today]),
    report =
      selected === "live" ? null : data.reports.find((r) => r.id === selected),
    snap = report?.payload || live,
    m = snap.metrics;
  const onActivityTab = tab === "实施与协调记录";
  const onPlanTab = tab === "每日计划";
  const activityDate = onActivityTab ? recordDate || today : today;
  const completed = useMemo(() => validDate(activityDate) ? completedTaskList(data, activityDate) : [], [data, activityDate]);
  const liveLabels = useMemo(() => dailyTaskLabels(data, live, completedTaskList(data, live.date)), [data, live]);
  const taskLabels = report ? report.taskLabels : liveLabels;
  const references = useMemo(() => dailyReferences(data, activityDate), [data, activityDate]);
  const implementation = useMemo(() => groupDailyImplementation(data, references.implementation, activityDate),
    [data, references, activityDate]);
  const liveComparison = useMemo(() => archiveDailyPlanComparison(data, today), [data, today]);
  const activityComparison = useMemo(() => !validDate(activityDate) ? null : activityDate === today ? liveComparison : archiveDailyPlanComparison(data, activityDate), [data, activityDate, today, liveComparison]);
  const liveNextWork = useMemo(() => dailyNextWork(data, today), [data, today]);
  const liveIssues = useMemo(() => dailyIssueFocus(data, today), [data, today]);
  const liveOperations = useMemo(() => dailyOperations(data, today, { snapshot: live }), [data, today, live]);
  const reportSections = {
    dailyPlanComparison: report ? readArchivedDailyPlanComparison(report) : liveComparison,
    dailyNextWork: report ? readArchivedDailyNextWork(report) : liveNextWork,
    dailyIssues: report ? readArchivedDailyIssueFocus(report) : liveIssues,
    dailyOperations: report ? readArchivedDailyOperations(report) : liveOperations,
  };
  useEffect(() => {
    if (!restore) return;
    const frame = requestAnimationFrame(() => window.scrollTo(0, restore.scroll || 0));
    return () => cancelAnimationFrame(frame);
  }, [restore]);
  const toggle = (key, open) => setExpanded(previous => open
    ? previous.includes(key) ? previous : [...previous, key]
    : previous.includes(key) ? previous.filter(value => value !== key) : previous);
  const openSource = row => navigate(row.route, { ...row.selection,
    dailyReturn: { tab, selected, recordDate, planDate, chartView, progressView, issueView, nextView, rectificationView, supporting, expanded, scroll: window.scrollY } });
  const toggleSupporting = (key, open) => setSupporting(previous => open
    ? previous.includes(key) ? previous : [...previous, key]
    : previous.filter(item => item !== key));
  const openActivity = () => {
    setRecordDate(snap.date);
    setTab("实施与协调记录");
    requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      activityDateControl.current?.focus({ preventScroll: true });
    });
  };
  const returnToOverview = () => {
    setTab("日报概览");
    requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      overviewRecordsControl.current?.focus({ preventScroll: true });
    });
  };
  const undatedRecords = data.daily_records.filter(r => !validDate(r.date));
  const notes = activityDate === "undated" ? undatedRecords : data.daily_records.filter(r => r.date === activityDate);
  const showActivity = onActivityTab || !report;
  const activityExport = {
    date: activityDate, timezone, references,
    ...(validDate(activityDate) && { composition: dailyWorkComposition({ ...references, implementation }, notes) }),
    confirmedTasks: completed,
    supplements: notes.map(({ owner, work_note, today_actual, next_plan, coordination }) => ({
      owner, work_note, today_actual, next_plan, coordination,
    })),
  };
  const activity = <DailyActivity date={activityDate} comparison={activityComparison} showComparison={onActivityTab}
    chartView={chartView} onChartViewChange={setChartView} completed={completed} references={{ ...references, implementation }} notes={notes}
    expanded={expanded} onToggle={toggle} onOpen={openSource}
    onPlan={validDate(activityDate) ? () => { setPlanDate(activityDate); setTab("每日计划"); } : undefined}
    onEdit={role === "项目总监" ? undefined : r => setEdit(r)}
    onAdd={role === "项目总监" ? undefined : () => {
      setEdit({ ...newDefaults.daily_records, date: validDate(activityDate) ? activityDate : today });
    }} />;
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>项目日报</h1>
          <p>{data.project.name} · 当前项目业务日 {today} · {timezone}</p>
        </div>
        <div className="actions">
          {onPlanTab ? <Download data={{ timezone, ...dailyPlanProgress(data, planDate) }} name={`每日计划_${planDate}.json`}>导出每日计划</Download> : showActivity ? <Download
            data={onActivityTab ? { ...activityExport, dailyPlanComparison: activityComparison } : { ...snap, taskLabels, activity: activityExport, ...reportSections }}
            name={`项目日报_${activityDate}.json`}>
            导出{onActivityTab ? "当日记录" : "日报"}
          </Download> : <Download data={{ ...snap, taskLabels, confirmedTasks: report?.confirmedTasks, ...reportSections }} name={`项目日报_${snap.date}_归档.json`}>
            导出归档日报
          </Download>}
          {!onPlanTab && <Btn
            primary
            disabled={role === "项目总监"}
            onClick={() => {
              setReason("");
              setError("");
              setArchive(today);
            }}
          >
            归档当日日报
          </Btn>}
        </div>
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        items={["日报概览", "每日计划", "实施与协调记录", "归档记录"]}
      />
      {data.daily_operations_demo && <Notice>
        当前为独立合成演示，展示 {data.daily_operations_demo.day} 的推进、整改与卡点；不代表客户实际进度。可在左上角项目选择中切回完整计划与附件问题。
      </Notice>}
      {!onActivityTab && !onPlanTab && <div className="daily-toolbar">
        <CalendarDays size={18} />
        <strong>{report ? "归档业务日" : "预览业务日"} {snap.date}</strong>
        <span className="tag teal">
          {report ? `已归档 · 第 ${report.revision} 版` : "当前数字预览"}
        </span>
        <span className="spacer" />
        <Select label="查看" value={selected} onChange={id => {
          setSelected(id);
          setRecordDate(data.reports.find(r => r.id === id)?.date || "");
          setChartView({});
          setProgressView({});
          setNextView({});
          setRectificationView({});
          setIssueView({ filter: "all", dimension: "status" });
        }}>
          <option value="live">当前业务日预览</option>
          {data.reports.map((r) => (
            <option key={r.id} value={r.id}>
              {r.date} · 归档第 {r.revision} 版
            </option>
          ))}
        </Select>
      </div>}
      {onPlanTab ? <DailyPlanPanel date={planDate} onDateChange={setPlanDate} onOpen={openSource} chartView={chartView} onChartViewChange={setChartView} /> : tab === "归档记录" ? (
        <>
          <Table
            rows={data.reports}
            onRow={(r) => {
              setSelected(r.id);
              setRecordDate(r.date);
              setChartView({});
              setProgressView({});
              setNextView({});
              setRectificationView({});
              setIssueView({ filter: "all", dimension: "status" });
              setTab("日报概览");
            }}
            columns={[
              { key: "date", label: "日期" },
              { label: "归档版本", render: (r) => "第 " + r.revision + " 版" },
              { label: "当天确认完成", render: r => r.payload.version === "demo.metrics.v2" ? r.payload.metrics.today + " 项" : r.payload.metrics.today + " 项普通动作（旧口径）" },
              { label: "超时问题", render: (r) => r.payload.metrics.overdue },
              { key: "reason", label: "归档 / 修订说明" },
              { key: "size", label: "数字摘要字符数" },
            ]}
          />
          <p className="section-footnote">
            每次修订保留前一版数字，不因后续改期或关闭问题而回算。
          </p>
        </>
      ) : onActivityTab ? (
        <>
          <div className="daily-toolbar">
            <Field label="记录日期">
              <input ref={activityDateControl} type="date" max={today} value={validDate(activityDate) ? activityDate : ""}
                onChange={e => { setRecordDate(e.target.value); setChartView({}); }} />
            </Field>
            <Btn small onClick={() => setRecordDate("")}>回到今天</Btn>
            {!!undatedRecords.length && <Btn small onClick={() => setRecordDate("undated")}>日期待补（{undatedRecords.length}）</Btn>}
            <span className="spacer" />
            <Btn small onClick={returnToOverview}>返回日报概览</Btn>
          </div>
          {report && activityDate === snap.date && <>
            <Notice>下方明细为 {activityDate} 当前登记的记录；归档时的摘要可展开查看。</Notice>
            <details className="daily-supporting" open={supporting.includes("archived-records")}
              onToggle={event => toggleSupporting("archived-records", event.currentTarget.open)}>
              <summary>归档时的工作记录 · {snap.date} · 第 {report.revision} 版</summary>
              {snap.version === "demo.metrics.v2" && snap.referencedActivity && <DailyWorkSummary composition={compositionFromCounts(snap.referencedActivity)} archived />}
              {report.confirmedTasks ? <CompletedTasks tasks={report.confirmedTasks}/> : <p className="section-footnote">该归档版本未保存完成任务明细。</p>}
              <p className="section-footnote">
                {snap.referencedActivity
                  ? `归档当天工作 · 实施 ${snap.referencedActivity.implementation} ${snap.version === "demo.metrics.v2" ? "项任务" : "条引用"} · 问题 ${snap.referencedActivity.issues} 项 · 验证 ${snap.referencedActivity.verification} 条`
                  : "该归档版本未记录当日引用数"}。以上为归档时保存的只读记录。
              </p>
            </details>
          </>}
          {activity}
        </>
      ) : (
        <>
          <DailyExecutiveSummary summary={reportSections.dailyOperations} archived={Boolean(report)} onOpen={openSource}>
            {reportSections.dailyOperations && <DailyKpis metrics={m} ids={liveIds} delayed={report ? null : liveDelayed} operations={reportSections.dailyOperations}
              comparison={reportSections.dailyPlanComparison} onOpen={openSource} archived={Boolean(report)} />}
          </DailyExecutiveSummary>
          <DailyDeviationFocus summary={reportSections.dailyOperations} archived={Boolean(report)} onOpen={openSource}/>
          <DailyIssueFocus summary={reportSections.dailyIssues} metrics={m} nodes={snap.nodes} date={snap.date}
            operations={reportSections.dailyOperations}
            archived={Boolean(report)} onOpen={openSource} filterState={issueView} onFilterStateChange={setIssueView} />
          <section className="daily-core-progress" aria-label="实际进展与计划完成度">
            <div className="section-heading">
              <div><h2>实际进展与计划完成度</h2><p className="muted">{snap.date} · {report ? "归档时的当日完成量与累计进度" : "可切换任务进度（含延迟）、项目节点和当日完成量"}</p></div>
              <div className="actions">
                <Btn ref={overviewRecordsControl} onClick={openActivity}>查看工作明细</Btn>
                {!report && <Btn onClick={() => { setPlanDate(today); setTab("每日计划"); }}>安排每日计划</Btn>}
              </div>
            </div>
            <DailyProgressCharts snap={snap} labels={taskLabels} confirmedTasks={report?.confirmedTasks} data={data}
              comparison={reportSections.dailyPlanComparison} archived={Boolean(report)} onOpen={openSource}
              chartView={chartView} onChartViewChange={setChartView} view={progressView} onViewChange={setProgressView} />
          </section>
          <DailyRectificationProgress summary={reportSections.dailyOperations} archived={Boolean(report)} onOpen={openSource}
            onConfigure={!report && role !== "项目总监" ? () => setConfigureRectification(true) : undefined}
            view={rectificationView} onViewChange={setRectificationView}/>
          <DailyNextWork summary={reportSections.dailyNextWork} archived={Boolean(report)} onOpen={openSource} view={nextView} onViewChange={setNextView} />
          {report && (
            <p className="section-footnote">
              数字来自归档快照 · 计划版本 {snap.planVersion} · 日历版本{" "}
              {snap.calendarVersion} · {snap.timezone}
              。{!report.taskLabels && "旧版归档未单独保存任务名称和范围。缺少名称时显示任务编号。"}
            </p>
          )}
        </>
      )}
      {configureRectification && <DailyRectificationEditor onClose={() => setConfigureRectification(false)}/>}
      {edit && (
        <EditForm
          table="daily_records"
          row={edit}
          onSaved={r => {
            setRecordDate(r.date === today ? "" : r.date);
            if (r.date !== today) setTab("实施与协调记录");
          }}
          onClose={() => setEdit(null)}
        />
      )}{" "}
      {archive && (
        <Modal
          title={
            data.reports.some((r) => r.date === archive)
              ? "修订当日日报"
              : "归档当日日报"
          }
          subtitle={`${archive} · ${timezone} · 保存计划对照、问题推进、整改与卡点及下一步工作`}
          onClose={() => setArchive("")}
        >
          <div className="form-body">
            <Field label="归档 / 修订说明" required>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
              />
            </Field>
            {error && <Notice tone="red">{error}</Notice>}
          </div>
          <footer>
            <Btn onClick={() => setArchive("")}>取消</Btn>
            <Btn
              primary
              onClick={() => {
                try {
                  if (!reason.trim()) throw Error("请填写本次归档或修订说明");
                  const id = uid("REPORT");
                  commit((d) => {
                    const payload = snapshot(d);
                    if (payload.date !== archive) throw Error("项目业务日已变更，请关闭后重新核对归档日期");
                    const size = assertDailyArchiveSize(payload);
                    const confirmedTasks = completedTaskList(d, payload.date);
                    d.reports.push({
                      id,
                      date: payload.date,
                      revision:
                        Math.max(
                          0,
                          ...d.reports
                            .filter((r) => r.date === payload.date)
                            .map((r) => r.revision),
                        ) + 1,
                      reason,
                      payload,
                      confirmedTasks,
                      taskLabels: dailyTaskLabels(d, payload, confirmedTasks),
                      dailyPlanComparison: archiveDailyPlanComparison(d, payload.date),
                      dailyNextWork: dailyNextWork(d, payload.date),
                      dailyIssues: dailyIssueFocus(d, payload.date),
                      dailyOperations: dailyOperations(d, payload.date, { snapshot: payload }),
                      size,
                    });
                  }, "归档日报数字摘要");
                  setSelected(id);
                  setArchive("");
                } catch (e) {
                  setError(e.message);
                }
              }}
            >
              确认归档
            </Btn>
          </footer>
        </Modal>
      )}
    </>
  );
}
