import { projectChoices } from "./project-options.mjs";
import React, { useMemo, useState } from "react";
import { ExternalLink, Folder, Server, Check, Plus, Download, Upload } from "lucide-react";
import { useApp } from "./store.jsx";
import { schema, idKey, uid } from "./data.mjs";
import { EditForm, newDefaults, CORE } from "./forms.jsx";
import { Deployment } from "./Deployment.jsx";
import { ManageOptionsButton } from "./ProjectOptions.jsx";
import { DeviceImport } from './DeviceImport.jsx';
import { downloadDeviceTemplate } from './device-import-template.mjs';
import { deviceName } from "./deployment.mjs";
import { DeviceDetail } from "./DeviceWork.jsx";
import { Upgrades } from "./Upgrades.jsx";
import { SiteWifiSettings } from "./SiteWifi.jsx";
import { NetworkProfiles } from "./NetworkProfiles.jsx";
import { effectiveNetworkConfig, networkProfile } from "./network-profiles.mjs";
import { deviceWifi, usesSiteWifi } from "./site-wifi.mjs";
import { actionConfigs, configTasks, entity, entityName } from "./linked-work.mjs";
import { buildDeviceIndex, searchDevices } from "./device-search.mjs";
import { HardwareScopes } from "./HardwareScopes.jsx";
import {
  hardwareCategories,
  isHardwareScope,
  scopeNetworkPolicy,
  deviceCategory,
  deviceCategories,
  scopeCategory,
  deviceNetworkPolicy,
  networkStatus,
} from "./hardware.mjs";
import {
  Btn,
  AddBtn,
  Tabs,
  Table,
  Tag,
  Modal,
  Field,
  Notice,
  Empty,
} from "./ui.jsx";
const configs = {
  project: {
    title: "项目资料与团队",
    description: "范围明确，协作有据。",
    tabs: [
      ["info", "基本资料"],
      ["members", "成员与联系人", "添加成员或联系人"],
      ["scopes", "项目范围", "添加项目范围"],
      ["staffing", "进退场安排", "安排人员进退场"],
    ],
  },
  devices: {
    title: "硬件实施",
    description: "按硬件对象安排任务，跟踪数量、质量与问题。",
    tabs: [
      ["deployment", "实施任务"],
      ["devices", "硬件台账"],
      ["hardware_network", "硬件网络信息"],
      ["site_records", "安装位置与设备分配"],
      ["upgrades", "升级记录"],
    ],
  },
  setup: {
    title: "系统部署准备",
    description: "服务器、网络、系统安装与基础配置，沿用同一套计划和配置记录。",
    tabs: [["systems", "系统与网络"]],
  },
  materials: {
    title: "物料与到货",
    description: "掌握物料批次，提前处理到货偏差。",
    tabs: [
      ["materials", "合同与补充物料", "添加物料"],
      ["deliveries", "到货批次", "登记到货批次"],
    ],
  },
  documents: {
    title: "资料与交接",
    description: "文件留在共享空间，交付进展汇聚在这里。",
    tabs: [
      ["documents", "资料与共享文件夹"],
      ["handover", "交付资料"],
      ["training", "客户培训"],
    ],
  },
};
const columns = {
  members: ["name", "role", "organization", "email", "phone"],
  scopes: [
    "name",
    "kind",
    "hardware_category",
    "network_policy",
    "device_model",
    "planned_quantity",
    "unit",
    "navigation",
    "batch_name",
  ],
  devices: [
    "vehicle_no",
    "nameplate",
    "sn",
    "implementation_batch",
    "current_version",
    "arrival_date",
  ],
  materials: [
    "name",
    "material_code",
    "model",
    "contract_quantity",
    "ordered_quantity",
    "supplement_quantity",
    "unit",
  ],
  deliveries: [
    "name",
    "batch",
    "planned_quantity",
    "received_quantity",
    "usable_quantity",
    "planned_date",
    "actual_date",
  ],
  systems: [
    "service_name",
    "instance_key",
    "endpoint_name",
    "ip",
    "port",
    "url",
  ],
  site_records: [
    "record_kind",
    "item",
    "station",
    "stu",
    "aisle",
    "position",
    "notes",
  ],
  upgrades: ["date", "kind", "package", "content", "performer"],
  documents: ["name", "kind", "category", "owner", "version_date", "status"],
  training: ["content", "trainer", "audience", "date", "register_link"],
  staffing: ["person", "position", "work", "arrival", "departure"],
  attendance: ["name", "date", "planned", "actual", "tomorrow"],
  resource_week: ["date", "demand", "people", "remark"],
};
export function CatalogPage({ type, embedded = false }) {
  const { data, navigate, commit, role, selection, notify } = useApp();
  const conf = configs[type];
  const [tab, setTab] = useState(
      conf.tabs.some(([key]) => key === selection?.tab)
        ? selection.tab
        : conf.tabs[0][0],
    ),
    [edit, setEdit] = useState(() => {
      if (!selection?.recordId) return null;
      const table = type === "documents" ? "documents"
        : type === "setup" || (type === "devices" && selection.tab === "hardware_network") ? "systems"
        : type === "devices" && selection.tab === "devices" ? "devices"
        : null;
      const row = table && entity(data, table, selection.recordId);
      return row ? { table, row } : null;
    }),
    [presets, setPresets] = useState(false),
    [batch, setBatch] = useState(false),
    [categories, setCategories] = useState(() => type === "devices" && !!selection?.openScopes),
    [category, setCategory] = useState(""),
    [search, setSearch] = useState(""),
    [configTaskId, setConfigTaskId] = useState(selection?.configTaskId || ""),
    [configDeviceId, setConfigDeviceId] = useState(selection?.configDeviceId || "");
  let table =
    tab === "handover"
      ? "documents"
      : tab === "hardware_network"
        ? "systems"
        : tab;
  const createLabel = conf.tabs.find(([key]) => key === tab)?.[2];
  const systemList = table === "systems";
  const query = search.trim().toLowerCase();
  const deviceIndex = useMemo(() => systemList ? buildDeviceIndex(data.devices, data.scopes, data.links) : null,
    [systemList, data.devices, data.scopes, data.links]);
  const matchedDevices = new Set(deviceIndex && query ? searchDevices(deviceIndex, { query }).map(device => device.id) : []);
  const scopedConfig = systemList && configTaskId;
  const records = scopedConfig ? actionConfigs(data, configTaskId, configDeviceId) : data[table] || [];
  let rows = records.filter(
    (r) =>
      !query || (systemList && matchedDevices.has(r.device_id)) ||
      Object.values(r).some(
        (v) =>
          typeof v === "string" &&
          v.toLowerCase().includes(query),
      ),
  );
  if (type === "devices") {
    if (table === "devices")
      rows = rows.filter(
        (r) => !category || deviceCategories(data,r).includes(category),
      );
    if (table === "systems")
      rows = rows.filter(
        (r) =>
          (scopedConfig || r.device_id || r.record_kind === "设备网络") &&
          (!category ||
            deviceCategories(
              data,
              data.devices.find((d) => d.device_id === r.device_id) || {},
            ).includes(category)),
      );
    if (table === "site_records" && category)
      rows = rows.filter(
        (r) =>
          (r.device_id
            ? deviceCategories(
                data,
                data.devices.find((d) => d.device_id === r.device_id) || {},
              )
            : [scopeCategory(
                data.scopes.find((s) => s.scope_id === r.scope_id),
              )]).includes(category),
      );
  }
  if (tab === "handover")
    rows = rows.filter(
      (r) => r.record_kind === "客户交付资料" && r.kind !== "文件夹",
    );
  const model = schema.tables.find((t) => t.key === table);
  const listKeys = tab === "hardware_network"
    ? ["service_name", "endpoint_name", "ip"]
    : columns[table] || [];
  const mapped = listKeys.map((key) => ({
    key,
    label: model?.fields.find((f) => f.key === key)?.label || key,
    ...(key === "vehicle_no"
      ? { label: "车号 / 设备编号", render: deviceName }
      : {}),
    ...(table==='devices'&&key==='nameplate'?{label:category==='机器人'?'铭牌型号':'车型 / 设备型号（选填）'}:{}),
    ...(key === "status" ? { render: (r) => <Tag>{r.status}</Tag> } : {}),
    ...(key === "planned_quantity"
      ? { render: (r) => r.planned_quantity ?? "—" }
      : {}),
  }));
  if (tab === "hardware_network")
    mapped.push(
      { label: "网段", render: r => networkProfile(data, r.network_profile_id)?.name || "独立填写" },
      { label: "子网掩码", render: r => effectiveNetworkConfig(data, r).subnet || "—" },
      { label: "网关", render: r => effectiveNetworkConfig(data, r).gateway || "—" },
    );
  if (table === "systems")
    mapped.push({
      label: "关联任务",
      render: (r) =>
        configTasks(data, r)
          .map((t) => t.wbs + " " + t.name)
          .join("、") || "静态配置 · 尚未关联",
    });
  if (tab === "hardware_network")
    mapped.push(
      { label: "无线网络", render: r => [deviceWifi(data, r).ssid, usesSiteWifi(data, r) && "现场共用"].filter(Boolean).join(" · ") || "—" },
      { label: "网络信息", render: r => networkStatus(effectiveNetworkConfig(data, r)) },
    );
  if (table === "devices")
    mapped.push({
      label: "入网与记录要求",
      render: (r) => deviceNetworkPolicy(data, r),
    });
  if (table === "systems")
    mapped.unshift({
      label: "关联设备",
      render: (r) =>
        r.device_id ? entityName(data, "devices", r.device_id) : "系统 / 服务",
    });
  if (table === "site_records")
    mapped.splice(
      0,
      mapped.length,
      ...[
        { key: "record_kind", label: "关系用途" },
        { key: "item", label: "位置或分配名称" },
        { key: "rack_region", label: "区域" },
        { key: "position", label: "位置编号" },
        {
          label: "关联对象",
          render: (r) =>
            r.device_id
              ? entityName(data, "devices", r.device_id)
              : r.scope_id
                ? entityName(data, "scopes", r.scope_id)
                : r.station || r.stu || "未指定",
        },
        {
          label: "分配数量",
          render: (r) => (r.quantity ? `${r.quantity} ${r.unit}` : "—"),
        },
        { key: "allocation_status", label: "安装 / 分配状态" },
      ],
    );
  if (table === "scopes")
    for (const col of mapped) {
      if (col.key === "hardware_category") col.render = (r) => (isHardwareScope(r) ? scopeCategory(r) : "—");
      if (col.key === "network_policy") col.render = (r) => (isHardwareScope(r) ? scopeNetworkPolicy(r) : "—");
    }
  if (table === "documents")
    mapped.push({
      label: "共享位置",
      render: (r) =>
        r.link ? (
          <a
            className="text-link"
            href={r.link}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
          >
            打开 <ExternalLink size={13} />
          </a>
        ) : (
          <span className="muted">待配置链接</span>
        ),
    });
  return (
    <>
      <div className={embedded ? "section-heading" : "page-heading"}>
        <div>
          {embedded ? <h2>{conf.title}</h2> : <h1>{conf.title}</h1>}
          <p>{conf.description}</p>
        </div>
        <div className="actions">
        {tab === "members" && <ManageOptionsButton type="memberRoles"/>}
        {type === "setup" && <ManageOptionsButton type="softwareSuggestions"/>}
        {type === "setup" ? (
          <AddBtn onClick={() => setPresets(true)}>添加推荐配置</AddBtn>
        ) : (
          tab !== "info" &&
          tab !== "scopes" &&
          tab !== "deployment" &&
          tab !== "hardware_network" &&
          tab !== "upgrades" && (
            <AddBtn
              onClick={() =>
                setEdit({ table, title: createLabel, row: { ...(newDefaults[table] || {}) } })
              }
            >
              {createLabel || (table === "documents" ? "添加资料" : table === "devices" ? "添加设备" : "添加记录")}
            </AddBtn>
          )
        )}
        </div>
      </div>
      {!embedded && (
        <Tabs
          items={conf.tabs}
          value={tab}
          onChange={(v) => {
            setTab(v);
            setSearch("");
            setConfigTaskId("");
            setConfigDeviceId("");
          }}
        />
      )}
      {type === "devices" && tab !== "upgrades" && (
        <div className="hardware-groups">
          <div className="hardware-category-list" aria-label="硬件分类">
            {["", ...hardwareCategories(data)].map((name) => (
              <button
                key={name || "all"}
                className={category === name ? "active" : ""}
                onClick={() => setCategory(name)}
              >
                {name || "全部硬件"}
              </button>
            ))}
          </div>
          <Btn onClick={() => setCategories(true)}>分类与实施范围</Btn>
        </div>
      )}
      {tab === "info" ? (
        <div className="project-info">
          <div className="section-heading">
            <h2>基本资料</h2>
            <Btn
              onClick={() => setEdit({ table: "project", row: data.project })}
            >
              编辑基本资料
            </Btn>
          </div>
          <dl className="info-grid">
            {[
              "name",
              "number",
              "customer",
              "location",
              "planned_start",
              "planned_finish",
              "timezone",
              "notes",
            ].map((k) => (
              <div key={k}>
                <dt>
                  {
                    schema.tables
                      .find((t) => t.key === "project")
                      .fields.find((f) => f.key === k)?.label
                  }
                </dt>
                <dd>{data.project[k] || "—"}</dd>
              </div>
            ))}
          </dl>
          <div className="info-footer">
            <h3>项目团队</h3>
            <div className="people">
              {data.members.map((m, i) => (
                <button onClick={() => { setTab("members"); setEdit({ table: "members", row: m }); }} key={m.member_id}>
                  <span className={"avatar a" + i}>{m.name.slice(0, 1)}</span>
                  <div>
                    <b title={m.name}>{m.name}</b>
                    <small title={m.role}>{m.role}</small>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : tab === "upgrades" ? (
        <Upgrades />
      ) : tab === "deployment" ? (
        <Deployment key={category} category={category} />
      ) : (
        <>
          {tab === "site_records" && (
            <div className="site-explanation">
              <h2>把固定设备放到明确的位置</h2>
              <p>
                PM
                确定范围和分配，实施人员维护现场位置与安装状态。记录货架、工作站、充电桩、固定外设的区域、位置编号和数量；部署动作负责工作进度，设备台账负责身份和版本。
              </p>
              <p>
                移动机器人可关联停车点、充电点、作业分组或业务服务范围；这些关系不代表固定安装位置，也不限制
                AGV 运行区域。旧机械测试分配记录继续保留。
              </p>
            </div>
          )}
          {tab === "hardware_network" && <NetworkProfiles />}
          <div className="catalog-toolbar">
            {tab === "hardware_network" && <b>设备网络</b>}
            <span className="muted">{rows.length} 条记录</span>
            {scopedConfig && <span role="status">按任务：{entityName(data, "tasks", configTaskId)}
              {configDeviceId ? ` · 设备：${entityName(data, "devices", configDeviceId)}` : ""}</span>}
            {scopedConfig && <Btn small onClick={() => { setConfigTaskId(""); setConfigDeviceId(""); }}>清除配置范围</Btn>}
            <div className="spacer" />
            <input
              className="search-input"
              aria-label="筛选当前列表"
              placeholder={systemList ? "搜索设备编号、SN、IP 或配置名称…" : "搜索当前列表…"}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {tab === "devices" && (
              <div className="actions">
                <Btn onClick={() => {
                  try {
                    downloadDeviceTemplate();
                  } catch (error) {
                    notify(`模板下载未能发起：${error.message}`);
                  }
                }}>
                  <Download size={16} aria-hidden="true" />
                  下载 Excel 模板
                </Btn>
                <Btn onClick={() => setBatch(true)}>
                  <Upload size={16} aria-hidden="true" />
                  导入设备清单
                </Btn>
              </div>
            )}
            {tab === "hardware_network" && <SiteWifiSettings />}
            {table === "systems" && (
              <Btn
                onClick={() =>
                  setEdit({
                    table: "systems",
                    row: {
                      ...newDefaults.systems,
                      ...(tab === "hardware_network"
                        ? { record_kind: "设备网络" }
                        : {}),
                    },
                  })
                }
              >
                {tab === "hardware_network" ? "登记设备网络" : "自定义配置"}
              </Btn>
            )}
          </div>
          {type === "documents" && tab === "documents" && (
            <div className="folder-strip">
              <Folder size={26} />
              <div>
                <b>共享文件夹与文件链接</b>
                <p>同一项目可以配置多个共享位置，文件夹不计作已提交资料。</p>
              </div>
              <Btn
                onClick={() =>
                  setEdit({
                    table: "documents",
                    row: { kind: "文件夹", record_kind: "项目信息资料" },
                  })
                }
              >
                配置共享位置
              </Btn>
            </div>
          )}
          {type === "setup" && !rows.length ? (
            <Empty
              title="选择本项目需要的系统配置"
              text="服务器、数据库、RCS、Redis 等来自原表的 20 个推荐项，可按部署范围选择。"
              action={
                <Btn primary onClick={() => setPresets(true)}>
                  选择推荐项
                </Btn>
              }
            />
          ) : (
            <>
            {tab === "scopes" && <Notice tone="teal">
              <div className="actions scope-owner-note">
                <span>项目范围统一在“硬件实施 → 分类与实施范围”维护：设置硬件分类、计划数量、入网要求并选择设备。这里只做查看，点一行可直接去修改。</span>
                <Btn small onClick={() => navigate("devices", { openScopes: true })}>去维护项目范围</Btn>
              </div>
            </Notice>}
            <Table
              rows={rows}
              columns={mapped}
              onRow={(r) => table === "scopes" && isHardwareScope(r)
                ? navigate("devices", { openScopes: true, scopeId: r.scope_id })
                : setEdit({ table, row: r })}
            />
            </>
          )}
          <p className="section-footnote">
            {tab === "members"
              ? "平台账号由云文档 userInfo 自动识别后绑定；本原型未连接登录接口。"
              : tab === "devices"
                ? "移动设备按实施批次查看，固定设备可填写安装位置。"
                : tab === "deliveries"
                  ? "接货只更新到货事实。开箱检查、入网与调试请在部署动作中记录。"
                  : tab === "systems"
                    ? "一条记录对应一个访问端点。推荐名称不表示实际已部署。"
                    : tab === "documents"
                      ? "仅登记链接与轻量元数据。需要先将文件放入有访问权限的共享文件夹。"
                      : ""}
          </p>
        </>
      )}
      {edit &&
        (edit.table === "project" ? (
          <ProjectForm onClose={() => setEdit(null)} />
        ) : edit.table === "devices" && edit.row.device_id ? (
          <DeviceDetail row={edit.row} onClose={() => setEdit(null)} />
        ) : (
          <EditForm {...edit} onClose={() => setEdit(null)} />
        ))}
      {presets && <PresetPicker onClose={() => setPresets(false)} />}
      {batch && <DeviceImport onClose={() => setBatch(false)} />}
      {categories && <HardwareScopes initialScopeId={selection?.scopeId || ""} onClose={() => setCategories(false)} />}
    </>
  );
}
function ProjectForm({ onClose }) {
  const { data, commit } = useApp();
  const [draft, setDraft] = useState({ ...data.project }),
    [error, setError] = useState("");
  return (
    <Modal title="编辑基本资料" onClose={onClose} wide>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            if (!draft.name || !draft.customer)
              throw Error("请填写项目名称和客户");
            if (draft.planned_start > draft.planned_finish)
              throw Error("项目计划日期倒置");
            commit(
              (d) => (d.project = { ...d.project, ...draft }),
              "更新项目资料",
            );
            onClose();
          } catch (e) {
            setError(e.message);
          }
        }}
      >
        <div className="form-body form-grid">
          {[
            "name",
            "number",
            "customer",
            "location",
            "planned_start",
            "planned_finish",
            "notes",
          ].map((k) => (
            <Field
              key={k}
              label={
                schema.tables
                  .find((t) => t.key === "project")
                  .fields.find((f) => f.key === k)?.label
              }
              wide={k === "notes"}
            >
              <input
                type={k.startsWith("planned_") ? "date" : "text"}
                value={draft[k] || ""}
                onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
              />
            </Field>
          ))}
          {error && <Notice tone="red">{error}</Notice>}
        </div>
        <footer>
          <Btn type="button" onClick={onClose}>
            取消
          </Btn>
          <Btn type="submit" primary>
            保存
          </Btn>
        </footer>
      </form>
    </Modal>
  );
}
function PresetPicker({ onClose }) {
  const { data, commit } = useApp();
  const available = projectChoices(data, "softwareSuggestions").map(name => schema.presets.find(p => p.name === name) || { name, preset_key: "project:" + name });
  const [selected, setSelected] = useState(new Set()),
    [error, setError] = useState("");
  return (
    <Modal
      title="添加推荐配置"
      subtitle="推荐项可在项目设置中维护，勾选后补充实际参数"
      onClose={onClose}
      wide
    >
      <div className="form-body">
        <div className="preset-grid">
          {available.map((p) => (
            <label
              key={p.preset_key}
              className={selected.has(p.preset_key) ? "selected" : ""}
            >
              <input
                type="checkbox"
                checked={selected.has(p.preset_key)}
                onChange={() =>
                  setSelected((prev) => {
                    const n = new Set(prev);
                    n.has(p.preset_key)
                      ? n.delete(p.preset_key)
                      : n.add(p.preset_key);
                    return n;
                  })
                }
              />
              <Server size={17} />
              <span>{p.name}</span>
            </label>
          ))}
        </div>
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer>
        <span>已选 {selected.size} 项</span>
        <Btn onClick={onClose}>取消</Btn>
        <Btn
          primary
          disabled={!selected.size}
          onClick={() => {
            try {
              commit((d) => {
                for (const p of available.filter((p) =>
                  selected.has(p.preset_key),
                ))
                  d.systems.push({
                    record_id: uid("SYS"),
                    record_kind: "待核对",
                    service_name: p.name,
                    preset_key: p.preset_key,
                    instance_key:
                      "实例" +
                      (d.systems.filter((r) => r.preset_key === p.preset_key)
                        .length +
                        1),
                    endpoint_name: "待配置",
                  });
              }, `添加 ${selected.size} 项系统配置`);
              onClose();
            } catch (e) {
              setError(e.message);
            }
          }}
        >
          添加所选
        </Btn>
      </footer>
    </Modal>
  );
}
