import React, { useMemo, useState } from "react";
import { isDirectRoot } from '../data-model/engineering/rules.mjs';
import { useApp } from "./store.jsx";
import { Field, Btn } from "./ui.jsx";
import { comparePlanWbs, toggleSelection } from './project-config.mjs';
import { issueTaskIds, issueImpactPreview } from './issue-workflow.mjs';
import {
  availableActions,
  actionLabel,
  taskDevices,
  related,
} from "./linked-work.mjs";
import { IssueTaskGantt } from './IssueTaskGantt.jsx';
import { DevicePicker } from "./DevicePicker.jsx";
import { PlanDateNotice } from './PlanDateNotice.jsx';
export { DevicePicker } from "./DevicePicker.jsx";

export function Choices({
  label,
  items,
  selected = [],
  onChange,
  disabledIds = [],
  bulk = false,
}) {
  const [query, setQuery] = useState("");
  const matches = items.filter((i) =>
    i.label.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <fieldset className="relation-choices">
      <legend>
        {label} <small>已选 {selected.length}</small>
      </legend>
      {bulk && <div className="choice-bulk">
        <Btn type="button" small onClick={()=>onChange(toggleSelection(selected,items.map(i=>i.id),'add',disabledIds))}>全选列表（{items.length}）</Btn>
        <Btn type="button" small disabled={!matches.length} onClick={()=>onChange(toggleSelection(selected,matches.map(i=>i.id),'add',disabledIds))}>全选当前筛选（{matches.length}）</Btn>
        <Btn type="button" small onClick={()=>onChange(toggleSelection(selected,matches.map(i=>i.id),'remove',disabledIds))}>清除当前筛选</Btn>
        <span className="muted">筛选不清除已选对象</span>
      </div>}
      {items.length > 8 && (
        <input
          aria-label={`搜索${label}`}
          placeholder="搜索名称或编号"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <div className="choice-scroll">
        {matches.map((i) => (
          <label key={i.id}>
            <input
              type="checkbox"
              checked={selected.includes(i.id)}
              disabled={disabledIds.includes(i.id)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...selected, i.id]
                    : selected.filter((id) => id !== i.id),
                )
              }
            />
            <span>{i.label}</span>
          </label>
        ))}
        {!matches.length && <p className="muted">暂无匹配项</p>}
      </div>
    </fieldset>
  );
}
export function NewActionFields({ value, onChange }) {
  const { today, data } = useApp();
  const set = (k, v) => onChange({ ...value, [k]: v });
  const parents = data.tasks.filter(
    (t) =>
      !isDirectRoot(t) && t.node_type !== "实施动作" &&
      t.measure !== "数量" &&
      t.applicability === "适用" &&
      t.status !== "已取消" &&
      (data.tasks.some((c) => c.parent_id === t.task_id) ||
        (!t.actual_start && !t.actual_finish)),
  ).sort(comparePlanWbs);
  return (
    <div className="form-grid">
      <Field label="新动作名称" required>
        <input
          value={value.name || ""}
          onChange={(e) => set("name", e.target.value)}
        />
      </Field>
      <Field label="新动作主归属节点" required>
        <select
          value={value.parent_id || ""}
          onChange={(e) => {
            const p = parents.find((t) => t.task_id === e.target.value);
            onChange({
              ...value,
              parent_id: p?.task_id || "",
              planned_start: p?.planned_start > today ? p.planned_start : today,
              planned_finish: p?.planned_finish || "",
            });
          }}
        >
          <option value="">请选择主计划节点</option>
          {parents.map((t) => (
            <option key={t.task_id} value={t.task_id}>
              {t.wbs} {t.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="新动作负责人">
        <select
          value={value.owner_name || ""}
          onChange={(e) => set("owner_name", e.target.value)}
        >
          <option value="">请选择</option>
          {data.members.map((m) => (
            <option key={m.member_id}>{m.name}</option>
          ))}
        </select>
      </Field>
      <Field label="新动作计划开始">
        <input
          type="date"
          value={value.planned_start || ""}
          onChange={(e) => set("planned_start", e.target.value)}
        />
      </Field>
      <Field label="新动作计划完成" required>
        <input
          type="date"
          value={value.planned_finish || ""}
          onChange={(e) => set("planned_finish", e.target.value)}
        />
      </Field>
      <PlanDateNotice task={value} />
      <Field label="验证或工作内容">
        <textarea
          value={value.detail || ""}
          onChange={(e) => set("detail", e.target.value)}
        />
      </Field>
    </div>
  );
}
export function IssueImpactPreview({ draft }) {
  const { data } = useApp();
  const p = issueImpactPreview(data, draft);
  return <div className="issue-impact-preview" role="status" aria-live="polite">
    <strong>保存后的计划影响</strong>
    <p>关联 {p.tasks} 项任务；{p.blocked} 项阻止继续执行，{p.held} 项完成条件待复核。</p>
    <p>{p.completedBefore !== p.completedAfter
      ? `当前已完成任务：${p.completedBefore} → ${p.completedAfter}。`
      : '当前已完成任务数不变。'}原执行记录、设备数量和已归档日报保留。</p>
  </div>;
}
export function IssueRelations({ draft, setDraft, deviceOnly = false, relationsOnly = false, initiallyCollapsed = false }) {
  const { data } = useApp();
  const set = (k, v) => setDraft(d => ({ ...d, [k]: v }));
  const tasks = issueTaskIds(data, draft);
  const oldDevices = related(data, 'issues', draft.issue_id, 'devices');
  const [deviceOpen, setDeviceOpen] = useState(() => !initiallyCollapsed && !!(draft._deviceIds?.length || oldDevices.length));
  const oldScopes = related(data, 'issues', draft.issue_id, 'scopes');
  const devices = useMemo(() => draft._originTaskId ? taskDevices(data, draft._originTaskId) : data.devices, [data, draft._originTaskId]);
  const picker = <DevicePicker devices={devices} origin={!!draft._originTaskId} contextTaskIds={tasks} showSelectAll={initiallyCollapsed}
    selected={[...new Set([...(draft._deviceIds || []), ...oldDevices.map(d => d.device_id)])]}
    disabledIds={oldDevices.map(d => d.device_id)} onChange={v => set('_deviceIds', v)}/>;
  if (deviceOnly) return <details className="issue-device-disclosure" open={deviceOpen} onToggle={e => setDeviceOpen(e.currentTarget.open)}>
    <summary>{initiallyCollapsed ? '改选设备或批量添加' : '关联设备（可选）'} · 已选 {new Set([...(draft._deviceIds || []), ...oldDevices.map(d => d.device_id)]).size} 台</summary>
    {deviceOpen && picker}
  </details>;
  return <section className="linked-section issue-task-selection">
    <h3>关联任务与计划影响</h3>
    <IssueTaskGantt draft={draft} setDraft={setDraft}/>
    {!relationsOnly && picker}
    <Choices label="关联项目范围" items={data.scopes.map(s => ({ id: s.scope_id, label: s.name }))}
      selected={[...new Set([...(draft._scopeIds || []), ...oldScopes.map(s => s.scope_id)])]}
      disabledIds={oldScopes.map(s => s.scope_id)} onChange={v => set('_scopeIds', v)}/>
    <IssueImpactPreview draft={draft}/>
  </section>;
}
export function ConfigRelations({ draft, setDraft }) {
  const { today, data, role } = useApp();
  return (
    <section className="linked-section">
      <h3>关联任务</h3>
      <Choices
        label="配置服务于哪些动作"
        items={availableActions(data).map((t) => ({
          id: t.task_id,
          label: actionLabel(data, t),
        }))}
        selected={draft._taskIds || []}
        disabledIds={draft._existingTaskIds || []}
        onChange={(v) => setDraft((d) => ({ ...d, _taskIds: v }))}
      />
      {role === "项目经理" && (
        <>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={!!draft._newTask}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  _newTask: e.target.checked
                    ? { owner_name: "李工", planned_start: today }
                    : null,
                }))
              }
            />
            没有合适动作，在主计划下新建
          </label>
          {draft._newTask && (
            <NewActionFields
              value={draft._newTask}
              onChange={(v) => setDraft((d) => ({ ...d, _newTask: v }))}
            />
          )}
        </>
      )}
      <p className="section-footnote">
        静态配置可以暂不关联任务。已有关联保留；选择动作不会复制任务或增加完成量。
      </p>
    </section>
  );
}
