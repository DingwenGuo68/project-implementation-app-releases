import React, { useState } from "react";
import { useApp } from "./store.jsx";
import { Btn, Modal, Field, Table, Tag, Notice, Download } from "./ui.jsx";
import { IssueDateTimeField } from "./IssueDateTimeField.jsx";
import { projectDateTimeNow, formatProjectDateTime, projectTimezone } from "./project-time.mjs";
import { createDetailedUpgrade, finishDetailedUpgrade, saveUpgradeMetadata, upgradeScope, upgradeGroups, upgradeHistory, upgradeEnvironmentState,
  BATCH_RESULTS, finishUpgradeBatch, matchBatchRows, pendingBatchRows, hardwareBatchGroups, matchDevicesByText } from "./upgrade-records.mjs";
import "./upgrade-records.css";
import { Choices, NewActionFields } from "./RelationFields.jsx";
import { ReleaseForm } from "./ReleaseLinks.jsx";
import { releaseVerificationQueue, verificationTargets } from "./release-review.mjs";
import { deviceName, isDeployment } from "./deployment.mjs";
import {
  related,
  entityName,
  availableActions,
  actionLabel,
  linkVerification,
  verificationState,
  recordVerification,
  upgradeVerificationState,
  upgradePerformers,
  defaultUpgradePerformer,
  RELEASE_ENVIRONMENTS,
  upgradeObjectVersion,
  versionField,
} from "./linked-work.mjs";

function EnvironmentResult({ row, data }) {
  const state = upgradeEnvironmentState(row);
  return <div className="upgrade-environment-cell"><Tag tone={state.result === "成功" ? "teal" : state.result === "失败" ? "red" : state.result === "已回退" ? "amber" : "gray"}>{state.label}</Tag>
    {state.time && <small>{formatProjectDateTime(state.time, data)}{/^\d{4}-\d\d-\d\d$/.test(state.time) && " · 原记录仅日期"}</small>}
    {row?.performer && <small>{row.performer}</small>}
  </div>;
}

function BatchResultSummary({ group, data }) {
  const tones = { 成功: "teal", 失败: "red", 已回退: "amber" };
  const order = ["成功", "失败", "已回退", "待执行"];
  const keys = [...order.filter(key => group.counts[key]), ...Object.keys(group.counts).filter(key => !order.includes(key))];
  const done = group.rows.filter(row => ["成功", "失败", "已回退"].includes(row.result));
  const time = done.map(row => row.completed_at || row.date).filter(Boolean).sort().at(-1);
  return <div className="upgrade-environment-cell">
    <div className="upgrade-batch-counts">{keys.map(key => <Tag key={key} tone={tones[key] || "gray"}>{key} {group.counts[key]}</Tag>)}</div>
    {time && <small>最近 {formatProjectDateTime(time, data)}</small>}
  </div>;
}

export function Upgrades() {
  const { data, selection, navigate, role } = useApp();
  const [create, setCreate] = useState(!!selection?.create),
    [id, setId] = useState(selection?.recordId || null),
    [scope, setScope] = useState(() => {
      const record = data.upgrades.find(row => row.record_id === selection?.recordId);
      return record ? upgradeScope(record) : data.systems.some(row => row.record_id === selection?.objectId) ? "system" : "hardware";
    });
  const rows = data.upgrades.filter(row =>
    (!selection?.objectId || row.device_id === selection.objectId || row.system_id === selection.objectId) &&
    (!selection?.issueId || related(data, "upgrades", row.record_id, "issues").some(issue => issue.issue_id === selection.issueId)));
  const groups = hardwareBatchGroups(upgradeGroups(rows));
  const visible = groups.filter(group => group.scope === scope);
  const current = data.upgrades.find(row => row.record_id === id);
  const isSystem = scope === "system";
  const metadataColumns = [
    { label: "序号", render: group => {
      const values = [...new Set(group.rows.map(row => row.sequence).filter(Boolean))];
      const numbers = values.map(Number);
      if (values.length > 3 && numbers.every(Number.isInteger)) return `${Math.min(...numbers)}–${Math.max(...numbers)}`;
      return values.join(" / ") || "—";
    } },
    { label: "部门", render: group => group.row.department || "未填写" },
    { label: "升级对象", render: group => group.scope === "hardware" && group.rows.length > 1
      ? <>{group.rows.length} 台<small className="dep-sub">{group.rows.slice(0, 3).map(row => row.device_name).join("、")}{group.rows.length > 3 ? " 等" : ""}</small></>
      : group.row.device_name || "待核对" },
    { label: "升级包 / 补丁包", render: group => <div className="upgrade-package">{group.row.package || "未填写"}<small className="dep-sub">{group.row.kind} · 目标 {group.row.target_version || "待核对"}</small></div> },
    { label: "更新内容", render: group => <div className="upgrade-content-preview" title={group.row.content}>{group.row.content || "未填写"}</div> },
    { label: "升级包责任人", render: group => group.row.publisher || "未填写" },
  ];
  return <>
    <div className="section-heading">
      <div><h2>升级与补丁记录</h2><p className="muted">系统按测试、生产环境分别登记，硬件按设备登记实际升级结果。</p></div>
      <div className="actions">
        <Download data={{ timezone: projectTimezone(data), upgrades: rows }} name="升级记录.json">导出升级记录</Download>
        <Btn onClick={() => navigate("tests", { tab: "发布与验证", releaseId: current?.release_id })}>发布与验证</Btn>
        {role !== "项目总监" && <Btn primary onClick={() => setCreate(true)}>登记单次升级</Btn>}
      </div>
    </div>
    <div className="upgrade-scope-tabs" role="group" aria-label="升级对象类别">
      {[["hardware", "硬件升级"], ["system", "系统升级"], ["legacy", "历史待核对"]].filter(([value]) => value !== "legacy" || groups.some(group => group.scope === "legacy")).map(([value, label]) =>
        <Btn key={value} aria-pressed={scope === value} onClick={() => setScope(value)}>{label} · {groups.filter(group => group.scope === value).length}</Btn>)}
    </div>
    <div className="upgrade-register-table">
      <Table rows={visible} onRow={group => setId(group.row.record_id)} columns={[
        ...metadataColumns,
        ...(isSystem ? [
          { label: "测试环境 · 最新结果 / 时间", render: group => <EnvironmentResult row={group.environments["测试环境"]} data={data} /> },
          { label: "生产环境 · 最新结果 / 时间", render: group => <EnvironmentResult row={group.environments["生产环境"]} data={data} /> },
          { label: "历史记录", render: group => <>{group.rows.length} 条{group.unknownEnvironment && <small className="dep-sub">含环境待核对记录</small>}</> },
        ] : [
          { label: "执行结果 / 实际时间", render: group => group.rows.length > 1 ? <BatchResultSummary group={group} data={data} /> : <EnvironmentResult row={group.row} data={data} /> },
          { label: "当前实际版本", render: group => group.rows.length > 1
            ? group.versions.length === 1 ? group.versions[0] : group.versions.length ? "多个版本，点开查看" : "待核对"
            : group.row.after_version || "待核对" },
        ]),
      ]} />
    </div>
    <p className="section-footnote">{isSystem ? "同一系统、同一升级包与目标版本合并展示，各环境显示最新一次记录；点击查看全部尝试和验证历史。" : "同一批次的硬件升级汇总为一行，点开可按批次登记结果并查看逐台记录；每台设备仍单独保留升级记录。"}旧记录缺失的信息显示待核对，失败不计为更新成功。</p>
    {create && <UpgradeCreate issueId={selection?.issueId} objectId={selection?.objectId} initialScope={scope}
      onClose={() => setCreate(false)} onSaved={row => { setCreate(false); setId(row.record_id); setScope(upgradeScope(row)); }} />}
    {current && <UpgradeDetail key={current.record_id} row={current} onClose={() => setId(null)} />}
  </>;
}

