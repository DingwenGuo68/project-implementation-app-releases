import React, { useId, useMemo, useState, useRef } from "react";
import { isDirectRoot, isPlanSummary, isPlanActionNode } from '../data-model/engineering/rules.mjs';
import { schema, idKey, uid } from "./data.mjs";
import { categoryFromIssueTitle, normalizeIssueCategory } from "./issue-categories.mjs";
import { projectChoices, dictionaryFor, optionTypes } from "./project-options.mjs";
import { IssueMemberField } from "./IssueMemberField.jsx";
import { IssueDateTimeField } from "./IssueDateTimeField.jsx";
import { issuePeople } from "./issue-members.mjs";
import { projectDateTimeNow, projectDateTimeValue, projectTimezone } from "./project-time.mjs";
import { StepEditor } from "./UatSteps.jsx";
import { saveCaseDefinition } from "./test-case-workflow.mjs";
import { deviceWifi, isDeviceNetwork, siteWifi, usesSiteWifi } from "./site-wifi.mjs";
import { validateRow, prepareDeliveryRecord } from "./domain.mjs";
import { useApp } from "./store.jsx";
import { Modal, Field, Btn, Notice } from "./ui.jsx";
import { Choices, IssueRelations, ConfigRelations } from "./RelationFields.jsx";
import { comparePlanWbs, savePlanNode } from './project-config.mjs';
import { selectDraftPlanParent } from './plan-ui-state.mjs';
import { PlanDateNotice } from './PlanDateNotice.jsx';
import { isNetworkRecord, NETWORK_REQUIRED_FIELDS } from './network-fields.mjs';
import { effectiveNetworkConfig, networkProfile, networkProfiles, profileIpPrefix, resolveProfileIp } from './network-profiles.mjs';
import { networkAddressConflict } from './network-address-conflict.mjs';
import { withActualDefaults } from './task-actual-dates.mjs';
import { projectBusinessDay } from './project-time.mjs';
import {
  isHardwareScope,
  isConstructionScope,
  hardwareCategories,
  scopeCategory,
  saveHardwareScope,
  isRobotDevice,
  deviceModelLabel,
  deviceScopes,
  selectableDeviceScopes,
  saveDevice,
} from "./hardware.mjs";
import {
  saveIssue,
  saveConfig,
  saveSite,
  configTasks,
} from "./linked-work.mjs";
export const ISSUE_FEEDBACK_FIELDS = [
  "resolution", "resolved_at", "closed_at", "resolution_effect", "confirmed_by",
  "external_no", "resolution_workdays", "notes",
];
const ISSUE_CONTEXT_FIELDS = [
  "environment", "discovery_party", "phase", "next_action", "expected_release",
  "impact_scope", "responsible_org",
];
const ISSUE_TIME_FIELDS = ["reported_at", "occurred_at", "discovered_at", "resolved_at", "closed_at"];

