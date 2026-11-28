import React, { useState } from "react";
import { Btn, Field, Modal } from "./ui.jsx";
import { useApp } from "./store.jsx";
import { optionTypes, allChoices, changeChoice, protectedChoice, choiceUses, optionGroups } from "./project-options.mjs";

export function ManageOptionsButton({ type }) {
  const { role } = useApp();
  const [open, setOpen] = useState(false);
  if (role !== "项目经理") return null;
  const title = "管理" + optionTypes[type].label;
  return <><Btn onClick={() => setOpen(true)}>{title}</Btn>
    {open && <Modal title={title} onClose={() => setOpen(false)}>
      <div className="form-body"><ProjectOptions fixedType={type}/></div>
    </Modal>}</>;
}

export function ProjectOptions({ fixedType }) {
  const { data, role, commit } = useApp();
  const [key, setKey] = useState(fixedType || "memberRoles");
  const [editing, setEditing] = useState("");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const {label,table} = optionTypes[key];
  const inactive = data.projectOptions?.inactive?.[key] || [];
  const canEdit = role === "项目经理";
  function clearEditor() { setEditing(""); setName(""); setMessage(""); }
  function save(action, oldName) {
    if (!canEdit) return;
    const verb = {add:"添加",rename:"改名",disable:"停用",enable:"启用"}[action];
    try {
      commit(d => changeChoice(d, key, action, oldName, name), verb + label + " · " + [oldName,["add","rename"].includes(action) && name.trim()].filter(Boolean).join(" → "));
      clearEditor();
      setMessage("已" + verb);
    } catch (error) { setMessage(error.message); }
  }
  const choices = allChoices(data, key);
  const activeCount = choices.filter(v => !inactive.includes(v)).length;
  const hint = editing && (key === "materialUnits" && choiceUses(data, key, editing) ? "此单位已有数量记录，请新增单位后停用原单位。"
    : table ? "保存后，当前使用该名称的业务记录将同步改名。" : "改名用于以后创建的记录。");
  const failed = message && !message.startsWith("已");
  return <section className={"project-options" + (fixedType ? " is-fixed" : "")}>
    {!fixedType && <header className="project-options-head">
      <h2>项目选项</h2>
      <p>维护各模块下拉框里的可选项。停用后保留已有记录，新登记时只显示启用选项。</p>
    </header>}
    {!fixedType && <label className="project-options-type">
      <span>选项类型</span>
      <select value={key} onChange={e => { setKey(e.target.value); clearEditor(); }}>
        {Object.entries(optionGroups).map(([module, ids]) => <optgroup label={module} key={module}>
          {ids.map(id => <option value={id} key={id}>{optionTypes[id].label}</option>)}</optgroup>)}
      </select>
    </label>}
    <div className="project-options-card">
      <div className="project-options-card-head">
        <b>{label}</b>
        <span>{activeCount} 个启用{choices.length > activeCount ? ` · ${choices.length - activeCount} 个停用` : ""}</span>
      </div>
      <ul className="project-option-list">{choices.map(v => {
        const off = inactive.includes(v);
        const count = choiceUses(data, key, v);
        if (editing === v) return <li key={v} className="is-editing">
          <form onSubmit={e => { e.preventDefault(); save("rename", editing); }}>
            <input autoFocus aria-label={"将「" + v + "」改名为"} value={name} maxLength={80} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === "Escape") clearEditor(); }} />
            <Btn small primary type="submit" disabled={!name.trim() || name.trim() === v}>保存</Btn>
            <Btn small type="button" onClick={clearEditor}>取消</Btn>
          </form>
          <small>{hint}</small>
        </li>;
        return <li key={v} className={off ? "is-off" : undefined}>
          <span className="project-option-name">{v}</span>
          {table && <span className="project-option-count" title="使用此选项的记录数">{count} 条记录</span>}
          {off && <span className="project-option-tag">已停用</span>}
          {protectedChoice(key, v) ? <span className="project-option-tag is-system">系统预设</span>
            : canEdit && <span className="project-option-actions">
              <Btn small onClick={() => { setEditing(v); setName(v); setMessage(""); }}>改名</Btn>
              <Btn small onClick={() => save(off ? "enable" : "disable", v)}>{off ? "重新启用" : "停用"}</Btn>
            </span>}
        </li>;
      })}</ul>
      {canEdit && <form className="project-options-add" onSubmit={e => { e.preventDefault(); if (!editing) save("add"); }}>
        <input placeholder={"新增" + label} aria-label={"新增" + label} value={editing ? "" : name} disabled={!!editing} maxLength={80} onChange={e => setName(e.target.value)} />
        <Btn small primary type="submit" disabled={!!editing || !name.trim()}>添加</Btn>
      </form>}
    </div>
    <p role="status" className={"project-options-status" + (failed ? " is-error" : "")}>{message}</p>
    {key === "memberRoles" && <p className="project-options-note">项目经理、技术实施和项目总监同时用于原型权限判断，不能改名或停用。</p>}
    {!fixedType && <details className="project-options-help"><summary>其他模块的配置在哪里？</summary><ul><li>项目总览、项目日报引用各模块的任务、问题和执行记录。日报可追加人工补充。</li><li>计划与甘特 → 管理计划结构，可调整节点、动作和执行方式。负责人来自成员名单。</li><li>硬件实施中维护设备、施工区域、网络配置和工作记录字段；部署准备的推荐项在上方选项类型中维护。</li><li>项目设置中维护模块启用、工作日、业务时区与进度口径。测试结果、完成确认和阻隔状态由对应业务操作更新。</li></ul></details>}
  </section>;
}
