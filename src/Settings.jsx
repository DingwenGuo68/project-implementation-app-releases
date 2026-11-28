import React, { useState } from "react";
import { useApp } from "./store.jsx";
import { Btn, Field, Notice, Modal, Download } from "./ui.jsx";
import { uid } from "./data.mjs";
import { ProjectConfiguration } from './ProjectConfig.jsx';
import { ProjectOptions } from "./ProjectOptions.jsx";
import { CloudFileSync } from "./CloudFileSync.jsx";
import { useCloudSync } from "./cloud-sync-context.jsx";
export function Settings() {
  const { today, data, commit, mode, setMode, role, setRole, reset } = useApp();
  const [draft, setDraft] = useState({ ...data.project }),
    [exception, setException] = useState({
      date: today,
      is_workday: "否",
      reason: "",
    }),
    [error, setError] = useState(""),
    [confirm, setConfirm] = useState("");
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>项目设置</h1>
          <p>明确口径，也明确演示环境的边界。</p>
        </div>
        <Tagline />
      </div>
      <CloudFileSync />
      <ProjectConfiguration/>
      <div className="settings-grid">
        <ProjectOptions/>
        <section>
          <h2>工作日历与问题时限</h2>
          <p className="muted">
            默认周一至周五。发生当天为工作日时计第 1 天，超过阈值标记超时。
          </p>
          <div className="form-grid">
            <Field label="项目时区">
              <select
                value={draft.timezone}
                onChange={(e) =>
                  setDraft({ ...draft, timezone: e.target.value })
                }
              >
                {Array.from(new Set([draft.timezone,"Europe/Amsterdam","Europe/Lisbon","Asia/Shanghai","UTC",...(Intl.supportedValuesOf?.("timeZone") || [])].filter(Boolean))).map(zone=><option key={zone}>{zone}</option>)}
              </select>
            </Field>
            {["p1_days", "p2_days", "p3_days"].map((k) => (
              <Field
                key={k}
                label={k.slice(0, 2).toUpperCase() + " 处理时限 / 工作日"}
              >
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={draft[k]}
                  onChange={(e) =>
                    setDraft({ ...draft, [k]: Number(e.target.value) })
                  }
                />
              </Field>
            ))}
          </div>
          <Btn
            primary
            onClick={() => {
              try {
                for (const k of ["p1_days", "p2_days", "p3_days"])
                  if (!Number.isInteger(draft[k]) || draft[k] < 1)
                    throw Error("处理时限须为正整数");
                commit((d) => {
                  Object.assign(d.project, {
                    timezone: draft.timezone,
                    p1_days: draft.p1_days,
                    p2_days: draft.p2_days,
                    p3_days: draft.p3_days,
                  });
                  d.project.calendar_version++;
                }, "更新统计口径");
                setError("");
              } catch (e) {
                setError(e.message);
              }
            }}
          >
            保存规则
          </Btn>
          <h3>日历例外</h3>
          <div className="form-grid">
            <Field label="日期">
              <input
                type="date"
                value={exception.date}
                onChange={(e) =>
                  setException({ ...exception, date: e.target.value })
                }
              />
            </Field>
            <Field label="是否工作日">
              <select
                value={exception.is_workday}
                onChange={(e) =>
                  setException({ ...exception, is_workday: e.target.value })
                }
              >
                <option>是</option>
                <option>否</option>
              </select>
            </Field>
            <Field label="原因" wide>
              <input
                value={exception.reason}
                onChange={(e) =>
                  setException({ ...exception, reason: e.target.value })
                }
              />
            </Field>
          </div>
          <Btn
            onClick={() => {
              try {
                if (!exception.date || !exception.reason)
                  throw Error("请填写日期和例外原因");
                commit((d) => {
                  d.calendar = d.calendar.filter(
                    (c) => c.date !== exception.date,
                  );
                  d.calendar.push({ ...exception, record_id: uid("CAL") });
                  d.project.calendar_version++;
                }, "保存工作日历例外");
                setError("");
              } catch (e) {
                setError(e.message);
              }
            }}
          >
            添加 / 更新例外
          </Btn>
          {data.calendar.map((c) => (
            <p key={c.date}>
              {c.date} · {c.is_workday === "是" ? "工作日" : "非工作日"} ·{" "}
              {c.reason}
            </p>
          ))}
        </section>
        <section>
          <h2>演示体验</h2>
          <div className="form-grid">
            <Field label="当前演示角色">
              <select value={role} onChange={(e) => setRole(e.target.value)}>
                <option>项目经理</option>
                <option>技术实施</option>
                <option>项目总监</option>
              </select>
            </Field>
            <Field label="保存状态模拟">
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option>正常保存</option>
                <option>模拟冲突</option>
                <option>模拟失败</option>
              </select>
            </Field>
          </div>
          <p className="muted">
            切换总监为只读演示。失败或冲突时保留表单草稿；不是线上并发验收。
          </p>
          <h3>计划比较基线</h3>
          <p>目前展示初始基线；后续改期不会自动覆盖。</p>
          <Btn onClick={() => setConfirm("baseline")}>
            用当前计划建立比较基线
          </Btn>
          <h3>演示数据</h3>
          <div className="actions">
            <Download data={data} name="项目实施_演示数据.json">
              导出本地演示数据
            </Download>
            <Btn onClick={() => setConfirm("reset")}>恢复初始演示</Btn>
          </div>
          {error && <Notice tone="red">{error}</Notice>}
        </section>
      </div>
      {confirm && (
        <Modal
          title={
            confirm === "reset" ? "恢复初始演示数据？" : "建立新的比较基线？"
          }
          onClose={() => setConfirm("")}
        >
          <div className="form-body">
            <p>
              {confirm === "reset"
                ? "将创建并打开一份初始演示项目。当前项目和已填记录会保留，可在「项目设置 → 切换已保存项目」中切回。"
                : "当前计划日期将作为新的比较基线。原型只保留一份比较基线；已归档日报数字不改变。"}
            </p>
          </div>
          <footer>
            <Btn onClick={() => setConfirm("")}>取消</Btn>
            <Btn
              primary
              onClick={() => {
                try {
                  if (confirm === "reset") reset();
                  else
                    commit(
                      (d) =>
                        (d.baseline = d.tasks.map((t) => ({
                          task_id: t.task_id,
                          planned_start: t.planned_start,
                          planned_finish: t.planned_finish,
                        }))),
                      "建立比较基线",
                    );
                  setConfirm("");
                } catch (e) {
                  setError(e.message);
                  setConfirm("");
                }
              }}
            >
              确认
            </Btn>
          </footer>
        </Modal>
      )}
    </>
  );
}
function Tagline() {
  const { linked, synced } = useCloudSync();
  return <span className="demo-pill">{!linked ? '本项目未连接云文档' : synced ? '已连接云文档' : '已配置云文档链接 · 尚未同步'}</span>;
}