export function ReleaseWorkspace({ releaseId }) {
  const { data, role, navigate } = useApp();
  const [selected, setSelected] = useState(releaseId || "");
  const [creating, setCreating] = useState(false);
  const [environment, setEnvironment] = useState("");
  const [recordId, setRecordId] = useState("");
  const [registration, setRegistration] = useState(null);
  const release = (data.releases || []).find(row => row.id === selected);
  const record = data.upgrades.find(row => row.record_id === recordId);
  const registrationRow = data.upgrades.find(row => row.record_id === registration?.id);
  const readOnly = role === "项目总监";
  if (!release) return <>
    <div className="section-heading"><h2>发布记录</h2>{!readOnly && <Btn primary onClick={() => setCreating(true)}>新建发布</Btn>}</div>
    <Table rows={[...(data.releases || [])].reverse()} onRow={row => setSelected(row.id)} columns={[
      { key: "name", label: "发布名称" },
      { label: "部门", render: row => releaseMetadata(data, row.id, "department") },
      { label: "升级包 / 补丁包", render: row => <div className="upgrade-package">{row.package}</div> },
      { label: "更新内容", render: row => <div className="upgrade-content-preview" title={releaseMetadata(data, row.id, "content")}>{releaseMetadata(data, row.id, "content")}</div> },
      { label: "升级包责任人", render: row => releaseMetadata(data, row.id, "publisher") },
      { label: "测试环境", render: row => <ReleaseEnvironmentSummary data={data} releaseId={row.id} environment="测试环境" /> },
      { label: "生产环境", render: row => <ReleaseEnvironmentSummary data={data} releaseId={row.id} environment="生产环境" /> },
    ]} />
    {creating && <ReleaseForm onClose={() => setCreating(false)} onSaved={row => { setCreating(false); setSelected(row.id); }} />}
  </>;
  return <>
    <div className="section-heading">
      <div><h2>{release.name}</h2><p className="muted">发布包 {release.package}</p></div>
      <Btn onClick={() => setSelected("")}>返回发布列表</Btn>
    </div>
    <div className="release-links">
      {related(data, "releases", release.id, "issues", "发布").map(issue => <Btn small key={issue.issue_id}
        onClick={() => navigate("issues", { issueId: issue.issue_id })}>问题 · {issue.title || issue.description}</Btn>)}
      {related(data, "releases", release.id, "requests", "发布").map(request => <Btn small key={request.record_id}
        onClick={() => navigate("issues", { requestId: request.record_id })}>需求 · {request.name}</Btn>)}
    </div>
    {RELEASE_ENVIRONMENTS.map(env => {
      const rows = data.upgrades.filter(row => row.release_id === release.id && row.environment === env);
      const pending = releaseVerificationQueue(data, release.id, env);
      return <section className="inspector-section" key={env}>
        <div className="section-heading">
          <div><h3>{env}</h3><p className="muted">{releaseSummary(data, release.id, env)}</p></div>
          {!readOnly && <Btn onClick={() => setEnvironment(env)}>添加{env}部署批次</Btn>}
        </div>
        <section aria-label={`${env}待验证对象`} className="release-queue">
          <h4>待验证对象 <span className="muted">{pending.length}</span></h4>
          {pending.length ? <ul className="release-queue-list">
            {pending.map(({ upgrade, items }) => <li key={upgrade.record_id}>
              <div><strong>{upgrade.device_name}</strong><small className="dep-sub">{upgrade.after_version ? `实际版本 ${upgrade.after_version}` : "实际版本待登记"}</small></div>
              <ul>
                {items.map(item => {
                  const action = readOnly || item.deploymentPending ? "查看部署"
                    : item.key === "association" ? "关联后登记"
                    : item.state.result === "失败" || item.state.result === "受阻" ? "登记复测" : "登记验证";
                  return <li key={item.key}>
                    <div>{item.target && <span>{item.target.name} · </span>}<Tag tone={item.state?.result === "失败" ? "red" : "amber"}>{item.status}</Tag></div>
                    <Btn small onClick={() => action === "查看部署" ? setRecordId(upgrade.record_id)
                      : setRegistration({ id: upgrade.record_id, target: item.target })}>{action}</Btn>
                  </li>;
                })}
              </ul>
            </li>)}
          </ul> : <p className="muted">{rows.length ? "没有待验证对象" : "尚未登记部署对象"}</p>}
        </section>
        {rows.length > 0 && <Table rows={rows} onRow={row => setRecordId(row.record_id)} columns={[
          { key: "sequence", label: "序号" }, { key: "device_name", label: "对象" },
          { key: "department", label: "部门" }, { key: "publisher", label: "升级包责任人" },
          { label: "更新内容", render: row => <div className="upgrade-content-preview" title={row.content}>{row.content || "未填写"}</div> },
          { label: "登记时间", render: row => formatProjectDateTime(row.registered_at || row.date, data) },
          { label: "部署结果 / 实际时间", render: row => <EnvironmentResult row={row} data={data} /> }, { key: "after_version", label: "实际版本" },
          { label: "验证", render: row => verificationSummary(data, row) },
        ]} />}
      </section>;
    })}
    {environment && <UpgradeCreate release={release} environment={environment} onClose={() => setEnvironment("")}
      onSaved={row => { setEnvironment(""); setRecordId(row.record_id); }} />}
    {record && <UpgradeDetail key={record.record_id} row={record} onClose={() => setRecordId("")} />}
    {registrationRow && (registration.target
      ? <VerificationRun target={registration.target} upgrade={registrationRow} onClose={() => setRegistration(null)} />
      : <VerificationLink upgrades={[registrationRow]} fixedObject onClose={() => setRegistration(null)}
          onSaved={target => setRegistration({ id: registrationRow.record_id, target })} />)}
  </>;
}

