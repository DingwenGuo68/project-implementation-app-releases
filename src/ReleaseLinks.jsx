import React, { useState } from "react";
import { entityName, related, saveRelease } from "./linked-work.mjs";
import { useApp } from "./store.jsx";
import { Btn, Field, Modal, Notice } from "./ui.jsx";

export function ReleaseLinks({ type, id, onCreate }) {
  const { data, role, navigate } = useApp();
  const [editing, setEditing] = useState(false);
  const releases = related(data, type, id, "releases", "发布");
  return <div className="release-links" onClick={event => event.stopPropagation()}>
    {releases.map(release => <button type="button" className="trace-link" key={release.id}
      onClick={() => navigate("tests", { tab: "发布与验证", releaseId: release.id })}>{release.name}</button>)}
    {role !== "项目总监" && <Btn small onClick={() => onCreate ? onCreate({ type, id }) : setEditing(true)}>关联或新建发布</Btn>}
    {role === "项目总监" && !releases.length && <span className="muted">暂无关联发布</span>}
    {editing && <ReleaseForm source={{ type, id }} onClose={() => setEditing(false)} onSaved={release => {
      setEditing(false);
      navigate("tests", { tab: "发布与验证", releaseId: release.id });
    }} />}
  </div>;
}

export function ReleaseForm({ source, onClose, onSaved }) {
  const { data, commit } = useApp();
  const existing = source ? (data.releases || []).filter(release => !related(data, source.type, source.id, "releases", "发布").some(row => row.id === release.id)) : [];
  const [mode, setMode] = useState(existing.length ? "existing" : "new");
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [packageRef, setPackageRef] = useState("");
  const [error, setError] = useState("");
  return <Modal title={source ? "关联发布" : "新建发布"} subtitle={source && entityName(data, source.type, source.id)} onClose={onClose}>
    <form onSubmit={event => {
      event.preventDefault();
      try {
        let release;
        commit(d => { release = saveRelease(d, mode === "existing" ? { id, source } : { name, package: packageRef, source }); }, mode === "existing" ? "已关联现有发布" : "已创建发布");
        onSaved(release);
      } catch (failure) { setError(failure.message); }
    }}>
      <div className="form-body form-grid">
        {existing.length > 0 && <Field label="发布来源" wide><select value={mode} onChange={event => setMode(event.target.value)}>
          <option value="existing">关联已有发布</option><option value="new">新建发布</option>
        </select></Field>}
        {mode === "existing" ? <Field label="已有发布" wide required><select required value={id} onChange={event => setId(event.target.value)}>
          <option value="">请选择发布</option>
          {existing.map(release => <option key={release.id} value={release.id}>{release.name} · {release.package}</option>)}
        </select></Field> : <>
          <Field label="发布名称" wide required><input required value={name} onChange={event => setName(event.target.value)} /></Field>
          <Field label="发布包编号或链接" wide required><input required value={packageRef} onChange={event => setPackageRef(event.target.value)} /></Field>
        </>}
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer><Btn type="button" onClick={onClose}>取消</Btn><Btn primary type="submit">{mode === "existing" ? "保存关联" : "创建发布"}</Btn></footer>
    </form>
  </Modal>;
}
