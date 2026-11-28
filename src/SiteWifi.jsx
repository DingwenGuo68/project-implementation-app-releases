import React, { useState } from "react";
import { useApp } from "./store.jsx";
import { saveSiteWifi, siteWifi } from "./site-wifi.mjs";
import { Btn, Field, Modal, Notice } from "./ui.jsx";

export function SiteWifiSettings() {
  const { data, commit, role } = useApp();
  const wifi = siteWifi(data);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  return <>
    <div className="actions">
      <span className="muted">现场 Wi-Fi · {wifi.ssid || "待设置"}</span>
      {role !== "项目总监" && <Btn small onClick={() => {
        setDraft(wifi);
        setError("");
      }}>配置现场 Wi-Fi</Btn>}
    </div>
    {draft && <Modal title="配置现场 Wi-Fi" subtitle={data.project.location || data.project.name} onClose={() => setDraft(null)}>
      <form onSubmit={event => {
        event.preventDefault();
        try {
          commit(d => saveSiteWifi(d, draft), "保存现场 Wi-Fi");
          setDraft(null);
        } catch (failure) {
          setError(failure.message);
        }
      }}>
        <div className="form-body form-grid">
          <Field label="现场 SSID" required wide>
            <input required value={draft.ssid} onChange={e => setDraft({ ...draft, ssid: e.target.value })} />
          </Field>
          <Field label="Wi-Fi 密码凭据入口" wide hint="填受控密码库条目或共享凭据链接。">
            <input value={draft.credentialReference} onChange={e => setDraft({ ...draft, credentialReference: e.target.value })} />
          </Field>
          <p className="section-footnote span2">使用现场 Wi-Fi 的设备均读取这份配置。与现场 SSID 及凭据入口一致的旧设备记录自动沿用。</p>
          {error && <Notice tone="red">{error}</Notice>}
        </div>
        <footer><Btn type="button" onClick={() => setDraft(null)}>取消</Btn><Btn primary type="submit">保存现场 Wi-Fi</Btn></footer>
      </form>
    </Modal>}
  </>;
}
