import React, { useState } from "react";
import {
  Warehouse,
  ArrowRight,
  Diamond,
  Check,
  AlertCircle,
} from "lucide-react";
import { useApp } from "./store.jsx";
import { shortDate } from "./data.mjs";
import { planRoots } from './project-config.mjs';
import { registrationAction } from "./deployment.mjs";
import { projectBusinessDay } from "./project-time.mjs";
import { overviewWork, progressChartDates, shortfallBands } from './overview-work.mjs';
import './overview-work.css';
import { metrics, leafTasks, taskState, blocked, isOpenIssue, PLAN_METRIC_LABELS } from "./domain.mjs";
import { Btn, Tabs, Stat, Tag, Table, LinkButton, Modal, Field, Empty } from "./ui.jsx";
import { TaskStatusFacts } from "./TaskStatusFacts.jsx";
export function ProgressChart({ data, baseline = false }) {
  const dates = progressChartDates(projectBusinessDay(data));
  const end = dates.at(-1);
  const points = dates.map((date) => {
    const m = metrics(data, date);
    if (baseline)
      m.planned = leafTasks(data).filter((t) => {
        const finish = data.baseline.find((b) => b.task_id === t.task_id)?.planned_finish;
        return !!finish && finish <= date;
      }).length;
    return m;
  });
  const max = Math.max(
    10,
    Math.ceil(
      Math.max(...points.map((p) => Math.max(p.planned, p.completed))) / 20,
    ) * 20,
  );
  const x = (i) => 48 + i * 85,
    y = (v) => 190 - (v / max) * 160;
  const last = points.at(-1), gap = last.planned - last.completed;
  const bands = shortfallBands(points);
  return (
    <svg
      className="progress-chart"
      viewBox="0 0 690 244"
      role="img"
      aria-label={`累计计划与实际完成任务数；截止${end}${gap > 0 ? `，实际落后计划 ${gap} 项` : ''}`}
    >
      <defs>
        <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#9a87ee" stopOpacity=".12" />
          <stop offset="1" stopColor="#9a87ee" stopOpacity="0" />
        </linearGradient>
      </defs>
      {Array.from({ length: 5 }, (_, i) => {
        const v = (max * i) / 4;
        return (
          <g key={v}>
            <line x1="48" x2="643" y1={y(v)} y2={y(v)} stroke="#ebedf2" />
            <text x="33" y={y(v) + 4} textAnchor="end">
              {v}
            </text>
          </g>
        );
      })}
      {dates.map((d, i) => (
        <g key={d}>
          <line x1={x(i)} x2={x(i)} y1="30" y2="190" stroke="#f1f2f5" />
          <text x={x(i)} y="217" textAnchor="middle">
            {shortDate(d)}
          </text>
        </g>
      ))}
      <path
        d={`M48 190 ${points.map((p, i) => `L${x(i)} ${y(p.planned)}`).join(" ")} L643 190Z`}
        fill="url(#area)"
      />
      {bands.map((band, k) => (
        <polygon key={k} className="progress-shortfall" points={band.map(([i, v]) => `${x(i)},${y(v)}`).join(" ")} />
      ))}
      {gap > 0 && <g className="progress-gap">
        <line x1={x(points.length - 1)} x2={x(points.length - 1)} y1={y(last.planned)} y2={y(last.completed)} />
        <text x={x(points.length - 1) - 8} y={(y(last.planned) + y(last.completed)) / 2 + 4} textAnchor="end" style={{ fill: "#c0262f", fontWeight: 700 }}>落后 {gap} 项</text>
      </g>}
      {["planned", "completed"].map((key, j) => (
        <g key={key}>
          <polyline
            points={points.map((p, i) => `${x(i)},${y(p[key])}`).join(" ")}
            fill="none"
            stroke={j ? "#14a8a0" : "#a08bee"}
            strokeWidth="2.5"
          />
          {points.map((p, i) => (
            <circle
              key={i}
              cx={x(i)}
              cy={y(p[key])}
              r="3.8"
              fill={j ? "#14a8a0" : "#a08bee"}
            >
              <title>
                {dates[i]} {j ? "实际" : "计划"} {p[key]} 个任务
              </title>
            </circle>
          ))}
          <text
            x="653"
            y={y(points.at(-1)[key]) + (j ? 15 : -6)}
            fill={j ? "#14a8a0" : "#9175ed"}
            fontWeight="700"
          >
            {points.at(-1)[key]}
          </text>
        </g>
      ))}
    </svg>
  );
}
export function Overview({ onImportDevices }) {
  const { today, timezone, data, navigate, role } = useApp();
  const [tab, setTab] = useState("总览"),
    [baseline, setBaseline] = useState(false),
    [progressPicker, setProgressPicker] = useState(false),
    [progressQuery, setProgressQuery] = useState('');
  const m = metrics(data),
    focus = data.issues
      .filter(isOpenIssue)
      .slice(0, 2);
  const next = data.milestones
    .filter((m) => m.status === "未达成")
    .sort((a, b) => a.planned_date.localeCompare(b.planned_date))[0];
  const closeProgressPicker = () => { setProgressPicker(false); setProgressQuery(''); };
  const work = React.useMemo(() => overviewWork(data, today), [data, today]);
  const onDeck = work.filter(row => row.route && (row.due || ["进行中", "待复核"].includes(row.status))).slice(0, 3);
  const executionRows = progressPicker ? work.filter(({ task, route, area }) => route &&
    [task.wbs, task.name, task.owner_name, area].join(" ").toLowerCase().includes(progressQuery.trim().toLowerCase())) : [];
  function openRegistration({ task, route, type, progress }) {
    closeProgressPicker();
    navigate(route, { taskId: task.task_id, major: task.major_no,
      tab: type === "devices" ? "deployment" : type === "tests" ? "测试与用例" : undefined,
      rosterFilter: type === "devices" && task.quantity_source === "逐项用例"
        ? (task.status === "已完成" || progress.completed >= progress.planned ? "all" : "pending") : undefined });
  }
  return (
    <>
      <div className="overview-heading">
        <div className="project-logo">
          <Warehouse size={33} />
        </div>
        <div>
          <h1>
            {data.project.name} <span className="phase-label">一期</span>
          </h1>
          <p>项目业务日 {today} · {timezone}{data.workspace_kind === "demo" ? " · 演示" : ""}</p>
        </div>
        <div className="spacer" />
        <Btn disabled={role !== "项目经理"} onClick={onImportDevices}>
          导入设备清单
        </Btn>
        <Btn primary disabled={role === '项目总监'} onClick={() => setProgressPicker(true)}>
          记录进展
        </Btn>
        <Btn onClick={() => navigate("daily")}>日报预览</Btn>
        <div className="attention">
          <AlertCircle size={18} />
          <div>
            <b>需关注</b>
            <small>{m.late} 项到期任务待完成</small>
          </div>
        </div>
      </div>
      <Tabs
        items={["总览", "动态", "关联资料"]}
        value={tab}
        onChange={setTab}
      />
      {tab === "动态" ? (
        <Table
          rows={data.journal}
          columns={[
            { key: "time", label: "操作时间" },
            { key: "text", label: "本地演示动态" },
            { key: "user", label: "操作者" },
          ]}
        />
      ) : tab === "关联资料" ? (
        <Table
          rows={data.documents}
          columns={[
            { key: "name", label: "资料名称" },
            { key: "kind", label: "类型" },
            { key: "status", label: "提交状态" },
          ]}
          onRow={r => navigate("documents", { tab: "documents", recordId: r.record_id })}
        />
      ) : (
        <>
          <div className="overview-grid">
            <div className="overview-main">
              <div className="stats">
                <Stat
                  number={m.planned}
                  label={PLAN_METRIC_LABELS.planned}
                  onClick={() => navigate("plan", { metric: "planned" })}
                />
                <Stat
                  number={m.completed}
                  tone="teal"
                  label={PLAN_METRIC_LABELS.completed}
                  onClick={() => navigate("plan", { metric: "completed" })}
                />
                <Stat
                  number={m.late}
                  tone="orange"
                  label={PLAN_METRIC_LABELS.late}
                  onClick={() => navigate("plan", { metric: "late" })}
                />
                <Stat
                  number={m.overdue}
                  tone="red"
                  label="超时未解决问题"
                  onClick={() => navigate("issues", { overdue: true })}
                />
              </div>
              <p className="metric-note">有效执行叶子任务 · 父项不重复计数</p>
              <section className="overview-work" aria-label="待跟进任务">
                <div className="section-heading">
                  <h2>待跟进任务</h2>
                  <LinkButton onClick={() => navigate("plan")}>全部任务</LinkButton>
                </div>
                {onDeck.length ? <ul>{onDeck.map(row => (
                  <li key={row.task.task_id}>
                    <div className="overview-work-name">
                      <button type="button" className="link-btn" onClick={() => navigate("plan", { taskId: row.task.task_id, major: row.task.major_no })}>
                        {row.task.name}
                      </button>
                      <small>{[row.area, row.task.owner_name || "待分配", row.task.planned_finish ? shortDate(row.task.planned_finish) + " 到期" : "未排期"].filter(Boolean).join(" · ")}</small>
                    </div>
                    {role !== "项目总监" && <Btn small onClick={() => openRegistration(row)}>{registrationAction(row.task, row.progress)}</Btn>}
                    <TaskStatusFacts task={row.task} quantity/>
                  </li>
                ))}</ul> : <p className="muted">暂无到期或进行中的任务</p>}
              </section>
              <section className="chart-section">
                <div className="section-heading">
                  <div>
                    <h2>进度与计划</h2>
                    <p>累计完成任务数</p>
                  </div>
                  <select
                    aria-label="比较计划"
                    value={baseline ? "baseline" : "current"}
                    onChange={(e) => setBaseline(e.target.value === "baseline")}
                  >
                    <option value="current">当前计划</option>
                    <option value="baseline">初始基线</option>
                  </select>
                </div>
                <ProgressChart data={data} baseline={baseline} />
                <div className="chart-legend">
                  <span>
                    <i className="purple-dot" />
                    计划应完成
                  </span>
                  <span>
                    <i className="teal-dot" />
                    实际已完成
                  </span>
                  <span>
                    <i className="shortfall-dot" />
                    落后于计划
                  </span>
                </div>
              </section>
            </div>
            <aside className="overview-aside">
              <h2>
                需要协调 <span className="count">{focus.length}</span>
              </h2>
              {focus.map((i) => (
                <button
                  className="coordination"
                  key={i.issue_id}
                  onClick={() => navigate("issues", { issueId: i.issue_id })}
                >
                  <Tag>{i.severity}</Tag>
                  <div>
                    <strong>{i.title}</strong>
                    <p>
                      {i.owner_name}负责 · {i.next_action}
                    </p>
                  </div>
                </button>
              ))}
              <LinkButton onClick={() => navigate("issues")}>
                查看问题清单
              </LinkButton>
              <section className="next-milestone">
                <h2>下一个里程碑</h2>
                {next ? (
                  <>
                    <div>
                      <Diamond size={28} />
                      <strong>
                        {shortDate(next.planned_date)}　{next.name}
                      </strong>
                    </div>
                    <p>
                      {blocked(next.milestone_id, data)
                        ? "仍有有效阻隔，需要协调解除"
                        : "按所属范围核对准备条件"}
                    </p>
                    <LinkButton onClick={() => navigate("plan", { milestoneId: next.milestone_id })}>
                      查看前置任务
                    </LinkButton>
                  </>
                ) : (
                  <p>暂无待达成里程碑</p>
                )}
              </section>
            </aside>
          </div>
          <section className="phase-section">
            <h2>项目阶段</h2>
            <div className="phase-line">
              {planRoots(data).map((root,i) => {
                const name=root.name;
                const status = taskState(root, data).status;
                return (
                  <button
                    key={name}
                    onClick={() => navigate("plan", { major: root.major_no })}
                    className={
                      status === "已完成"
                        ? "done"
                        : status === "进行中"
                          ? "current"
                          : ""
                    }
                  >
                    <span>
                      {status === "已完成" ? <Check size={12} /> : ""}
                    </span>
                    <small>
                      {String(i + 1).padStart(2, "0")}
                      {name}
                    </small>
                  </button>
                );
              })}
            </div>
          </section>

        </>
      )}
      {progressPicker && <Modal wide title="选择要登记的任务" onClose={closeProgressPicker}>
        <div className="form-body">
          <Field label="搜索任务"><input type="search" value={progressQuery}
            onChange={e => setProgressQuery(e.target.value)} placeholder="编号、任务、区域或负责人" /></Field>
          <div className="execution-picker">
            {executionRows.map(row => (
              <div key={row.task.task_id} className="execution-picker-row"><button type="button" className="execution-picker-open" onClick={() => openRegistration(row)}>
                <span><strong>{row.task.wbs} {row.task.name}{row.area && " · " + row.area}</strong>
                  <small>{row.task.owner_name || "待分配"} · {row.task.planned_finish ? row.task.planned_finish + " 到期" : "未排期"}</small>
                </span>
                <span className="overview-open-label">{registrationAction(row.task, row.progress)} <ArrowRight size={14} aria-hidden="true"/></span>
              </button><TaskStatusFacts task={row.task} quantity/></div>
            ))}
            {!executionRows.length && <Empty title="没有符合条件的待登记任务" text="可清除搜索，或在计划与甘特核对任务" />}
          </div>
        </div>
      </Modal>}
    </>
  );
}