function releaseMetadata(data, id, field) {
  return [...new Set(data.upgrades.filter(row => row.release_id === id).map(row => row[field]).filter(Boolean))].join("；") || "未填写";
}

function ReleaseEnvironmentSummary({ data, releaseId, environment }) {
  const times = data.upgrades.filter(row => row.release_id === releaseId && row.environment === environment)
    .map(row => upgradeEnvironmentState(row).time).filter(Boolean).sort((a, b) => Date.parse(b) - Date.parse(a));
  return <div className="upgrade-environment-cell">{releaseSummary(data, releaseId, environment)}
    {times[0] && <small>最近执行 {formatProjectDateTime(times[0], data)}</small>}
  </div>;
}

function verificationSummary(data, row) {
  const results = verificationTargets(data, row).map(target => upgradeVerificationState(data, row.record_id, target.type, target.id));
  if (!results.length) return "未关联验证";
  if (results.some(result => ["失败", "受阻"].includes(result.result))) return "验证有异常";
  const passed = results.filter(result => result.result === "通过" && result.completed).length;
  return `${passed} / ${results.length} 项已确认通过`;
}

function releaseSummary(data, id, environment) {
  const rows = data.upgrades.filter(row => row.release_id === id && row.environment === environment);
  if (!rows.length) return "尚未登记部署";
  const batches = new Set(rows.map(row => row.batch_id)).size;
  const pending = rows.filter(row => row.result === "待执行").length;
  const exceptions = rows.filter(row => ["失败", "已回退"].includes(row.result)).length;
  return `${batches} 批 · ${rows.length} 条部署记录 · ${pending} 待执行 · ${exceptions} 失败或回退`;
}

