import React, { useRef, useState } from "react";
import { BatchNetworkEditor } from "./BatchNetworkEditor.jsx";
import { effectiveNetworkConfig, networkProfile } from "./network-profiles.mjs";
import { useApp } from "./store.jsx";
import { EditForm, newDefaults } from "./forms.jsx";
import { Btn, Modal, Field, Table, Tag, Notice, Tabs } from "./ui.jsx";
import { Choices, DevicePicker, IssueImpactPreview } from "./RelationFields.jsx";
import { overdue } from "./domain.mjs";
import { deviceName } from "./deployment.mjs";
import { SiteWifiSettings } from "./SiteWifi.jsx";
import { deviceWifi, usesSiteWifi } from "./site-wifi.mjs";
import { currentTaskStatus, holdProgress } from './progress-impact.mjs';
import { WorkRecords } from './WorkRecords.jsx';
import { initialWorkKind, quickNetworkEntry, workKindTabs } from './work-entry.mjs';
import { IssueDeviceRelations } from './IssueDeviceRelations.jsx';
import { deviceIdentityDetails, isOpenDeviceIssue } from './device-search.mjs';
import {
  isHardwareScope,
  isConstructionScope,
  isRobotDevice,
  deviceNetworkPolicy,
  recordsNetwork,
  networkComplete,
  networkStatus,
  deviceScopes,
} from "./hardware.mjs";
import {
  related,
  taskDevices,
  actionConfigs,
  actionLabel,
  entityName,
  linkObjects,
  configTasks,
  verificationState,
  upgradeVerificationState,
} from "./linked-work.mjs";