export const CORE = {
  members: [
    "name",
    "role",
    "organization",
    "email",
    "phone",
    "department",
    "active",
  ],
  scopes: [
    "name",
    "kind",
    "hardware_category",
    "network_policy",
    "device_kind",
    "device_model",
    "planned_quantity",
    "unit",
    "navigation",
    "batch_name",
    "notes",
  ],
  devices: [
    "kind",
    "nameplate",
    "scope_id",
    "network_policy",
    "vehicle_no",
    "equipment_no",
    "sn",
    "mobility",
    "installed_location",
    "implementation_batch",
    "arrival_date",
    "current_version",
    "mac",
    "material_code",
    "software_identifier",
    "factory_version",
    "firmware_version",
    "notes",
  ],
  tasks: [
    "name",
    "parent_id",
    "owner_name",
    "planned_start",
    "planned_finish",
    "status",
    "actual_start",
    "actual_finish",
    "forecast_finish",
    "measure",
    "planned_quantity",
    "unit",
    "quantity_source",
    "detail",
  ],
  issues: [
    "reported_at",
    "severity",
    "title",
    "description",
    "root_cause",
    "issue_type",
    "proposer_name",
    "owner_name",
    "status",
    "temporary_solution",
    "permanent_solution",
  ],
  milestones: [
    "name",
    "planned_date",
    "forecast_date",
    "actual_date",
    "status",
    "owner_name",
    "conditions",
  ],
  materials: [
    "record_kind",
    "name",
    "material_code",
    "model",
    "kind",
    "unit",
    "contract_quantity",
    "ordered_quantity",
    "supplement_quantity",
    "notes",
  ],
  deliveries: [
    "material_id",
    "batch",
    "planned_quantity",
    "received_quantity",
    "usable_quantity",
    "planned_date",
    "actual_date",
    "shipment_no",
    "receiver_name",
    "shipment_method",
    "shipment_time",
    "notes",
  ],
  systems: [
    "record_kind",
    "service_name",
    "device_id",
    "instance_key",
    "endpoint_name",
    "ip",
    "mac",
    "current_version",
    "subnet",
    "gateway",
    "vlan",
    "ssid",
    "port",
    "url",
    "account",
    "credential_reference",
    "connection_notes",
    "notes",
  ],
  tests: ["task_id", "category", "content", "owner_id", "planned_date", "active", "notes"],
  documents: [
    "kind",
    "name",
    "filename",
    "link",
    "record_kind",
    "category",
    "owner",
    "provider",
    "version_date",
    "status",
    "submitted_at",
    "accepted_at",
    "notes",
  ],
  training: [
    "content",
    "trainer",
    "audience",
    "participants",
    "date",
    "register_link",
    "notes",
  ],
  staffing: ["work", "person", "position", "arrival", "departure", "notes"],
  attendance: [
    "record_kind",
    "name",
    "date",
    "planned",
    "actual",
    "tomorrow",
    "notes",
  ],
  resource_week: ["date", "demand", "people", "remark"],
  site_records: [
    "record_kind",
    "item",
    "rack_region",
    "position",
    "device_id",
    "scope_id",
    "quantity",
    "unit",
    "allocation_status",
    "task_id",
    "contractor",
    "hik_owner",
    "notes",
  ],
  upgrades: [
    "date",
    "kind",
    "package",
    "content",
    "publisher",
    "performer",
    "device_id",
    "notes",
  ],
  risks: [
    "name",
    "level",
    "module",
    "description",
    "owner",
    "response",
    "identified_date",
    "status",
    "notes",
  ],
  requests: [
    "record_kind",
    "name",
    "detail",
    "category",
    "urgency",
    "status",
    "owner",
    "raised_at",
    "notes",
  ],
  daily_records: [
    "record_kind",
    "date",
    "work_note",
    "today_plan",
    "today_actual",
    "next_plan",
    "coordination",
    "owner",
  ],
};
const special = {
  mobility: ["移动设备", "固定设备"],
  measure: ["完成确认", "数量"],
  quantity_source: ["手工数量", "逐项用例"],
  scope_kind: ["设备范围", "施工范围", "业务范围", "实施批次"],
};
const defaultDateFields = { tasks: "planned_start", issues: "occurred_at", daily_records: "date", training: "date", staffing: "arrival", attendance: "date", risks: "identified_date" };