function UpgradeCreate({ issueId, objectId, initialScope, release, environment, onClose, onSaved }) {
  const { today, data, commit } = useApp();
  const members = upgradePerformers(data);
  const [draft, setDraft] = useState({
      kind: release || initialScope === "system" ? "系统软件" : "设备软件",
      release_id: release?.id,
      environment: environment || "",
      registered_at: projectDateTimeNow(data),
      performer: defaultUpgradePerformer(data),
      reason: release?.name || (issueId ? `处理：${entityName(data, "issues", issueId)}` : ""),
      target_version: "",
      targets: objectId ? [(data.devices.some(row => row.device_id === objectId) ? "devices:" : "systems:") + objectId] : issueId && !release && initialScope !== "system"
        ? related(data, "issues", issueId, "devices").map(
            (d) => "devices:" + d.device_id,
          )
        : [],
      issueIds: issueId ? [issueId] : [],
    }),
    [error, setError] = useState(""),
    [targetPaste, setTargetPaste] = useState(""),
    [targetMessage, setTargetMessage] = useState("");
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const hardwareKind = draft.kind === "设备软件" || draft.kind === "嵌入式程序";
  // 按台账的设备分组（实施范围）一键全选；未归组设备单列一组。
  const deviceGroups = hardwareKind ? [
    ...data.scopes.filter(scope => scope.active !== false).map(scope => ({ id: scope.scope_id, name: scope.name,
      devices: data.devices.filter(device => device.scope_id === scope.scope_id) })),
    { id: "", name: "未分组设备", devices: data.devices.filter(device => !device.scope_id || !data.scopes.some(scope => scope.scope_id === device.scope_id)) },
  ].filter(group => group.devices.length) : [];
  const objects =
    draft.kind === "设备软件" || draft.kind === "嵌入式程序"
      ? data.devices.map((d) => ({
          id: "devices:" + d.device_id,
          label: `${deviceName(d)} · ${d.nameplate || d.kind} · 当前 ${upgradeObjectVersion(d, versionField("devices", draft.kind), undefined) || "未填写"}`,
        }))
      : data.systems
          .filter((s) => s.record_kind !== "设备网络")
          .map((s) => ({
            id: "systems:" + s.record_id,
            label: [s.service_name || "未命名系统", s.instance_key, s.endpoint_name,
              `当前 ${upgradeObjectVersion(s, "current_version", draft.environment) || "未填写"}`].filter(Boolean).join(" · "),
          }));
  return (
    <Modal
      title={release ? `添加${environment}部署批次` : "登记单次升级"}
      subtitle={release ? `${release.name} · ${release.package}` : "先明确范围，随后逐对象登记实际结果"}
      onClose={onClose}
      wide
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            let first;
            commit((d) => {
              first = createDetailedUpgrade(d, draft)[0];
            }, "建立升级批次");
            onSaved(first);
          } catch (e) {
            setError(e.message);
          }
        }}
      >
        <div className="form-body">
          <div className="form-grid">
            <Field label="升级类别">
              <select
                value={draft.kind}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, kind: e.target.value, targets: [], environment: ["系统软件", "服务组件"].includes(e.target.value) ? environment || "" : "" }))
                }
              >
                {(release ? ["系统软件", "服务组件"] : ["设备软件", "嵌入式程序", "系统软件", "服务组件"]).map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </Field>
            <Field label="目标版本" required>
              <input
                value={draft.target_version}
                onChange={(e) => set("target_version", e.target.value)}
              />
            </Field>
            <Field label="部门"><input value={draft.department || ""} onChange={e => set("department", e.target.value)} placeholder="如 RCS、WMS、硬件" /></Field>
            <Field label="序号（可选）"><input value={draft.sequence || ""} onChange={e => set("sequence", e.target.value)} placeholder="留空自动编号" /></Field>
            {["系统软件", "服务组件"].includes(draft.kind) && <Field label="本次升级环境" required>
              <select required value={draft.environment || ""} disabled={Boolean(release)} onChange={e => set("environment", e.target.value)}>
                <option value="">请选择环境</option>{RELEASE_ENVIRONMENTS.map(value => <option key={value}>{value}</option>)}
              </select>
            </Field>}
            <IssueDateTimeField label="登记时间" required data={data} value={draft.registered_at} onChange={value => set("registered_at", value)} hint={`项目时区 ${projectTimezone(data)}`} />
            <Field label="升级包 / 补丁包责任人"><input value={draft.publisher || ""} onChange={e => set("publisher", e.target.value)} placeholder="出包负责人，可与执行人不同" /></Field>
            <Field label="执行人" required hint={!members.length ? "当前项目没有在用成员，请先在项目资料与团队维护成员。" : undefined}>
              <select
                required
                value={draft.performer}
                onChange={(e) => set("performer", e.target.value)}
              >
                <option value="">请选择在用项目成员</option>
                {members.map((m) => (
                  <option key={m.member_id}>{m.name}</option>
                ))}
              </select>
            </Field>
            <Field label="升级原因" required wide>
              <textarea
                value={draft.reason}
                onChange={(e) => set("reason", e.target.value)}
              />
            </Field>
            {!release && <Field label="升级包 / 补丁包">
              <input
                value={draft.package || ""}
                onChange={(e) => set("package", e.target.value)}
              />
            </Field>}
            <Field label="更新内容" wide>
              <textarea
                value={draft.content || ""}
                onChange={(e) => set("content", e.target.value)}
              />
            </Field>
          </div>
          {hardwareKind && <div className="upgrade-target-quick">
            {deviceGroups.length > 0 && <div className="actions" role="group" aria-label="按设备分组选择">
              {deviceGroups.map(group => <Btn type="button" small key={group.id} onClick={() =>
                set("targets", [...new Set([...draft.targets, ...group.devices.map(device => "devices:" + device.device_id)])])}>
                全选 {group.name}（{group.devices.length}）</Btn>)}
            </div>}
            <div className="upgrade-batch-paste">
              <Field label="粘贴车号 / 设备编号 / SN 选择升级对象" wide>
                <textarea rows={2} value={targetPaste} onChange={e => setTargetPaste(e.target.value)} placeholder="如：12705、12706 24305" />
              </Field>
              <Btn type="button" small disabled={!targetPaste.trim()} onClick={() => {
                const { ids, unknown } = matchDevicesByText(data.devices, targetPaste);
                set("targets", [...new Set([...draft.targets, ...ids.map(id => "devices:" + id)])]);
                setTargetMessage(`已选入 ${ids.length} 台${unknown.length ? `；台账中未找到：${unknown.join("、")}` : ""}`);
                setTargetPaste("");
              }}>按编号选择</Btn>
            </div>
            {targetMessage && <Notice>{targetMessage}</Notice>}
          </div>}
          <Choices
            label="升级对象"
            items={objects}
            selected={draft.targets}
            onChange={(v) => set("targets", v)}
            bulk={objects.length > 8}
          />
          {!release && <Choices
            label="关联问题（可选）"
            items={data.issues.map((i) => ({
              id: i.issue_id,
              label: i.title || i.description,
            }))}
            selected={draft.issueIds}
            onChange={(v) => set("issueIds", v)}
          />}
          {error && <Notice tone="red">{error}</Notice>}
        </div>
        <footer>
          <span>已选 {draft.targets.length} 个对象</span>
          <Btn type="button" onClick={onClose}>
            取消
          </Btn>
          <Btn primary type="submit">
            建立升级批次
          </Btn>
        </footer>
      </form>
    </Modal>
  );
}
function UpgradeDetail({ row: initialRow, onClose }) {
  const { data, navigate, role } = useApp();
  const [result, setResult] = useState(null),
    [verifying, setVerifying] = useState(false),
    [run, setRun] = useState(null),
    [editing, setEditing] = useState(false),
    [selectedObjectId, setSelectedObjectId] = useState(initialRow.record_id),
    [batchResult, setBatchResult] = useState(false);
  const row = data.upgrades.find(item => item.record_id === selectedObjectId) || initialRow;
  const batch = row.batch_id
    ? data.upgrades.filter((u) => u.batch_id === row.batch_id)
    : [row];
  const targets = verificationTargets(data, row);
  const history = upgradeHistory(data, row);
  const systemGroup = upgradeScope(row) === "system" ? upgradeGroups(history)[0] : null;
  const readOnly = role === "项目总监";
  const scopedVerification = Boolean(row.release_id || row.system_id && RELEASE_ENVIRONMENTS.includes(row.environment));
  const canVerify = !scopedVerification || ["成功", "已回退"].includes(row.result);
  if (editing) return <UpgradeMetadata row={row} onClose={() => setEditing(false)} />;
  if (batchResult) return <UpgradeBatchResult batchId={row.batch_id} onClose={() => setBatchResult(false)} />;
  if (result)
    return <UpgradeResult row={result} onClose={() => setResult(null)} />;
  if (verifying)
    return (
      <VerificationLink upgrades={batch} onClose={() => setVerifying(false)} />
    );
  if (run) return <VerificationRun target={run} upgrade={row} onClose={() => setRun(null)} />;
  return (
    <Modal
      title="升级记录与验证"
      subtitle={[upgradeScope(row) === "system" ? row.environment : "", row.device_name || "历史对象待核对", row.batch_id || "旧记录"].filter(Boolean).join(" · ")}
      onClose={onClose}
      wide
    >
      <div className="form-body">
        <div className="section-heading"><h3>升级信息</h3>{!readOnly && <Btn small onClick={() => setEditing(true)}>编辑本条记录信息</Btn>}</div>
        <dl className="info-grid">
          <div><dt>序号</dt><dd>{row.sequence || "未填写"}</dd></div>
          <div><dt>部门</dt><dd>{row.department || "未填写"}</dd></div>
          <div><dt>升级包 / 补丁包责任人</dt><dd>{row.publisher || "未填写"}</dd></div>
          <div><dt>执行人</dt><dd>{row.performer || "未填写"}</dd></div>
          <div><dt>登记时间</dt><dd>{formatProjectDateTime(row.registered_at, data) || "未记录"}</dd></div>
          <div><dt>实际升级时间</dt><dd>{formatProjectDateTime(upgradeEnvironmentState(row).time, data) || "未记录"}</dd></div>
          <div>
            <dt>升级原因</dt>
            <dd>{row.reason || row.content || "待核对"}</dd>
          </div>
          <div>
            <dt>升级包 / 补丁包</dt>
            <dd className="upgrade-detail-text">{row.package || "未填写"}</dd>
          </div>
          <div>
            <dt>更新内容</dt>
            <dd className="upgrade-detail-text">{row.content || "未填写"}</dd>
          </div>
          <div>
            <dt>原记录说明</dt>
            <dd>{row.notes || "—"}</dd>
          </div>
        </dl>
        {systemGroup && <>
          <div className="upgrade-environment-summary">
            {RELEASE_ENVIRONMENTS.map(environment => <div key={environment}><h4>{environment}</h4><EnvironmentResult row={systemGroup.environments[environment]} data={data} /></div>)}
          </div>
          <details className="inspector-section" open>
            <summary>同一系统与升级包的全部记录（{history.length} 条）</summary>
            <p className="upgrade-history-note">每次尝试分别保留。选择记录查看当时信息；未填写环境的旧记录仍在这里。</p>
            <Table rows={history} columns={[
              { label: "序号", render: item => <button type="button" className="cell-link" aria-pressed={item.record_id === row.record_id} onClick={() => setSelectedObjectId(item.record_id)}>{item.sequence || item.record_id}</button> },
              { label: "环境", render: item => item.environment || "环境待核对" },
              { label: "结果 / 时间", render: item => <EnvironmentResult row={item} data={data} /> },
              { key: "after_version", label: "实际版本" },
              { key: "notes", label: "结果说明" },
            ]} />
          </details>
        </>}
        <div className="section-heading"><h3>本批次逐对象结果</h3>
          {!readOnly && pendingBatchRows(data, row.batch_id).length > 1 &&
            <Btn primary small onClick={() => setBatchResult(true)}>批量登记结果（{pendingBatchRows(data, row.batch_id).length} 个待登记）</Btn>}
        </div>
        <Table
          rows={batch}
          columns={[
            { label: "对象", render: u => <button type="button" className="cell-link" aria-pressed={u.record_id === row.record_id} onClick={() => setSelectedObjectId(u.record_id)}>{u.device_name}</button> },
            { key: "before_version", label: "升级前" },
            { key: "target_version", label: "目标" },
            { key: "after_version", label: "实际版本" },
            { label: "结果", render: (u) => <Tag>{u.result || "未核对"}</Tag> },
            {
              label: "操作",
              render: (u) =>
                !readOnly && u.batch_id && u.result === "待执行" ? (
                  <Btn small onClick={() => { setSelectedObjectId(u.record_id); setResult(u); }}>
                    登记结果
                  </Btn>
                ) : (
                  <span>
                    {formatProjectDateTime(u.completed_at || u.date, data)} · {u.performer}
                  </span>
                ),
            },
          ]}
        />
        {!row.release_id && <div className="linked-section">
          <h3>关联问题</h3>
          {related(data, "upgrades", row.record_id, "issues").map((i) => (
            <button
              className="trace-link"
              key={i.issue_id}
              onClick={() => navigate("issues", { issueId: i.issue_id })}
            >
              {i.title || i.description} · {i.status}
            </button>
          ))}
        </div>}
        {row.release_id && <Btn small onClick={() => navigate("tests", { tab: "发布与验证", releaseId: row.release_id })}>查看共享发布</Btn>}
        <div className="section-heading">
          <h3>当前对象的验证进展</h3>
          {!readOnly && <Btn onClick={() => setVerifying(true)}>关联或创建验证</Btn>}
        </div>
        {!canVerify && <Notice>登记该对象的升级成功或实际回退版本后，可提交本次验证结果。</Notice>}
        <Table
          rows={targets}
          columns={[
            { key: "name", label: "验证动作 / 用例" },
            {
              label: "主计划",
              render: (r) =>
                `${r.task?.wbs} · ${r.task?.owner_name} · ${r.task?.planned_finish}`,
            },
            {
              label: "结果与完成",
              render: (r) => {
                const s = upgradeVerificationState(
                  data,
                  row.record_id,
                  r.type,
                  r.id,
                );
                return (
                  <>
                    <Tag>{s.result}</Tag>
                    <small className="dep-sub">
                      {s.completed ? "已确认完成" : "未确认完成"}
                    </small>
                    {s.event && <small className="dep-sub">{s.event.business_date} · {s.event.performer_name} · {s.event.actual_version}{s.event.reason && ` · ${s.event.reason}`}</small>}
                  </>
                );
              },
            },
            {
              label: "操作",
              render: (r) => !readOnly && <Btn small disabled={!canVerify} onClick={() => setRun(r)}>登记验证</Btn>,
            },
          ]}
        />
        {scopedVerification && <details className="inspector-section">
          <summary>本对象的环境验证历史</summary>
          <Table rows={data.quantities.filter(event => event.execution_kind === "发布验证" && event.upgrade_id === row.record_id).reverse()} columns={[
            { key: "business_date", label: "日期" }, { key: "actual_version", label: "验证版本" },
            { label: "动作 / 用例", render: event => targets.find(target => target.type === event.verification_type && target.id === event.verification_id)?.name || "历史验证项" },
            { key: "test_result", label: "结果" }, { key: "performer_name", label: "执行人" },
            { label: "执行确认", render: event => event.work_confirmed ? "已确认" : "未确认" }, { key: "reason", label: "说明" },
          ]} />
        </details>}
        <p className="section-footnote">
          升级结果、验证结果、问题状态、阻隔状态分别保存。只有人工登记成功或实际回退版本才更新对象当前版本。
        </p>
      </div>
      <footer>
        <Btn onClick={onClose}>关闭</Btn>
      </footer>
    </Modal>
  );
}
function UpgradeMetadata({ row, onClose }) {
  const { data, commit } = useApp();
  const [draft, setDraft] = useState(() => ({ ...row }));
  const [error, setError] = useState("");
  const set = (key, value) => setDraft(current => ({ ...current, [key]: value }));
  return <Modal title="编辑升级记录信息" subtitle={row.device_name} onClose={onClose} wide>
    <form onSubmit={event => {
      event.preventDefault();
      try { commit(d => saveUpgradeMetadata(d, row.record_id, draft), "更新升级记录信息"); onClose(); }
      catch (err) { setError(err.message); }
    }}>
      <div className="form-body form-grid">
        <Field label="序号"><input value={draft.sequence || ""} onChange={e => set("sequence", e.target.value)} /></Field>
        <Field label="部门"><input value={draft.department || ""} onChange={e => set("department", e.target.value)} /></Field>
        <Field label="升级包 / 补丁包责任人"><input value={draft.publisher || ""} onChange={e => set("publisher", e.target.value)} /></Field>
        <Field label="升级包 / 补丁包" hint={row.release_id ? "包编号由共享发布维护。" : undefined}>
          <input value={draft.package || ""} readOnly={Boolean(row.release_id)} onChange={e => set("package", e.target.value)} />
        </Field>
        <Field label="更新内容" wide><textarea value={draft.content || ""} onChange={e => set("content", e.target.value)} /></Field>
        <Field label="升级原因" wide><textarea value={draft.reason || ""} onChange={e => set("reason", e.target.value)} /></Field>
        <Field label="原记录说明" wide><textarea value={draft.notes || ""} onChange={e => set("notes", e.target.value)} /></Field>
        <p className="section-footnote span2">执行结果、版本、环境与实际时间保留原记录。新一次升级或回退请建立新的升级记录。</p>
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer><Btn type="button" onClick={onClose}>取消</Btn><Btn primary type="submit">保存记录信息</Btn></footer>
    </form>
  </Modal>;
}