export function RelatedIssues({ type, id, hardwareReturn }) {
  const { data, navigate } = useApp();
  const rows = related(data, type, id, "issues");
  return (
    <div className="linked-section">
      <h3>
        关联问题 <small>{rows.length}</small>
      </h3>
      {type === 'devices' && <div className="device-problem-actions"><span>未解决 {rows.filter(isOpenDeviceIssue).length} · 已解决/关闭 {rows.filter(i => ['已解决', '已关闭'].includes(i.status)).length}</span>
        <Btn type="button" small onClick={() => navigate('issues', { deviceId: id })}>查看该设备全部问题</Btn></div>}
      {rows.length ? (
        <div className="related-list">
          {rows.map((i) => (
            <button
              key={i.issue_id}
              onClick={() => navigate("issues", { issueId: i.issue_id, hardwareReturn })}
            >
              <span>
                <b>{i.title || i.description}</b>
                <small>
                  {i.owner_name || "待分配"} ·{" "}
                  {i.impact_scope || "未填写影响范围"}
                </small>
              </span>
              <span>
                <Tag>{i.status}</Tag>
                {overdue(i, data) && <Tag tone="red">超时</Tag>}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">暂无关联问题</p>
      )}
    </div>
  );
}
export function RecordIssue({ taskId, deviceIds = [], planEntry = false, hardwareReturn, returnDirectly = false, onClose }) {
  const { data, commit, navigate } = useApp();
  const savedRef = useRef(null);
  const [saved, setSaved] = useState(null);
  const compact = deviceIds.length > 0;
  const [mode, setMode] = useState("新建问题"),
    [existing, setExisting] = useState(""),
    [devices, setDevices] = useState(deviceIds),
    [block, setBlock] = useState(false),
    [progressImpact, setProgressImpact] = useState(false),
    [error, setError] = useState(""),
    [editing, setEditing] = useState(compact);
  const task = data.tasks.find((t) => t.task_id === taskId);
  const availableDevices = taskId ? taskDevices(data, taskId) : data.devices;
  const showDevicePicker = !planEntry || availableDevices.length > 0;
  const originDevices = data.devices.filter(device => deviceIds.includes(device.device_id));
  const deviceLabels = originDevices.map(device => [device.equipment_no, deviceName(device)].filter((v,i,a) => v && a.indexOf(v) === i).join(" · "));
  if (saved) return <Modal title="已记录问题" subtitle={saved.title || saved.description} onClose={onClose}>
    <footer>
      <Btn onClick={onClose}>继续登记</Btn>
      <Btn primary onClick={() => navigate("issues", { issueId: saved.issue_id,
        hardwareReturn: { ...hardwareReturn,
          deviceId: hardwareReturn.deviceId || (saved._deviceIds?.length === 1 ? saved._deviceIds[0] : "") } })}>查看本问题</Btn>
    </footer>
  </Modal>;
  const editor = (
      <EditForm
        table="issues"
        title="记录问题"
        subtitle={compact ? [task && `${task.wbs} ${task.name}`, deviceLabels.join("、")].filter(Boolean).join(" · ") : undefined}
        compact={compact}
        suspended={compact && mode === "关联已有问题"}
        secondaryAction={compact ? { label: "关联已有问题", onClick: () => setMode("关联已有问题") } : undefined}
        row={{
          ...newDefaults.issues,
          issue_type: planEntry ? "" : originDevices.length && originDevices.every(device => isRobotDevice(device, data)) ? "机器人" : "硬件",
          owner_name: compact ? task?.owner_name : undefined,
          phase: task
            ? `${task.major_no} · ${entityName(data, "tasks", task.parent_id || task.task_id)}`
            : "",
          _taskIds: taskId ? [taskId] : [],
          _originTaskId: taskId,
          _deviceIds: devices,
        }}
        onSaved={hardwareReturn && !returnDirectly ? row => { savedRef.current = row; setSaved(row); } : undefined}
        onClose={() => { if (!savedRef.current) onClose(); }}
      />
    );
  if (editing && !compact) return editor;
  const cancelAssociation = compact ? () => { setError(""); setMode("新建问题"); } : onClose;
  return <>
    {compact && editor}
    {(!compact || mode === "关联已有问题") && <Modal
      title={compact ? "关联已有问题" : "记录问题"}
      subtitle={task ? actionLabel(data, task) : "关联当前设备"}
      onClose={cancelAssociation}
      wide
    >
      <div className="form-body">
        {!compact && <Tabs
          items={["新建问题", "关联已有问题"]}
          value={mode}
          onChange={setMode}
        />}
        {mode === "新建问题" ? (
          <p>{showDevicePicker ? "自动带入当前动作、计划归属和所选设备。" : "自动带入当前计划任务，可在问题清单继续跟进。"}</p>
        ) : (
          <>
            <Field label="选择已有问题">
              <select
                value={existing}
                onChange={(e) => setExisting(e.target.value)}
              >
                <option value="">请选择问题</option>
                {data.issues.map((i) => (
                  <option key={i.issue_id} value={i.issue_id}>
                    {i.title || i.description} · {i.status}
                  </option>
                ))}
              </select>
            </Field>
            {showDevicePicker && <DevicePicker
              devices={availableDevices}
              origin={!!taskId}
              selected={devices}
              onChange={setDevices}
            />}
            {taskId && (
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={block}
                  onChange={(e) => setBlock(e.target.checked)}
                />
                该问题阻止当前动作继续执行
              </label>
            )}
            {taskId && <label className="inline-check"><input type="checkbox" checked={progressImpact} onChange={e=>setProgressImpact(e.target.checked)}/>这项工作需要重新检查（暂不计入当前完成进度）</label>}
            {existing && taskId && <IssueImpactPreview draft={{ issue_id: existing, _taskIds: [taskId], _blockingTaskIds: block ? [taskId] : [], _progressHoldTaskIds: progressImpact ? [taskId] : [] }}/>}
          </>
        )}
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer>
        <Btn onClick={cancelAssociation}>{compact ? "返回新建问题" : "取消"}</Btn>
        <Btn
          primary
          onClick={() => {
            if (mode === "新建问题") {
              setEditing(true);
              return;
            }
            try {
              if (!existing) throw Error("请选择已有问题");
              commit((d) => {
                if ((block || progressImpact) && ['已关闭','已作废'].includes(d.issues.find(i => i.issue_id === existing)?.status)) throw Error('问题关闭后不能新增阻隔或复核要求');
                if (taskId)
                  linkObjects(
                    d,
                    "issues",
                    existing,
                    "tasks",
                    taskId,
                    block ? "阻隔" : "关联",
                  );
                for (const id of devices)
                  linkObjects(d, "issues", existing, "devices", id, "影响");
                if(taskId&&progressImpact)holdProgress(d,existing,taskId);
              }, "关联已有问题");
              onClose();
            } catch (e) {
              setError(e.message);
            }
          }}
        >
          {mode === "新建问题" ? "填写问题" : "保存关联"}
        </Btn>
      </footer>
    </Modal>}
  </>;
}
export function WorkContent({ taskId, initialDeviceId, onClose }) {
  const {data} = useApp();
  const task = data.tasks.find(t => t.task_id === taskId);
  const [kind, setKind] = useState(() => initialWorkKind(data, task));
  if (!task) return <Modal title="关联工作内容" onClose={onClose}><div className="form-body"><Notice>原动作不存在，请返回计划核对。</Notice></div></Modal>;
  const kinds = workKindTabs(data, task);
  if (kind === '网络信息') return <NetworkWorkContent taskId={taskId} initialDeviceId={initialDeviceId} onClose={onClose} kind={kind} onKind={setKind}/>;
  return <Modal title="填写工作记录" subtitle={actionLabel(data, task)} onClose={onClose} wide>
    <div className="form-body">
      <Tabs items={kinds} value={kind} onChange={setKind}/>
      <WorkRecords key={kind} taskId={taskId} kind={kind} initialDeviceId={initialDeviceId}/>
    </div><footer><Btn onClick={onClose}>完成</Btn></footer>
  </Modal>;
}
function NetworkWorkContent({ taskId, initialDeviceId, onClose, kind, onKind }) {
  const { data, commit, navigate, role } = useApp();
  const task = data.tasks.find((t) => t.task_id === taskId);
  const entry = quickNetworkEntry(data, taskId, initialDeviceId);
  const [edit, setEdit] = useState(() => role === '项目总监' ? null : entry.draft),
    [selected, setSelected] = useState([]),
    [linking, setLinking] = useState(false),
    [deviceFilter, setDeviceFilter] = useState(initialDeviceId || ""),
    [batch, setBatch] = useState(false),
    [error, setError] = useState("");
  const devices = taskDevices(data, taskId);
  const scope = data.scopes.find((s) => s.scope_id === task?.scope_id);
  const hardware = isHardwareScope(scope) || devices.length > 0;
  const construction = isConstructionScope(scope);
  const all = [...new Map([...actionConfigs(data, taskId), ...entry.records].map(row => [row.record_id, row])).values()];
  const rows = deviceFilter
    ? all.filter((s) => s.device_id === deviceFilter)
    : all;
  const create = (device) =>
    setEdit({
      record_kind: device ? "设备网络" : "系统软件",
      service_name: device ? deviceName(device) : "",
      device_id: device?.device_id || "",
      instance_key: device ? deviceName(device) : "",
      endpoint_name: "",
      _taskIds: [taskId],
    });
  if (batch) return <BatchNetworkEditor taskId={taskId} onClose={() => setBatch(false)} />;
  if (edit)
    return (
      <EditForm
        table="systems"
        row={{ ...edit, _taskIds: [taskId] }}
        title="填写网络信息"
        subtitle={[actionLabel(data, task), edit.device_id && entityName(data, "devices", edit.device_id)].filter(Boolean).join(" · ")}
        fields={["record_kind", "service_name", "instance_key", "ip", "subnet", "gateway", "endpoint_name", "mac", "vlan", "ssid"]}
        compact
        secondaryAction={{ label: "查看记录列表", onClick: () => setEdit(null) }}
        onClose={() => setEdit(null)}
      />
    );
  return (
    <Modal
      title="填写工作记录"
      subtitle={actionLabel(data, task)}
      onClose={onClose}
      wide
    >
      <div className="form-body">
        <Tabs items={workKindTabs(data, task)} value={kind} onChange={onKind}/>
        <div className="section-heading">
          <h3>{hardware ? "按实际入网要求填写" : "系统与网络"}</h3>
          <div className="actions">
            {!construction && devices.length > 1 && role !== '项目总监' &&
              <Btn primary onClick={() => setBatch(true)}>批量填写 IP</Btn>}
            <Btn onClick={() => setLinking(!linking)}>关联现有配置</Btn>
            <Btn
              primary
              disabled={
                construction ||
                (hardware &&
                  (!deviceFilter ||
                    !recordsNetwork(
                      deviceNetworkPolicy(
                        data,
                        devices.find((d) => d.device_id === deviceFilter),
                      ),
                    )))
              }
              onClick={() =>
                create(devices.find((d) => d.device_id === deviceFilter))
              }
            >
              新增配置端点
            </Btn>
          </div>
        </div>
        {hardware && (
          <Notice>
            {construction
              ? "货架施工不适用网络信息。已有历史配置可查看核对；任务数量与质量在实施任务中记录。"
              : "入网与是否记录由人员决定。先选择具体设备；客户负责且不记录 IP 的设备不计为资料缺失，可在设备资料中调整要求。"}
          </Notice>
        )}
        {hardware && !construction && <SiteWifiSettings />}
        {linking && (
          <div className="linked-section">
            <Choices
              label="可关联配置"
              items={data.systems
                .filter((s) => !all.some((r) => r.record_id === s.record_id))
                .map((s) => ({
                  id: s.record_id,
                  label: `${s.service_name} · ${s.endpoint_name} · ${s.ip || "待填写"}`,
                }))}
              selected={selected}
              onChange={setSelected}
            />
            <Btn
              disabled={!selected.length}
              onClick={() => {
                try {
                  commit((d) => {
                    for (const id of selected)
                      linkObjects(
                        d,
                        "tasks",
                        taskId,
                        "systems",
                        id,
                        "工作内容",
                      );
                  }, "关联工作配置");
                  setSelected([]);
                  setLinking(false);
                } catch (e) {
                  setError(e.message);
                }
              }}
            >
              保存配置关联
            </Btn>
          </div>
        )}
        <Field label="按设备查看">
          <select
            value={deviceFilter}
            onChange={(e) => setDeviceFilter(e.target.value)}
          >
            <option value="">全部设备及系统</option>
            {devices.map((d) => (
              <option value={d.device_id} key={d.device_id}>
                {deviceName(d)}
              </option>
            ))}
          </select>
        </Field>
        <Table
          rows={rows}
          onRow={setEdit}
          columns={[
            {
              label: "设备 / 系统",
              render: (r) =>
                r.device_id
                  ? entityName(data, "devices", r.device_id)
                  : r.service_name,
            },
            { key: "endpoint_name", label: "网卡 / 访问端点" },
            { key: "ip", label: "IP 地址" },
            { label: "网段", render: r => networkProfile(data, r.network_profile_id)?.name || "独立填写" },
            { label: "无线网络", render: r => [deviceWifi(data, r).ssid, usesSiteWifi(data, r) && "现场共用"].filter(Boolean).join(" · ") || "—" },
            { key: "mac", label: "网卡 MAC" },
            {
              label: "填写状态",
              render: (r) => <span>{networkStatus(effectiveNetworkConfig(data, r))}</span>,
            },
            {
              label: "操作",
              render: (r) => (
                <Btn
                  small
                  onClick={(e) => {
                    e.stopPropagation();
                    setEdit(r);
                  }}
                >
                  编辑配置
                </Btn>
              ),
            },
          ]}
        />
        {devices.length > 0 && (
          <>
            <h3 className="linked-section">逐设备填写情况</h3>
            <Table
              rows={devices.filter(
                (d) => !deviceFilter || d.device_id === deviceFilter,
              )}
              columns={[
                { label: "设备", render: deviceName },
                { key: "nameplate", label: "车型 / 型号" },
                {
                  label: "入网与记录要求",
                  render: (d) => deviceNetworkPolicy(data, d),
                },
                {
                  label: "配置填写",
                  render: (d) => {
                    const cs = all.filter((s) => s.device_id === d.device_id);
                    const policy = deviceNetworkPolicy(data, d);
                    if (!recordsNetwork(policy))
                      return policy === "无需入网"
                        ? "无需入网"
                        : "客户负责 · 不要求记录";
                    if (policy === "待确认" && !cs.length)
                      return "待人员确认要求";
                    return `${cs.filter(r => networkComplete(effectiveNetworkConfig(data, r))).length} / ${cs.length} 个端点信息完整`;
                  },
                },
                {
                  label: "操作",
                  render: (d) => (
                    <Btn
                      small
                      disabled={!recordsNetwork(deviceNetworkPolicy(data, d))}
                      onClick={() => create(d)}
                    >
                      增加网络端点
                    </Btn>
                  ),
                },
              ]}
            />
          </>
        )}
        <p className="section-footnote">
          一台设备可以有多个网卡或用途端点。IP
          已填写仅表示配置有记录，通信检查仍需执行人员确认。
        </p>
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer>
        <Btn
          onClick={() =>
            navigate("devices", {
              tab: hardware ? "hardware_network" : "systems",
              configTaskId: taskId,
              configDeviceId: deviceFilter,
            })
          }
        >
          打开共享配置列表
        </Btn>
        <Btn onClick={onClose}>完成</Btn>
      </footer>
    </Modal>
  );
}
export function DeviceDetail({ row, onClose }) {
  const { data, navigate } = useApp();
  const [edit, setEdit] = useState(false),
    [network, setNetwork] = useState(null),
    [issue, setIssue] = useState(false);
  const current =
    data.devices.find((d) => d.device_id === row.device_id) || row;
  if (edit)
    return (
      <EditForm table="devices" row={current} onClose={() => setEdit(false)} />
    );
  if (network)
    return (
      <EditForm
        table="systems"
        row={network}
        onClose={() => setNetwork(null)}
      />
    );
  if (issue)
    return (
      <RecordIssue
        deviceIds={[row.device_id]}
        onClose={() => setIssue(false)}
      />
    );
  return (
    <Modal
      title={deviceName(current)}
      subtitle={current.nameplate || current.kind}
      onClose={onClose}
      wide
    >
      <div className="form-body">
        <p className="device-identity-line">{deviceIdentityDetails(current)}</p>
        <dl className="info-grid">
          <div><dt>所属硬件分组</dt><dd>{deviceScopes(data,current).map(s=>s.name).join('、')||'未分组（可选）'}</dd></div>
          <div>
            <dt>当前软件版本</dt>
            <dd>{current.current_version || "未填写"}</dd>
          </div>
          <div>
            <dt>当前嵌入式版本</dt>
            <dd>{current.firmware_version || "未核对"}</dd>
          </div>
          <div>
            <dt>主网卡 MAC（台账）</dt>
            <dd>{current.mac || "未填写"}</dd>
          </div>
          <div>
            <dt>入网与记录要求</dt>
            <dd>{deviceNetworkPolicy(data, current)}</dd>
          </div>
        </dl>
        <div className="section-heading">
          <h3>网络端点</h3>
          <Btn
            disabled={!recordsNetwork(deviceNetworkPolicy(data, current))}
            onClick={() =>
              setNetwork({
                record_kind: "设备网络",
                device_id: row.device_id,
                service_name: deviceName(current),
                instance_key: deviceName(current),
                endpoint_name: "",
              })
            }
          >
            增加网络端点
          </Btn>
        </div>
        <Table
          rows={data.systems.filter((s) => s.device_id === row.device_id)}
          onRow={setNetwork}
          columns={[
            { key: "endpoint_name", label: "端点" },
            { key: "ip", label: "IP" },
            { key: "mac", label: "网卡 MAC" },
          ]}
        />
        <RelatedIssues type="devices" id={row.device_id} />
      </div>
      <footer>
        <Btn onClick={() => setEdit(true)}>编辑设备资料</Btn>
        <Btn onClick={() => setIssue(true)}>记录问题</Btn>
        <Btn
          onClick={() =>
            navigate("devices", { tab: "upgrades", objectId: row.device_id })
          }
        >
          查看升级记录
        </Btn>
      </footer>
    </Modal>
  );
}
export function IssueTrace({ issue,onRelease,onCorrect }) {
  const { data, navigate, role } = useApp();
  const devices = related(data, "issues", issue.issue_id, "devices"),
    tasks = related(data, "issues", issue.issue_id, "tasks"),
    scopes = related(data, "issues", issue.issue_id, "scopes"),
    upgrades = related(data, "issues", issue.issue_id, "upgrades");
  return (
    <div className="inspector-section">
      <h3>关联对象与处理过程</h3>
      <p>
        <b>影响范围：</b>
        {issue.impact_scope || "未填写"}
      </p>
      <p>
        <b>责任方：</b>
        {issue.responsible_org || "待明确"}
      </p>
      <p>
        {devices.length?`受影响设备 ${devices.length} 台 · ${devices.slice(0,3).map(deviceName).join('、')}${devices.length>3?'…':''}`:'未指定设备'}
        {scopes.length ? " · " + scopes.map((s) => s.name).join("、") : ""}
      </p>
      <IssueDeviceRelations issueId={issue.issue_id} onRelease={onRelease} onCorrect={onCorrect}/>
      {tasks.map((t) => (
        <button
          className="trace-link"
          key={t.task_id}
          onClick={() =>
            navigate("plan", { taskId: t.task_id, major: t.major_no })
          }
        >
          {t.wbs} {t.name} · {currentTaskStatus(t,data)}
        </button>
      ))}
      <h4>单次升级</h4>
      <p className="muted">设备或服务组件单独升级时，登记升级对象、实际版本和结果。</p>
      {role !== "项目总监" && <Btn
        small
        onClick={() =>
          navigate("devices", {
            tab: "upgrades",
            issueId: issue.issue_id,
            create: true,
          })
        }
      >
        登记单次升级
      </Btn>}
      {upgrades.filter(u => !u.release_id).map((u) => (
        <div className="trace-card" key={u.record_id}>
          <button
            className="trace-link"
            onClick={() =>
              navigate("devices", { tab: "upgrades", recordId: u.record_id })
            }
          >
            {u.device_name} · {u.before_version || "未知"} →{" "}
            {u.after_version || u.target_version || "待填写"} ·{" "}
            {u.result || "历史记录"}
          </button>
          <small>
            验证：
            {[
              ...related(data, "upgrades", u.record_id, "tasks", "验证"),
              ...related(data, "upgrades", u.record_id, "tests", "验证"),
            ]
              .map((v) => {
                const state = upgradeVerificationState(
                  data,
                  u.record_id,
                  v.task_id && !v.record_id ? "tasks" : "tests",
                  v.record_id || v.task_id,
                );
                return `${v.name || v.content} · ${state.result} · ${state.completed ? "已确认完成" : "未确认完成"}`;
              })
              .join("、") || "尚未关联"}
          </small>
        </div>
      ))}
      {data.journal
        .filter((j) => j.issue_id === issue.issue_id)
        .map((j) => (
          <p className="muted" key={j.id}>
            {j.time} · {j.text}
          </p>
        ))}
    </div>
  );
}
