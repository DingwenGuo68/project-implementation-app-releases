import React, { useState } from "react";
import { useApp } from "./store.jsx";
import { networkProfiles, saveNetworkProfile } from "./network-profiles.mjs";
import { Btn, Field, Modal, Notice, Table } from "./ui.jsx";

const fields = [
  ["name", "网段名称", "例如机器人网络"],
  ["start_ip", "起始 IP", "192.0.2.20"],
  ["end_ip", "结束 IP", "192.0.2.99"],
  ["subnet", "子网掩码", "255.255.255.0"],
  ["gateway", "网关", "192.0.2.1"],
];

export function NetworkProfiles() {
  const { data, commit, role } = useApp();
  const profiles = networkProfiles(data);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const editable = role !== "项目总监";

  function edit(profile) {
    setDraft(profile);
    setError("");
  }

  function save(event) {
    event.preventDefault();
    try {
      commit(d => saveNetworkProfile(d, draft), draft.id ? "更新网段" : "添加网段");
      setDraft(null);
    } catch (failure) {
      setError(failure.message);
    }
  }

  return <section aria-label="共用网段">
    <div className="catalog-toolbar">
      <div>
        <b>共用网段</b>
        <p className="section-footnote">先设置地址范围、掩码和网关。登记设备时选择网段，只需填写该设备的 IP 或尾段。</p>
      </div>
      <div className="spacer" />
      {editable && <Btn small onClick={() => edit({})}>添加网段</Btn>}
    </div>
    {profiles.length > 0 && <Table rows={profiles} columns={[
      { key: "name", label: "网段名称" },
      { label: "地址范围", render: p => `${p.start_ip} – ${p.end_ip}` },
      { key: "subnet", label: "子网掩码" },
      { key: "gateway", label: "网关" },
      { label: "引用记录", render: p => data.systems.filter(row => row.network_profile_id === p.id).length },
      ...(editable ? [{ label: "操作", render: p => <Btn small onClick={() => edit(p)}>编辑网段</Btn> }] : []),
    ]} />}
    {draft && <Modal title={draft.id ? "编辑共用网段" : "添加共用网段"} onClose={() => setDraft(null)}>
      <form onSubmit={save}>
        <div className="form-body form-grid">
          {fields.map(([key, label, placeholder]) => <Field key={key} label={label} required wide={key === "name"}>
            <input required value={draft[key] || ""} placeholder={placeholder} onChange={event => {
              const value = event.target.value;
              setDraft(previous => ({ ...previous, [key]: value }));
            }} />
          </Field>)}
          {draft.id && <p className="section-footnote span2">引用此网段的记录会显示更新后的掩码和网关，已登记的设备 IP 保持原值。</p>}
          {error && <Notice tone="red">{error}</Notice>}
        </div>
        <footer>
          <Btn type="button" onClick={() => setDraft(null)}>取消</Btn>
          <Btn primary type="submit">保存网段</Btn>
        </footer>
      </form>
    </Modal>}
  </section>;
}