function UpgradeBatchResult({ batchId, onClose }) {
  const { data, commit, notify } = useApp();
  const members = upgradePerformers(data);
  const rows = pendingBatchRows(data, batchId);
  const first = rows[0];
  const [shared, setShared] = useState(() => ({
    after_version: first?.target_version || "", completed_at: projectDateTimeNow(data),
    performer: defaultUpgradePerformer(data, first?.performer), notes: "",
  }));
  const [exceptions, setExceptions] = useState({});
  const [paste, setPaste] = useState({ text: "", result: "失败" });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const setException = (id, patch) => setExceptions(current => {
    const next = { ...current, [id]: { ...current[id], ...patch } };
    if (next[id].result === "成功" && !next[id].after_version && !next[id].notes) delete next[id];
    return next;
  });
  const resultOf = id => exceptions[id]?.result || "成功";
  const counts = Object.fromEntries(BATCH_RESULTS.map(result => [result, rows.filter(row => resultOf(row.record_id) === result).length]));
  if (!rows.length) return <Modal title="批量登记升级结果" onClose={onClose}><div className="form-body"><Notice>本批次没有待登记结果的对象。</Notice></div></Modal>;
  return <Modal wide title="批量登记升级结果" subtitle={`${first.package || first.kind} · 目标 ${first.target_version} · ${rows.length} 个待登记`} onClose={onClose}>
    <form onSubmit={event => {
      event.preventDefault();
      try {
        let saved;
        commit(d => { saved = finishUpgradeBatch(d, batchId, { ...shared, exceptions }); }, "批量登记升级结果");
        notify(`已登记：成功 ${saved.成功}、失败 ${saved.失败}、回退 ${saved.已回退}${saved.本次未执行 ? `；${saved.本次未执行} 个保留待执行` : ""}`);
        onClose();
      } catch (failure) { setError(failure.message); }
    }}>
      <div className="form-body">
        <Notice>未标出的对象均记为“成功”，版本按下方实际版本写入。只需标出失败、回退或本次未执行的对象。</Notice>
        <div className="form-grid">
          <Field label="实际升级后版本" required hint="默认等于目标版本，按现场核对修改。"><input required value={shared.after_version} onChange={e => setShared({ ...shared, after_version: e.target.value })} /></Field>
          <IssueDateTimeField label="实际升级时间" required data={data} value={shared.completed_at}
            onChange={value => setShared({ ...shared, completed_at: value })} hint={`项目时区 ${projectTimezone(data)}`} />
          <Field label="执行人" required><select required value={shared.performer} onChange={e => setShared({ ...shared, performer: e.target.value })}>
            <option value="">请选择在用项目成员</option>{members.map(m => <option key={m.member_id}>{m.name}</option>)}
          </select></Field>
          <Field label="结果说明（全部对象）"><input value={shared.notes} onChange={e => setShared({ ...shared, notes: e.target.value })} /></Field>
        </div>
        <div className="upgrade-batch-paste">
          <Field label="粘贴例外对象的车号 / 设备编号 / SN" wide>
            <textarea rows={2} value={paste.text} onChange={e => setPaste({ ...paste, text: e.target.value })} placeholder="如：12705、12706 24305" />
          </Field>
          <div className="actions">
            <select aria-label="例外结果" value={paste.result} onChange={e => setPaste({ ...paste, result: e.target.value })}>
              {BATCH_RESULTS.filter(r => r !== "成功").map(r => <option key={r}>{r}</option>)}
            </select>
            <Btn type="button" small disabled={!paste.text.trim()} onClick={() => {
              const { ids, unknown } = matchBatchRows(rows, data.devices, paste.text);
              for (const id of ids) setException(id, { result: paste.result });
              setMessage(`已标记 ${ids.length} 个为“${paste.result}”${unknown.length ? `；未在本批次找到：${unknown.join("、")}` : ""}`);
              setPaste({ ...paste, text: "" });
            }}>标记</Btn>
          </div>
        </div>
        {message && <Notice>{message}</Notice>}
        <p className="muted">成功 {counts.成功} · 失败 {counts.失败} · 已回退 {counts.已回退} · 本次未执行 {counts.本次未执行}</p>
        <div className="upgrade-batch-grid">
          <Table rows={rows} columns={[
            { key: "device_name", label: "对象" },
            { key: "before_version", label: "升级前" },
            { label: "结果", render: row => <select aria-label={`${row.device_name} 结果`} value={resultOf(row.record_id)}
              onChange={e => setException(row.record_id, { result: e.target.value })}>
              {BATCH_RESULTS.map(r => <option key={r}>{r}</option>)}</select> },
            { label: "实际版本", render: row => {
              const result = resultOf(row.record_id);
              if (result === "失败") return <span className="muted">保持 {row.before_version || "原版本"}</span>;
              if (result === "本次未执行") return <span className="muted">保留待执行</span>;
              return <input aria-label={`${row.device_name} 实际版本`} placeholder={result === "已回退" ? row.before_version || "回退后版本" : shared.after_version}
                value={exceptions[row.record_id]?.after_version || ""} onChange={e => setException(row.record_id, { after_version: e.target.value })} />;
            } },
            { label: "说明", render: row => resultOf(row.record_id) === "成功" && !exceptions[row.record_id]?.notes ? null :
              <input aria-label={`${row.device_name} 说明`} value={exceptions[row.record_id]?.notes || ""} onChange={e => setException(row.record_id, { notes: e.target.value })} /> },
          ]} />
        </div>
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer>
        <Btn type="button" onClick={onClose}>取消</Btn>
        <Btn primary type="submit">登记 {rows.length - counts.本次未执行} 个结果</Btn>
      </footer>
    </form>
  </Modal>;
}