export function EditForm({ table, row = {}, onClose, title, subtitle, fields, onSaved, onBack, suspended, secondaryAction, compact = false, inheritPlan = false }) {
  const { data, commit, role, today } = useApp();
  const errorRef = useRef(null);
  const categoryListId = useId();
  const categoryEdited = useRef(Boolean(row.issue_id));
  const editedPlan = useRef({});
  const issueCategories = useMemo(() => table === "issues" ? projectChoices(data,"issueKinds") : [], [table,data]);
  const legacyCategory = normalizeIssueCategory(row.issue_type);
  const sourceCategory = row.issue_id || !data.projectOptions?.inactive?.issueKinds?.includes(legacyCategory) ? legacyCategory : "";
  const model = schema.tables.find((t) => t.key === table);
  const dateField = defaultDateFields[table];
  const [draft, setDraft] = useState(() => (d => table === 'tasks' ? withActualDefaults(d, projectBusinessDay(data)) : d)({
      ...(!row[idKey(table)] && dateField ? { [dateField]: today } : {}),
      ...row,
      ...(!row[idKey(table)] && Object.fromEntries(Object.entries(row).filter(([field,value]) => data.projectOptions?.inactive?.[dictionaryFor(table,field)]?.includes(value)).map(([field])=>[field,""]))),
      ...(table === "issues" ? {
        issue_type: row.issue_id ? sourceCategory : categoryFromIssueTitle(row.title, issueCategories) || sourceCategory,
        ...(!row.issue_id ? {
          reported_at: row.reported_at || projectDateTimeNow(data),
          occurred_at: row.occurred_at || projectDateTimeNow(data),
        } : {}),
      } : {}),
      ...(table === 'devices' ? {_scopeIds: row._scopeIds || deviceScopes(data,row).filter(s=>selectableDeviceScopes(data).some(g=>g.scope_id===s.scope_id)).map(s=>s.scope_id)} : {}),
      ...(!inheritPlan && !row[idKey(table)] && ['issues','tasks','milestones'].includes(table)?{owner_name:row.owner_name||data.members.find(m=>m.role==='技术实施')?.name||data.members[0]?.name||'',...(table==='issues'?{proposer_name:data.members.find(m=>m.role===role)?.name||data.members[0]?.name||''}:{})}:{}),
      ...(table === "systems"
        ? {
            _taskIds: [
              ...new Set([
                ...(row._taskIds || []),
                ...configTasks(data, row).map((t) => t.task_id),
              ]),
            ],
            _existingTaskIds: configTasks(data, row).map((t) => t.task_id),
          }
        : {}),
    })),
    [error, setError] = useState(""),
    [more, setMore] = useState(false);
  const key = idKey(table);
  const sourceRun = table === "issues" && row._sourceRunId && data.quantities.find(e => e.record_id === row._sourceRunId);
  const profile = table === "systems" ? networkProfile(data, draft.network_profile_id) : undefined;
  const prefix = profile ? profileIpPrefix(profile) : [];
  let expandedIp = "";
  if (profile && draft.ip) {
    try {
      expandedIp = resolveProfileIp(profile, draft.ip);
    } catch {
      // Leave the preview empty while the address is incomplete or invalid.
    }
  }
  const addressCheck = table === "systems" && (profile ? expandedIp : draft.ip)
    ? networkAddressConflict(data, { ...draft, ip: profile ? expandedIp : draft.ip })
    : null;
  function changeAddressSource(current, profileId) {
    if (current.network_profile_id === profileId) return current;
    const previous = networkProfile(data, current.network_profile_id);
    const config = effectiveNetworkConfig(data, current);
    let ip = current.ip;
    if (previous && ip) {
      try {
        ip = resolveProfileIp(previous, ip);
      } catch {
        // A partial or out-of-range address must be entered again for the new source.
        ip = "";
      }
    }
    return { ...config, ip, network_profile_id: profileId };
  }
  const closingNow = table === "issues" && draft.status === "已关闭" &&
    data.issues.find(issue => issue.issue_id === row.issue_id)?.status !== "已关闭";
  const confirmFirst = closingNow && row.status === "已关闭";
  const group =
    table === "tasks" && isPlanSummary(row, data.tasks);
  const caseDrivenTask = table === "tasks" && row.test_completion_policy === "通过后完成";
  const caseManagedFields = ["measure", "planned_quantity", "unit", "quantity_source", "quantity_precision", "status", "actual_start", "actual_finish"];
  const robot = table === 'devices' && isRobotDevice(draft,data);
  const robotFields = ['vehicle_no','software_identifier','factory_version','firmware_version'];
  const base = (fields || CORE[table] || model.form_fields).filter(
    (k) =>
      !(
        group &&
        [
          "status",
          "actual_start",
          "actual_finish",
          "measure",
          "planned_quantity",
          "unit",
          "quantity_source",
        ].includes(k)
      ) && !(row.node_type === "大节点" && k==='parent_id')
        && !(table === 'devices' && !robot && robotFields.includes(k))
        && !(table === 'systems' && isDeviceNetwork(draft) && k === 'endpoint_name')
        && !(caseDrivenTask && caseManagedFields.includes(k)),
  );
  const extra = (model.form_fields || []).filter(
    (k) =>
      !base.includes(k) &&
      !(caseDrivenTask && caseManagedFields.includes(k)) &&
      !(table === "issues" && [...ISSUE_FEEDBACK_FIELDS, ...ISSUE_CONTEXT_FIELDS, "occurred_at", "discovered_at"].includes(k)) &&
      ![
        "secret",
        "remote_password",
        "platform_uid",
        "platform_account_id",
        ...(table==='devices'?['scope_id']:[]),
        ...(table === "issues" ? ["proposer_id", "owner_id"] : []),
      ].includes(k),
  );
  function save(e) {
    e.preventDefault();
    setError("");
    try {
      if (inheritPlan && role !== '项目经理') throw Error('测试任务排期由项目经理维护');
      if (inheritPlan && !draft.parent_id) throw Error('请先选择本项目的主归属节点');
      if (
        role === "技术实施" &&
        ["members", "scopes", "materials", "milestones"].includes(table)
      )
        throw Error("此项由 PM 维护，请切换为项目经理演示");
      const record = {
        ...draft,
        [key]: draft[key] || uid(table),
        updated_at: today,
      };
      for (const [field,value] of Object.entries(record)) {
        const dict = dictionaryFor(table, field);
        if (dict && value !== (row[key] ? row[field] : undefined) && data.projectOptions?.inactive?.[dict]?.includes(value))
          throw Error(optionTypes[dict].label+"已停用，请重新选择");
      }
      if (table === "tasks") {
        const p = data.tasks.find((t) => t.task_id === record.parent_id);
        record.node_type = record.node_type || "实施动作";
        record.applicability = "适用";
        record.major_no = p?.major_no ?? record.major_no;
        if (row.parent_id && record.parent_id !== row.parent_id)
          record.wbs = "";
        record.wbs =
          record.wbs ||
          `${p?.wbs}.${data.tasks.filter((t) => t.parent_id === p?.task_id).length + 1}`;
        record.quantity_precision = 0;
      }
      if (table === "issues") {
        for (const field of ISSUE_TIME_FIELDS) {
          if (record[field] && record[field] !== row[field]) record[field] = projectDateTimeValue(record[field], data, row[field]);
        }
        const category = normalizeIssueCategory(record.issue_type);
        if (category!==sourceCategory && data.projectOptions?.inactive?.issueKinds?.includes(category)) throw Error("此故障类别已停用");
        if (!category) throw Error("请选择或填写故障类别");
        record.issue_type = row.issue_id && category === normalizeIssueCategory(row.issue_type) ? row.issue_type : category;
        record.registered_at = record.registered_at || today;
        record.sequence = record.sequence || data.issues.length + 1;
      }
      if (table === "tests" && record.uat_steps?.some(step => !step.activity?.trim()))
        throw Error("请填写每个测试步骤的操作内容，或移除空白步骤");
      if (table === "devices" && record.mobility === "移动设备")
        record.installed_location = "";
      if (table === "systems" && isDeviceNetwork(record))
        record.use_site_wifi = usesSiteWifi(data, draft) ? "是" : "否";
      if (table === "deliveries") {
        Object.assign(record, prepareDeliveryRecord(data, record));
      }
      if (table === "scopes" && !isHardwareScope(record))
        for (const k of [
          "device_kind",
          "device_model",
          "planned_quantity",
          "unit",
          "navigation",
        ])
          record[k] = "";
      if (table === "issues" && !["已解决", "已关闭"].includes(record.status)) {
        record.resolved_at = null;
        record.closed_at = null;
      }
      if (table === "issues" && record.status === "已解决")
        record.closed_at = null;
      validateRow(table, record, data);
      commit(
        (d) => {
          if(table==='tasks') { savePlanNode(d,record); return; }
          if (table === "issues") {
            Object.assign(record, saveIssue(d, record, role));
            return;
          }
          if (table === "systems") {
            if (role !== "项目经理" && record._newTask)
              throw Error("新建计划动作由 PM 维护");
            saveConfig(d, record);
            return;
          }
          if (table === "site_records") {
            saveSite(d, record);
            return;
          }
          if (table === "scopes" && isHardwareScope(record)) {
            saveHardwareScope(d, {
              ...record,
              hardware_category:
                record.hardware_category || scopeCategory(record),
            });
            return;
          }
          if (table === 'devices') {
            if (role !== '项目经理') {
              const before=deviceScopes(d,row).filter(s=>selectableDeviceScopes(d).some(g=>g.scope_id===s.scope_id)).map(s=>s.scope_id).sort();
              if (JSON.stringify(before)!==JSON.stringify([...(record._scopeIds||[])].sort())) throw Error('所属硬件分组由 PM 维护');
            }
            saveDevice(d,record);
            return;
          }
          if (table === "tests") {
            Object.assign(record, saveCaseDefinition(d, record.task_id, record));
            return;
          }
          if (
            table === "devices" &&
            isConstructionScope(
              d.scopes.find((s) => s.scope_id === record.scope_id),
            )
          )
            throw Error("货架等施工范围不进入设备台账，请在实施任务维护");
          const existing = d[table].findIndex((r) => r[key] === record[key]);
          if (existing < 0) d[table].push(record);
          else d[table][existing] = record;
          if (table === "tasks") d.project.current_plan_version++;
        },
        `${row[key] ? "更新" : "添加"}${model.sheet.replace(/^\d+/, "")}`,
      );
      onSaved?.(record);
      onClose();
    } catch (e) {
      setError(e.message);
      requestAnimationFrame(() => errorRef.current?.scrollIntoView({block:'center'}));
    }
  }
  function field(k) {
    const f = model.fields.find((f) => f.key === k);
    if (!f) return null;
    if (table === "tests" && k === "owner_id") {
      const members = data.members.filter(member => member.active !== "否" || member.member_id === draft.owner_id);
      const known = members.some(member => member.member_id === draft.owner_id);
      const legacyValue = !known && draft.owner_name ? "__source_owner__" : "";
      return <Field key={k} label="用例负责人" hint="未单独指定时沿用测试任务负责人。">
        <select value={known ? draft.owner_id : legacyValue} onChange={event => {
          if (event.target.value === "__source_owner__") return;
          const member = members.find(item => item.member_id === event.target.value);
          setDraft(current => ({ ...current, owner_id: member?.member_id || "", owner_name: member?.name || "" }));
        }}>
          <option value="">沿用任务负责人</option>
          {legacyValue && <option value={legacyValue}>{draft.owner_name}（原记录）</option>}
          {members.map(member => <option key={member.member_id} value={member.member_id}>{member.name}{member.department ? ` · ${member.department}` : ""}</option>)}
        </select>
      </Field>;
    }
    if (table === "issues" && Object.hasOwn(issuePeople, k)) {
      return <IssueMemberField key={k} field={k} data={data} draft={draft}
        setDraft={setDraft} canCreate={role === "项目经理"} />;
    }
    if (table === "systems" && ["use_site_wifi", "network_profile_id"].includes(k)) return null;
    if (profile && ["subnet", "gateway"].includes(k)) return null;
    if (table === "systems" && usesSiteWifi(data, draft) && ["ssid", "credential_reference"].includes(k)) return null;
    if (table==='devices' && k==='scope_id') {
      const groups=selectableDeviceScopes(data);
      return <div className="span2" key={k}>
        <Choices label="所属硬件分组（选填）" items={groups.map(s=>({id:s.scope_id,label:`${s.name} · ${scopeCategory(s)}`}))} selected={draft._scopeIds||[]} disabledIds={role==='项目经理'?[]:groups.map(s=>s.scope_id)} onChange={ids=>setDraft(r=>({...r,_scopeIds:ids}))}/>
        <p className="section-footnote">用于分类、筛选和选择部署工作范围，可选多个分组；不代表固定安装区域，也不决定动作的计划归属。{!groups.length?' 尚无分组，可先保存设备，再由 PM 创建并分配。':role!=='项目经理'?' 分组由 PM 调整。':''}</p>
      </div>;
    }
    if (
      table === "scopes" &&
      !isHardwareScope(draft) &&
      [
        "device_kind",
        "device_model",
        "planned_quantity",
        "unit",
        "navigation",
      ].includes(k)
    )
      return null;
    if (
      table === "scopes" &&
      isConstructionScope(draft) &&
      ["device_kind", "device_model", "navigation", "network_policy"].includes(
        k,
      )
    )
      return null;
    if (
      table === "scopes" &&
      !isHardwareScope(draft) &&
      ["hardware_category", "network_policy"].includes(k)
    )
      return null;
    if (
      table === "devices" &&
      k === "installed_location" &&
      draft.mobility !== "固定设备"
    )
      return null;
    if (
      table === "tasks" &&
      ["planned_quantity", "unit", "quantity_source"].includes(k) &&
      draft.measure !== "数量"
    )
      return null;
    if (
      table === "issues" &&
      k === "resolved_at" &&
      !["已解决", "已关闭"].includes(draft.status)
    )
      return null;
    if (table === "issues" && k === "closed_at" && draft.status !== "已关闭")
      return null;
    if (table === "issues" && ISSUE_TIME_FIELDS.includes(k)) {
      return <IssueDateTimeField key={k} label={f.label} data={data} value={draft[k]}
        required={f.required} max={["occurred_at", "resolved_at", "closed_at"].includes(k) ? today + "T23:59" : undefined}
        hint={k === "reported_at" ? `按项目时区 ${projectTimezone(data)} 记录，精确到分钟。` : undefined}
        onChange={value => setDraft(current => ({ ...current, [k]: value }))} />;
    }
    if (
      table === "documents" &&
      draft.kind === "文件夹" &&
      [
        "filename",
        "status",
        "submitted_at",
        "accepted_at",
        "version_date",
      ].includes(k)
    )
      return null;
    let options = f.options?.map((v) => [v, v]);
    const dictionary = dictionaryFor(table,k);
    if (dictionary) options = projectChoices(data, dictionary, row[idKey(table)] ? row[k] : undefined).map(v => [v,v]);
    let label = f.label;
    if (table==='devices' && k==='nameplate') label=deviceModelLabel(draft,data);
    if (k === "device_id") label = "关联设备";
    if (k === "task_id") label = "关联任务";
    if (table === "documents" && k === "name") label = draft.kind === "文件夹" ? "文件夹名称" : "附件名称";
    if (table === "documents" && k === "link")
      label = draft.kind === "文件夹" ? "共享文件夹链接（粘贴地址栏链接）" : "文件链接（共享位置地址）";
    if (table === "systems" && ["endpoint_name", "mac", "vlan", "ssid"].includes(k))
      label = `${f.label.replace(/（选填）$/, "")}（选填）`;
    if (
      table === "systems" &&
      k === "current_version" &&
      draft.record_kind === "设备网络"
    )
      return null;
    if (
      table === "devices" &&
      ["current_version", "firmware_version"].includes(k) &&
      data.upgrades.some(
        (u) =>
          u.device_id === row.device_id && u.result && u.result !== "待执行",
      )
    )
      return (
        <Field key={k} label={label}>
          <input value={draft[k] || ""} readOnly />
          <small>当前版本由升级结果维护。</small>
        </Field>
      );
    if (
      table === "devices" &&
      k === "installed_location" &&
      data.site_records.some(
        (r) =>
          r.device_id === row.device_id &&
          r.record_kind === "固定设备安装" &&
          r.allocation_status !== "已撤销",
      )
    )
      return (
        <Field key={k} label={label}>
          <input value={draft[k] || ""} readOnly />
          <small>请在安装位置与设备分配中维护。</small>
        </Field>
      );
    if (k === "parent_id") {
      options = data.tasks
        .filter(
          (t) =>
            t.task_id !== draft.task_id &&
            (!draft.task_id || !isDescendant(t, draft.task_id, data.tasks)) &&
            (!inheritPlan || t.applicability === '适用' && t.status !== '已取消' && t.node_type !== '实施动作') &&
            !isDirectRoot(t) && t.measure !== "数量",
        )
        .sort(comparePlanWbs)
        .map((t) => [t.task_id, t.wbs + " " + t.name]);
      label = "主归属节点";
    }
    if (k === "task_id")
      options = data.tasks
        .filter(
          (t) =>
            table !== "tests" ||
            (t.quantity_source === "逐项用例" && t.category !== "设备部署"),
        )
        .map((t) => [t.task_id, t.wbs + " " + t.name]);
    if (k === "device_id")
      options = data.devices.map((t) => [
        t.device_id,
        t.vehicle_no || t.equipment_no,
      ]);
    if (k === "material_id")
      options = data.materials.map((t) => [
        t.record_id,
        t.name + " · " + t.unit,
      ]);
    if (k === "scope_id")
      options = data.scopes
        .filter(
          (s) =>
            table !== "devices" ||
            (s.kind === "设备范围" && !isConstructionScope(s)),
        )
        .map((s) => [s.scope_id, s.name]);
    if (table === "site_records" && k === "task_id")
      options = data.tasks
        .filter((t) => isPlanActionNode(t, data.tasks))
        .map((t) => [t.task_id, `${t.wbs} ${t.name}`]);
    if (
      table === "systems" &&
      k === "current_version" &&
      row.record_id &&
      data.upgrades.some(
        (u) =>
          u.system_id === row.record_id && u.result && u.result !== "待执行",
      )
    )
      return (
        <Field key={k} label={label}>
          <input value={draft[k] || ""} readOnly />
          <small>当前版本由升级结果维护。</small>
        </Field>
      );
    if (
      [
        "owner_name",
        "proposer_name",
        "receiver_name",
        "performer_name",
      ].includes(k)
    )
      options = data.members.map((m) => [m.name, m.name]);
    if (table === "scopes" && k === "kind")
      options = special.scope_kind.map((v) => [v, v]);
    if (table === "issues" && k === "issue_type") {
      const categories = [...new Set([...issueCategories, sourceCategory].filter(Boolean))];
      return <Field key={k} label={label} required hint="可从故障名称带入类别，也可自行选择或输入。">
        <input required list={categoryListId} value={draft.issue_type}
          placeholder="选择或输入故障类别"
          onChange={event => {
            categoryEdited.current = true;
            const value = event.target.value;
            setDraft(previous => ({ ...previous, issue_type: value }));
          }} />
        <datalist id={categoryListId}>
          {categories.map(value => <option key={value} value={value} />)}
        </datalist>
      </Field>;
    }
    if (!options && special[k] && k !== "kind")
      options = special[k].map((v) => [v, v]);
    if (table === "scopes" && k === "hardware_category")
      return (
        <Field key={k} label={label}>
          <input
            list="scope-hardware-categories"
            value={draft[k] || ""}
            onChange={(e) => setDraft((r) => ({ ...r, [k]: e.target.value }))}
          />
          <datalist id="scope-hardware-categories">
            {projectChoices(data,"hardwareGroups").map((v) => (
              <option value={v} key={v} />
            ))}
          </datalist>
        </Field>
      );
    if (table === 'devices' && k === 'kind') return <Field key={k} label="设备类型" required>
      <input list="project-device-types" value={draft.kind||''} placeholder="选择或填写本项目设备类型" onChange={e=>setDraft(r=>({...r,kind:e.target.value}))}/>
      <datalist id="project-device-types">{projectChoices(data,"deviceKinds").map(v=><option key={v} value={v}/>)}</datalist>
    </Field>;
    const multiline = [
      "description",
      "detail",
      "content",
      "notes",
      "resolution",
      "root_cause",
      "temporary_solution",
      "permanent_solution",
      "work_note",
      "connection_notes",
      "coordination",
    ].includes(k);
    const wide = multiline || table === "issues" && k === "title";
    const numeric = ["number", "integer"].includes(f.type);
    const update = value => {
      if (inheritPlan && ['planned_start', 'planned_finish', 'owner_name'].includes(k)) editedPlan.current[k] = true;
      if (inheritPlan && k === 'parent_id') {
        const parent = data.tasks.find(t => t.task_id === value);
        const owner = parent && data.members.find(member => member.active !== '否' &&
          (parent.owner_id ? member.member_id === parent.owner_id : member.name === parent.owner_name));
        const edited = { ...editedPlan.current };
        setDraft(d => ({
          ...selectDraftPlanParent(d, parent || { task_id: '' }, edited),
          ...(!edited.owner_name ? { owner_name: owner?.name || '' } : {}),
        }));
        return;
      }
      if (table === "tasks" && k === "status") {
        setDraft(d => withActualDefaults({ ...d, status: value }, projectBusinessDay(data)));
        return;
      }
      const suggest = table === "issues" && k === "title" && !categoryEdited.current;
      setDraft(d => ({
        ...(table === "systems" && k === "record_kind" && !isNetworkRecord({ record_kind: value })
          ? changeAddressSource(d, "")
          : d),
        [k]: value,
        ...(suggest ? { issue_type: categoryFromIssueTitle(value, issueCategories) || sourceCategory } : {}),
      }));
    };
    return (
      <Field
        label={profile && prefix.length && k === "ip" ? "IP 地址或尾段" : label}
        required={table==='devices'&&k==='nameplate'?robot:table==='systems'&&NETWORK_REQUIRED_FIELDS.includes(k)?isNetworkRecord(draft):f.required}
        key={k}
        wide={wide}
        hint={
          dictionary ? "项目经理可在「项目设置 → 项目选项」预先添加名称。" : k === "ip" && addressCheck?.error
            ? <span className="red-text">{addressCheck.error}</span>
            : k === "ip" && addressCheck?.warning
            ? addressCheck.warning
            : profile && k === "ip"
            ? (expandedIp
                ? `完整地址 ${expandedIp}`
                : prefix.length
                  ? `共用前缀 ${prefix.join(".")}．可输入剩余部分或完整地址。`
                  : `填写 ${profile.start_ip} 至 ${profile.end_ip} 内的完整地址。`)
            : table === "issues" && k === "external_no"
              ? "可填写原 OA 客诉单号。"
            : k === "credential_reference"
            ? "访问或无线密码填写受控凭据入口；普通列表与导出不带出密码明文。"
            : table === "deliveries" && k === "actual_date"
              ? "实收时填写。未来时间请填预计到达。"
            : table === "systems" && k === "endpoint_name"
              ? "仅在需要区分网卡或访问用途时填写；同一设备可记录多个 IP。"
              : table === "systems" && k === "ssid"
                ? "使用无线网络时填写；VLAN 与 SSID 是独立配置，按现场实际情况填写。"
            : k === "parent_id"
              ? "保持唯一主归属，可在计划结构中调整节点与层级。"
              : null
        }
      >
        {dictionary && optionTypes[dictionary].suggest ? <>
          <input list={categoryListId+k} value={draft[k] || ""} onChange={e=>update(e.target.value)} placeholder="选择或填写"/>
          <datalist id={categoryListId+k}>{options.map(([v])=><option key={v} value={v}/>)}</datalist>
        </> : options ? (
          <select
            value={draft[k] ?? ""}
            onChange={(e) => update(e.target.value)}
          >
            <option value="">请选择</option>
            {options.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        ) : multiline ? (
          <textarea
            rows={3}
            value={draft[k] ?? ""}
            onChange={(e) => update(e.target.value)}
          />
        ) : (
          <input
            type={f.type === "date" ? "date" : numeric ? "number" : "text"}
            step={numeric ? "any" : undefined}
            value={draft[k] ?? ""}
            onInput={f.type==='date'?e=>update(e.currentTarget.value):undefined}
            onChange={(e) =>
              update(
                numeric && e.target.value !== ""
                  ? Number(e.target.value)
                  : e.target.value,
              )
            }
          />
        )}
      </Field>
    );
  }
  return (
    <Modal
      suspended={suspended}
      title={
        title ||
        (confirmFirst ? "确认关闭问题" : `${row[key] ? "编辑" : "添加"}${model.sheet.replace(/^\d+/, "")}`)
      }
      subtitle={subtitle || "演示填写 · 保存后更新相关页面"}
      onClose={onClose}
      wide
    >
      <form onSubmit={save}>
        <div className="form-body">
          {caseDrivenTask && <Notice>本任务由具体测试用例推进，共 {data.tests.filter(test => test.task_id === row.task_id && test.active === "是").length} 条有效用例。完成数量和状态随测试结果自动更新。</Notice>}
          {sourceRun && <Notice>来源执行 · 第 {sourceRun.attempt} 轮 · {sourceRun.test_result} · {sourceRun.business_date} · {sourceRun.performer_name}。保存后可从问题详情回看本轮明细。</Notice>}
          {table === 'issues' && <IssueRelations draft={draft} setDraft={setDraft} deviceOnly initiallyCollapsed={compact}/>}
          {table === "systems" && isNetworkRecord(draft) && <>
            {(networkProfiles(data).length > 0 || draft.network_profile_id) &&
              <Field label="地址配置来源">
                <select value={draft.network_profile_id || ""} onChange={e => {
                  const id = e.target.value;
                  setDraft(current => changeAddressSource(current, id));
                }}>
                  <option value="">独立填写 IP、掩码与网关</option>
                  {draft.network_profile_id && !profile && <option value={draft.network_profile_id}>网段已不可用，请重新选择</option>}
                  {networkProfiles(data).map(p => <option key={p.id} value={p.id}>
                    {p.name} · {p.start_ip}–{p.end_ip}
                  </option>)}
                </select>
              </Field>}
            <Notice>{profile
              ? `沿用「${profile.name}」的掩码 ${profile.subnet}、网关 ${profile.gateway}。填入设备 IP 或尾段后保存。`
              : "填写 IP、掩码、网关。MAC、VLAN 及无线信息按需填写。可在「硬件网络信息」中设置共用网段。"
            }</Notice>
          </>}
          {table === "systems" && isDeviceNetwork(draft) && <>
            <Field label="无线网络配置来源" hint="有线或独立无线网络可按实际选用独立配置。">
              <select value={usesSiteWifi(data, draft) ? "是" : "否"} onChange={e => setDraft(prev => ({ ...prev, use_site_wifi: e.target.value }))}>
                <option value="是" disabled={!siteWifi(data).ssid}>使用现场 Wi-Fi{siteWifi(data).ssid ? ` · ${siteWifi(data).ssid}` : "（待设置）"}</option>
                <option value="否">独立配置（含有线）</option>
              </select>
            </Field>
            {usesSiteWifi(data, draft) && <p className="section-footnote">
              现场 SSID {deviceWifi(data, draft).ssid} · 密码凭据入口 {deviceWifi(data, draft).credentialReference || "待设置"}
            </p>}
          </>}
          <div className="form-grid">
            {base.map(k => <React.Fragment key={k}>{field(k)}{table === 'tasks' && k === 'planned_finish' && <PlanDateNotice task={draft} />}</React.Fragment>)}
            {more && extra.map(field)}
          </div>
          {table === "tests" && <StepEditor steps={draft.uat_steps || []} onChange={uat_steps=>setDraft(prev=>({...prev,uat_steps}))}/>}
          {table === "issues" && <>
            <section className="issue-timing-fields">
              <h3>发生与发现时间</h3>
              <div className="form-grid">{["occurred_at", "discovered_at"].map(field)}</div>
            </section>
            <details className="compact-record-details" open={["已解决", "已关闭"].includes(draft.status)}>
              <summary>补充信息与处理记录</summary>
              <div className="form-grid">{[...ISSUE_CONTEXT_FIELDS, ...ISSUE_FEEDBACK_FIELDS].map(field)}</div>
            </details>
          </>}
          {table === "issues" && (compact ? <details className="compact-record-details"><summary>任务关联与进度影响（选填）</summary>
            <IssueRelations draft={draft} setDraft={setDraft} relationsOnly/>
          </details> : <IssueRelations draft={draft} setDraft={setDraft} relationsOnly/>)}
          {table === "systems" && (compact ? <details className="compact-record-details"><summary>查看和调整关联动作</summary>
            <ConfigRelations draft={draft} setDraft={setDraft} />
          </details> : <ConfigRelations draft={draft} setDraft={setDraft} />)}
          {extra.length > 0 && (
            <button
              type="button"
              className="link-btn more-fields"
              onClick={() => setMore(!more)}
            >
              {more ? "收起" : "展开"}{compact ? "详细信息" : "其他原表字段"}（{extra.length}）
            </button>
          )}
          {error && <div ref={errorRef} role="alert"><Notice tone="red">{error}</Notice></div>}
        </div>
        <footer>
          <span>数据仅保存在当前浏览器</span>
          {onBack&&<Btn type="button" onClick={onBack}>返回批量导入</Btn>}
          {secondaryAction && <Btn type="button" onClick={secondaryAction.onClick}>{secondaryAction.label}</Btn>}
          <Btn type="button" onClick={onClose}>
            取消
          </Btn>
          <Btn primary type="submit">
            {closingNow ? "确认关闭问题" : "保存"}
          </Btn>
        </footer>
      </form>
    </Modal>
  );
}
function isDescendant(t, id, tasks) {
  let p = t.parent_id,
    seen = new Set();
  while (p && !seen.has(p)) {
    if (p === id) return true;
    seen.add(p);
    p = tasks.find((t) => t.task_id === p)?.parent_id;
  }
  return false;
}
export const newDefaults = {
  members: { role: "技术实施", active: "是" },
  scopes: { kind: "设备范围", unit: "台" },
  tasks: {
    status: "未开始",
    measure: "完成确认",
    parent_id: "",
    planned_finish: "",
    owner_name: "",
  },
  devices: {},
  site_records: {
    record_kind: "固定设备安装",
    allocation_status: "待安装",
    quantity: 1,
    unit: "台",
  },
  issues: {
    severity: "P2",
    status: "待处理",
    issue_type: "",
    proposer_name: "李工",
  },
  milestones: { status: "未达成", owner_name: "张经理" },
  materials: { record_kind: "合同物料", unit: "台" },
  documents: { kind: "文件", record_kind: "客户交付资料", status: "待提交" },
  tests: {
    task_id: "",
    active: "是",
    category: "外部接口",
    planned_date: "",
  },
  daily_records: { record_kind: "实施记录", owner: "李工" },
  systems: { record_kind: "服务器" },
  training: {},
  staffing: {},
  attendance: { record_kind: "个人出勤" },
  risks: { status: "跟踪中" },
};