function UpgradeResult({ row, onClose }) {
  const { today, data, commit } = useApp();
  const members = upgradePerformers(data);
  const [draft, setDraft] = useState({
      result: "",
      after_version: "",
      completed_at: projectDateTimeNow(data),
      performer: defaultUpgradePerformer(data, row.performer),
      notes: row.notes || "",
    }),
    [error, setError] = useState("");
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  return (
    <Modal
      title="登记升级结果"
      subtitle={[upgradeScope(row) === "system" ? row.environment : "", row.device_name, `原版本 ${row.before_version || "未知"}`].filter(Boolean).join(" · ")}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            commit(
              (d) => finishDetailedUpgrade(d, row.record_id, draft),
              "登记单个对象升级结果",
            );
            onClose();
          } catch (e) {
            setError(e.message);
          }
        }}
      >
        <div className="form-body form-grid">
          <Field label="实际结果" required>
            <select
              required
              value={draft.result}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  result: e.target.value,
                  after_version: e.target.value === "失败" ? row.before_version || "" : "",
                }))
              }
            >
              <option value="">请选择实际结果</option>
              {["成功", "失败", "已回退"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Field>
          <Field label="实际升级后版本" required={["成功", "已回退"].includes(draft.result)} hint={`目标 ${row.target_version}，请按现场核对填写。`}>
            <input
              required={["成功", "已回退"].includes(draft.result)}
              value={draft.after_version}
              onChange={(e) => set("after_version", e.target.value)}
            />
          </Field>
          <IssueDateTimeField label="实际升级时间" required data={data} value={draft.completed_at}
            onChange={value => set("completed_at", value)} hint={`项目时区 ${projectTimezone(data)}`} />
          <Field label="执行人" required hint={!members.length ? "当前项目没有在用成员，请先在项目资料与团队维护成员。" : undefined}>
            <select
              required
              value={draft.performer}
              onChange={(e) => set("performer", e.target.value)}
            >
              <option value="">请选择在用项目成员</option>
              {members.map((m) => (
                <option key={m.member_id}>{m.name}</option>
              ))}
            </select>
          </Field>
          <Field label="结果说明" wide>
            <textarea
              value={draft.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
          </Field>
          {upgradeScope(row) === "system" && row.environment && <p className="section-footnote span2">保存将更新{row.environment}的实际部署结果。成功或回退时，同步该环境的实际版本。</p>}
          {error && <Notice tone="red">{error}</Notice>}
        </div>
        <footer>
          <Btn type="button" onClick={onClose}>
            取消
          </Btn>
          <Btn primary type="submit">
            保存执行结果
          </Btn>
        </footer>
      </form>
    </Modal>
  );
}
function VerificationLink({ upgrades, fixedObject = false, onClose, onSaved }) {
  const { today, data, commit, role } = useApp();
  const [mode, setMode] = useState("已有动作"),
    [id, setId] = useState(""),
    [targets, setTargets] = useState(!fixedObject && upgrades.some(u => u.release_id) ? [] : upgrades.map(u => u.record_id)),
    [draft, setDraft] = useState({
      name: "",
      // TPL-8.2 只在采用参考计划且该节点仍有效时预选；否则由人员选择归属节点。
      parent_id: data.tasks.some(t => t.task_id === "TPL-8.2" && t.applicability === "适用" && t.status !== "已取消") ? "TPL-8.2" : "",
      owner_name: defaultUpgradePerformer(data),
      planned_start: today,
      planned_finish: today,
      detail: "",
    }),
    [error, setError] = useState("");
  const candidates =
    mode === "已有用例"
      ? data.tests
          .filter(
            (c) =>
              c.active === "是" &&
              !isDeployment(data.tasks.find((t) => t.task_id === c.task_id)),
          )
          .map((c) => ({
            id: c.record_id,
            label: `${c.content} · ${entityName(data, "tasks", c.task_id)}`,
          }))
      : availableActions(data)
          .filter((t) => t.measure === "完成确认" && !isDeployment(t))
          .map((t) => ({ id: t.task_id, label: actionLabel(data, t) }));
  return (
    <Modal
      title="关联或创建验证"
      subtitle={fixedObject ? `${upgrades[0].environment} · ${upgrades[0].device_name} · ${upgrades[0].after_version}` : "按对象选择验证范围，复用同一条任务或用例"}
      onClose={onClose}
      wide
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            if (!targets.length) throw Error("请选择本次验证的升级对象");
            if (mode === "新建动作" && role !== "项目经理")
              throw Error("新建计划动作由 PM 维护");
            let saved;
            commit(
              (d) => {
                const linked = linkVerification(
                  d,
                  targets,
                  mode === "新建动作"
                    ? { newTask: draft }
                    : { type: mode === "已有用例" ? "tests" : "tasks", id },
                );
                if (fixedObject) saved = verificationTargets(d, upgrades[0]).find(target => target.type === linked.type && target.id === linked.id);
              },
              "建立升级验证关联",
            );
            if (saved && onSaved) onSaved(saved);
            else onClose();
          } catch (e) {
            setError(e.message);
          }
        }}
      >
        <div className="form-body">
          {!fixedObject && <Choices
            label="验证哪些升级对象"
            items={upgrades.map((u) => ({
              id: u.record_id,
              label: `${u.device_name} · ${u.result}`,
            }))}
            selected={targets}
            onChange={setTargets}
          />}
          <Field label="验证来源">
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.target.value);
                setId("");
              }}
            >
              <option>已有动作</option>
              <option>已有用例</option>
              {role === "项目经理" && <option>新建动作</option>}
            </select>
          </Field>
          {mode === "新建动作" ? (
            <NewActionFields value={draft} onChange={setDraft} />
          ) : (
            <Field label="选择验证">
              <select value={id} onChange={(e) => setId(e.target.value)}>
                <option value="">请选择</option>
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {error && <Notice tone="red">{error}</Notice>}
        </div>
        <footer>
          <Btn type="button" onClick={onClose}>
            取消
          </Btn>
          <Btn primary type="submit">
            {fixedObject ? "保存关联并登记" : "保存验证关联"}
          </Btn>
        </footer>
      </form>
    </Modal>
  );
}
function VerificationRun({ target, upgrade, onClose }) {
  const { today, data, commit } = useApp();
  const members = upgradePerformers(data);
  const scoped = Boolean(upgrade.release_id || upgrade.system_id && RELEASE_ENVIRONMENTS.includes(upgrade.environment));
  const [draft, setDraft] = useState({
      result: "",
      date: today,
      performer: "",
      confirm: false,
      notes: "",
    }),
    [error, setError] = useState("");
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  return (
    <Modal title="登记验证" subtitle={[scoped ? upgrade.environment : "", upgrade.device_name, upgrade.after_version, target.name].filter(Boolean).join(" · ")} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            commit(
              (d) => recordVerification(d, target.type, target.id, { ...draft,
                upgradeId: scoped ? upgrade.record_id : undefined, environment: scoped ? upgrade.environment : undefined }),
              "登记升级验证结果",
            );
            onClose();
          } catch (e) {
            setError(e.message);
          }
        }}
      >
        <div className="form-body form-grid">
          <Field label="验证结果" required>
            <select
              required
              value={draft.result}
              onChange={(e) => set("result", e.target.value)}
            >
              <option value="">请选择实际结果</option>
              {["通过", "失败", "受阻"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Field>
          <Field label="执行日期">
            <input
              type="date"
              value={draft.date}
              onChange={(e) => set("date", e.target.value)}
            />
          </Field>
          <Field label="执行人" required hint={!members.length ? "当前项目没有在用成员，请先在项目资料与团队维护成员。" : undefined}>
            <select
              required
              value={draft.performer}
              onChange={(e) => set("performer", e.target.value)}
            >
              <option value="">请选择在用项目成员</option>
              {members.map((m) => (
                <option key={m.member_id}>{m.name}</option>
              ))}
            </select>
          </Field>
          <Field label="验证说明" wide>
            <textarea
              value={draft.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
          </Field>
          <label className="inline-check span2">
            <input
              type="checkbox"
              checked={draft.confirm}
              onChange={(e) => set("confirm", e.target.checked)}
            />
            {scoped ? "确认本次环境验证已执行完毕" : "确认本验证工作已完成"}
          </label>
          <p className="section-footnote span2">
            {scoped ? "此确认只记录本次升级对象及环境的验证。问题关闭、阻隔解除、计划完成由各自入口确认。" : "问题关闭及阻隔解除仍需分别确认。复测继续使用同一任务或用例。"}
          </p>
          {error && <Notice tone="red">{error}</Notice>}
        </div>
        <footer>
          <Btn type="button" onClick={onClose}>
            取消
          </Btn>
          <Btn primary type="submit">
            保存验证结果
          </Btn>
        </footer>
      </form>
    </Modal>
  );
}
