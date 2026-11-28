import { projectBusinessDay } from "./project-time.mjs";
import React, { useRef, useState } from "react";
import { useApp } from "./store.jsx";
import { activeTask, isDirectRoot, validDate } from '../data-model/engineering/rules.mjs';
import { comparePlanWbs } from './project-config.mjs';
import {
  AddBtn,
  ActionMenu,
  Btn,
  Tabs,
  Table,
  Tag,
  Modal,
  Field,
  Notice,
  Select,
  Empty,
} from "./ui.jsx";
import { networkReviewByDevice } from './network-review.mjs';
import { devicesMissingRequiredIp, isDeviceNetworkTask } from './network-confirmation.mjs';
import { autoAssignNetworkIps, saveBatchNetwork } from './batch-network.mjs';
import { networkProfiles } from './network-profiles.mjs';
import { progressHolds } from './progress-impact.mjs';
import { ProgressImpact } from './ProgressImpact.jsx';
import { RecordIssue, RelatedIssues, WorkContent } from "./DeviceWork.jsx";
import { TaskDetail } from "./Plan.jsx";
import { EditForm } from "./forms.jsx";
import { PlanDateNotice } from './PlanDateNotice.jsx';
import { projectChoices } from "./project-options.mjs";
import {

  isHardwareScope,
  isConstructionScope,
  taskCategory,
  hardwareCategories,
} from "./hardware.mjs";
import {
  isDeployment,
  deploymentCandidates,
  deploymentConflict,
  deviceName,
  deploymentItems,
  deploymentProgress,
  registrationAction,
  confirmation,
  configureDeployment,
  recordDeployment,
  reverseDeployment,
  finishDeployment,
  remainingCorrection,
  planDeploymentDay,
  deploymentDeviceType,
  deploymentDeviceTypes,
  filterDeploymentDevices,
  mergeDeviceSelection,
} from "./deployment.mjs";
import { PERCENT_MODE_LABELS, percentProgress } from "./percent-progress.mjs";
import { WORK_CONTENT_OPTIONS, overallDeploymentResult } from "./work-content.mjs";
import { matchDeploymentPaste } from "./device-match.mjs";
import { currentMember } from "./current-member.mjs";
import { TaskStatusFacts, ExecutionCount } from "./TaskStatusFacts.jsx";
import { deploymentWorkflow } from './deployment-workflow.mjs';

export function Deployment({ category = "" }) {
  const { data, page, selection, navigate, role } = useApp();
  const [view, setView] = useState("动作进度"),
    [scope, setScope] = useState(""),
    [edit, setEdit] = useState(null),
    [choosing, setChoosing] = useState(false),
    [issueEntry, setIssueEntry] = useState(null),
    [work, setWork] = useState(null),
    [taskEdit, setTaskEdit] = useState(null),
    [detail, setDetail] = useState(selection?.taskId ? { taskId: selection.taskId, view: selection.detailView || '完成明细', deviceId: selection.deviceId, executionDay: selection.executionDay, rosterFilter: selection.rosterFilter,
      planDate: selection.planDate, planEntry: selection.planEntry } : null);
  const batchIds = selection?.batchTaskIds;
  const dailyReturn = selection?.dailyReturn;
  const closeDetail = () => dailyReturn ? navigate("daily", { dailyView: dailyReturn }) : setDetail(null);
  const openDetail = (taskId, view = '完成明细', deviceId = '', networkFilter = 'all', rosterFilter) =>
    setDetail({ taskId, view, deviceId, networkFilter, rosterFilter });
  const actions = deploymentCandidates(data).filter(
    (t) =>
      (isDeployment(t) ||
        t.category === "硬件实施") &&
      (!category || taskCategory(data, t) === category),
  );
  const rows = actions.filter(t => (!scope || t.scope_id === scope) && (!batchIds || batchIds.includes(t.task_id)));
  const constructionOnly = !!scope && isConstructionScope(data.scopes.find(s => s.scope_id === scope));
  return (
    <>
      <div className="section-heading deployment-heading">
        <div>
          <h2>硬件实施任务</h2>
          <p className="muted">
            先关联计划与工作对象，再登记实际执行；发现问题时单独选择对进度的影响。
          </p>
        </div>
        <AddBtn disabled={role !== '项目经理'} title="由项目经理关联计划动作、选择对象和设置目标" onClick={() => setChoosing(true)}>添加 / 关联实施任务</AddBtn>
      </div>
      <details className="deployment-help">
        <summary>这里与“计划与甘特”“问题与风险”如何联动？</summary>
        <ol>
          <li><b>项目经理设置任务：</b>在「计划与甘特 → 生成实施登记」可一次选择多个已有动作，也可在这里单独关联。各页面共用同一个计划动作。</li>
          <li><b>实施人员更新进度：</b>点击“登记执行”，逐台确认、填报新增完成量或登记百分比；达到目标后再确认任务完成。网络、参数及质量记录从“填写工作记录”进入，填写资料不会自动完成任务。</li>
          <li><b>发现问题：</b>点击“记录问题”，选择单台或多台设备。普通关联只供追踪；“阻止继续执行”建立阻隔；“需要重新检查”暂停当前完成统计，保留原执行记录。问题关闭后由实施人员复核恢复；独立阻隔需按现场条件另行解除。</li>
        </ol>
      </details>
      {batchIds && <Notice tone="teal"><div className="deployment-batch-filter">
        <span>当前查看本次生成的 {batchIds.length} 项实施任务。请打开任务登记实际结果。</span>
        <Btn small onClick={() => navigate(page, { tab: 'deployment' })}>查看全部实施任务</Btn>
      </div></Notice>}
      <div className="deployment-toolbar">
        <Tabs
          items={constructionOnly ? ["动作进度"] : ["动作进度", "逐设备矩阵"]}
          value={constructionOnly ? "动作进度" : view}
          onChange={setView}
        />
        <Select label="实施范围" value={scope} onChange={setScope}>
          <option value="">全部范围</option>
          {data.scopes
            .filter(
              (s) =>
                isHardwareScope(s) &&
                (!category ||
                  taskCategory(data, { scope_id: s.scope_id }) === category),
            )
            .map((s) => (
              <option value={s.scope_id} key={s.scope_id}>
                {s.name}
              </option>
            ))}
        </Select>
      </div>
      {view === "动作进度" || constructionOnly ? (
        <Table
          rows={rows}
          onRow={(t) => openDetail(t.task_id)}
          columns={[
            {
              label: "实施任务 / 工作对象",
              render: (t) => (
                <>
                  <button className="link-btn deployment-task-name" onClick={e => { e.stopPropagation(); openDetail(t.task_id); }}>{t.name}</button>
                  <small className="dep-sub">
                    {data.scopes.find((s) => s.scope_id === t.scope_id)?.name ||
                      t.work_area || (t.quantity_source === "逐项用例" ? "已关联台账设备 · 未分组" : "未关联范围")}
                  </small>
                </>
              ),
            },
            {
              label: "主计划归属",
              render: (t) => (
                <button className="link-btn deployment-plan-link" title="在计划与甘特中查看同一任务" onClick={e => { e.stopPropagation(); navigate('plan', { ganttTaskId: t.task_id, major: t.major_no }); }}>
                  {data.tasks.find((p) => p.task_id === t.parent_id)?.wbs}{" "}
                  {data.tasks.find((p) => p.task_id === t.parent_id)?.name}
                  <small>在甘特图中定位 →</small>
                </button>
              ),
            },
            {
              label: "已登记完成 / 目标",
              render: (t) =>
                percentProgress(data, t)?.label || (isDeployment(t) ? (
                  <Progress data={data} task={t} onOpen={() => openDetail(t.task_id, "完成明细", "", "all", "all")} />
                ) : (
                  <span className="muted">整体任务 · 完成确认</span>
                )),
            },
            { label: "负责人 / 计划完成", render: t => <span>{t.owner_name || '待分配'}<small className="dep-sub">{t.planned_finish || '未排期'}</small></span> },
            {
              label: "任务状态 / 问题影响",
              render: (t) => <WorkflowStatus data={data} task={t} onIssues={() => openDetail(t.task_id, '关联问题')} />,
            },
            {
              label: "操作",
              render: (t) => {
                const missingIps = t.status === '已完成' ? [] : devicesMissingRequiredIp(data, t);
                const readOnly = role === '项目总监';
                const perDevice = isDeployment(t) && t.quantity_source === '逐项用例';
                const deviceProgress = perDevice ? deploymentProgress(data, t) : null;
                const issueButton = <Btn small onClick={event => {
                  event.stopPropagation();
                  setIssueEntry({ taskId: t.task_id });
                }}>记录问题</Btn>;
                return <div className="row-actions deployment-actions">
                  <Btn small onClick={event => {
                    event.stopPropagation();
                    const all = readOnly || t.status === '已完成' || (perDevice && deviceProgress.completed >= deviceProgress.planned);
                    openDetail(t.task_id, '完成明细', '', 'all', all ? 'all' : 'pending');
                  }}>
                    {readOnly || t.status === '已完成' ? '查看进度' : perDevice ? registrationAction(t, deviceProgress) : '登记执行'}
                  </Btn>
                  {missingIps.length > 0 ? <Btn small onClick={event => {
                    event.stopPropagation();
                    openDetail(t.task_id, '完成明细', '', 'required');
                  }}>{readOnly ? '查看缺 IP' : '补录 IP'} · {missingIps.length}</Btn> : issueButton}
                  <ActionMenu inline>
                    {missingIps.length > 0 && issueButton}
                    {isDeployment(t) && <Btn small onClick={() => openDetail(t.task_id, '执行记录')}>查看执行历史</Btn>}
                    <Btn small onClick={() => setWork({ taskId: t.task_id })}>填写工作记录</Btn>
                    <Btn small disabled={role !== '项目经理'}
                      title="调整任务对象、目标、负责人及计划日期" onClick={() => setEdit(t)}>任务设置</Btn>
                  </ActionMenu>
                </div>;
              },
            },
          ]}
        />
      ) : (
        <DeviceMatrix
          data={data}
          scope={scope}
          category={category}
          taskIds={batchIds}
          onTask={(taskId, deviceId) => openDetail(taskId, '完成明细', deviceId)}
          onIssue={(taskId, deviceId) =>
            setIssueEntry({ taskId, deviceIds: [deviceId], returnDirectly: window.matchMedia("(max-width:800px)").matches })
          }
          onWork={(taskId, deviceId) =>
            setWork({ taskId, initialDeviceId: deviceId })
          }
          onSetup={() => setChoosing(true)}
        />
      )}
      <p className="section-footnote">
        贴码、检查等均为可选任务，由人员添加；货架施工按实际数量跟踪，不创建设备编号。单独填写 IP 不会确认入网完成；在“批量填写 IP”中勾选“同时确认入网完成”可逐台确认。
      </p>
      {issueEntry && (
        <RecordIssue {...issueEntry} hardwareReturn={{ tab: "deployment", taskId: issueEntry.taskId, deviceId: issueEntry.deviceIds?.[0] }}
          onClose={() => setIssueEntry(null)} />
      )}
      {work && <WorkContent {...work} onClose={() => setWork(null)} />}
      {choosing && (
        <DeploymentChooser
          scope={scope}
          category={category}
          onClose={() => setChoosing(false)}
          onSelect={(t) => {
            setChoosing(false);
            setEdit(t);
          }}
        />
      )}
      {edit && (
        <DeploymentConfig
          key={edit.task_id || "new"}
          row={edit}
          initialScope={scope}
          category={category}
          onClose={() => setEdit(null)}
          onSwitch={setEdit}
        />
      )}
      {taskEdit && (
        <EditForm
          table="tasks"
          row={taskEdit}
          onClose={() => setTaskEdit(null)}
        />
      )}
      {detail &&
        (isDeployment(data.tasks.find((t) => t.task_id === detail.taskId)) ? (
          <DeploymentDetail
            key={detail.taskId + detail.view}
            taskId={detail.taskId}
            initialView={detail.view}
            initialRosterFilter={detail.rosterFilter}
            initialDeviceId={detail.deviceId}
            initialNetworkFilter={detail.networkFilter}
            initialExecutionDay={detail.executionDay}
            initialPlanDate={detail.planDate}
            initialPlanEntry={detail.planEntry}
            dailyReturn={dailyReturn}
            onClose={closeDetail}
            onEdit={(t) => {
              setDetail(null);
              setEdit(t);
            }}
          />
        ) : (
          <TaskDetail
            id={detail.taskId}
            onClose={() => setDetail(null)}
            onEdit={(t) => {
              setDetail(null);
              setTaskEdit(t);
            }}
          />
        ))}
    </>
  );
}
function DeploymentChooser({ scope, category, onClose, onSelect }) {
  const { data } = useApp();
  const [query, setQuery] = useState("");
  const candidates = deploymentCandidates(data).filter(
    (t) =>
      (!scope || !t.scope_id || t.scope_id === scope) &&
      (!category || !t.scope_id || taskCategory(data, t) === category) &&
      [
        t.name,
        t.wbs,
        data.tasks.find((p) => p.task_id === t.parent_id)?.name,
        data.scopes.find((s) => s.scope_id === t.scope_id)?.name,
      ].some((v) => v?.toLowerCase().includes(query.toLowerCase())),
  );
  return (
    <Modal
      title="设置部署工作"
      subtitle="选择计划中已有的动作，或创建新的部署动作"
      onClose={onClose}
      wide
    >
      <div className="form-body">
        <div className="catalog-toolbar">
          <h3>选择已有动作</h3>
          <input
            className="search-input"
            aria-label="搜索已有动作"
            placeholder="动作名称、节点或设备范围"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="deployment-choices">
          {candidates.map((t) => {
            const parent = data.tasks.find((p) => p.task_id === t.parent_id);
            const range = data.scopes.find((s) => s.scope_id === t.scope_id);
            const p = isDeployment(t) ? deploymentProgress(data, t) : null;
            return (
              <button
                key={t.task_id}
                className="deployment-choice"
                onClick={() => onSelect(t)}
              >
                <span>
                  <b>{t.name}</b>
                  <small>
                    {parent?.wbs} {parent?.name} ·{" "}
                    {range?.name || "尚未关联设备"}
                  </small>
                </span>
                <span className="choice-state">
                  {p ? `${p.completed} / ${p.planned} ${t.unit}` : "关联设备"}
                  <small>{p ? "调整工作范围 →" : "使用已有动作 →"}</small>
                </span>
              </button>
            );
          })}
          {!candidates.length && (
            <Empty
              title="没有匹配的动作"
              text="可更换搜索条件，或在下方新建动作。"
            />
          )}
        </div>
      </div>
      <footer>
        <span className="muted">已有动作保留主计划归属与完成记录</span>
        <Btn primary onClick={() => onSelect({})}>
          新建动作
        </Btn>
      </footer>
    </Modal>
  );
}
function DeploymentDeviceNumber({ device }) {
  const label = device?.equipment_no || deviceName(device);
  const detail = [
    device?.vehicle_no && device.vehicle_no !== label && '车号 ' + device.vehicle_no,
    device?.sn && device.sn !== label && 'SN ' + device.sn,
  ].filter(Boolean).join(' · ');
  return <>{label}{detail && <small className="dep-sub">{detail}</small>}</>;
}
function Progress({ data, task, onOpen }) {
  const p = deploymentProgress(data, task);
  return (
    <div className="dep-progress">
      <ExecutionCount task={task} onOpen={onOpen}/>
      <div className="progress-track">
        <i style={{ width: Math.min(p.ratio, 1) * 100 + "%" }} />
      </div>
      <small>{task.quantity_source === "逐项用例" ? "按台账设备逐台确认" : "按数量填报 · 无逐台明细"}</small>
      {(task.status === '已完成' || p.completed === p.planned) && <small>
        {task.status === '已完成' ? '原任务已确认 · 当前见状态' : '数量达标 · 任务尚未确认'}
      </small>}
    </div>
  );
}
function WorkflowStatus({ data, task, onIssues }) {
  const flow = deploymentWorkflow(data, task);
  return <div className="deployment-workflow-status">
    <TaskStatusFacts task={task}/>
    {!!flow.holds.length && <small>{flow.readyHolds.length ? `${flow.readyHolds.length} 项可复核` : '先处理并关闭相关问题'}</small>}
    {!!flow.issues.length && <button className="link-btn" onClick={e => { e.stopPropagation(); onIssues(); }}>查看问题与恢复 · {flow.issues.length}</button>}
  </div>;
}
function DeviceMatrix({
  data,
  scope,
  category,
  taskIds,
  onTask,
  onSetup,
  onIssue,
  onWork,
}) {
  const [query, setQuery] = useState(""),
    [deviceType, setDeviceType] = useState(""),
    [page, setPage] = useState(0);
  const actions = data.tasks.filter(
    (t) =>
      activeTask(t) &&
      isDeployment(t) &&
      t.quantity_source === "逐项用例" &&
      !isConstructionScope(
        data.scopes.find((s) => s.scope_id === t.scope_id),
      ) &&
      (!category || taskCategory(data, t) === category) &&
      (!scope || t.scope_id === scope) &&
      (!taskIds || taskIds.includes(t.task_id)),
  );
  const ids = new Set(
    actions.flatMap((t) =>
      deploymentItems(data, t.task_id).map((c) => c.device_id),
    ),
  );
  const associatedDevices = data.devices.filter(d => ids.has(d.device_id));
  const devices = filterDeploymentDevices(associatedDevices, deviceType, query);
  const items = new Map(
    data.tests.map((c) => [c.task_id + "|" + c.device_id, c]),
  );
  const safePage = Math.min(
    page,
    Math.max(0, Math.ceil(devices.length / 25) - 1),
  );
  return (
    <>
      <div className="catalog-toolbar">
        <span>{devices.length} / {associatedDevices.length} 台已关联设备</span>
        <Select label="设备类型" value={deviceType} onChange={value => {setDeviceType(value);setPage(0);}}>
          <option value="">全部设备类型</option>
          {deploymentDeviceTypes(associatedDevices).map(type => <option key={type} value={type}>{type === "__untyped__" ? "未填写类型" : type}</option>)}
        </Select>
        <input
          className="search-input"
          aria-label="搜索设备矩阵"
          placeholder="搜索车号或设备编号"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
        />
      </div>
      <Table
        rows={devices.slice(safePage * 25, (safePage + 1) * 25)}
        empty={
          <Empty
            title={query || deviceType ? "没有匹配的设备" : "还没有逐设备部署工作"}
            text={
              query || deviceType
                ? "调整设备类型或搜索条件后重试。"
                : "从已有动作中选择，或新建动作，再勾选要执行的设备。"
            }
            action={
              !query && !deviceType && (
                <Btn primary onClick={onSetup}>
                  设置部署工作
                </Btn>
              )
            }
          />
        }
        columns={[
          { label: "设备编号", render: deviceName },
          { key: "nameplate", label: "型号" },
          ...actions.map((t) => ({
            label: t.name + (progressHolds(data,t.task_id).length?' · 待复核':''),
            render: (d) => {
              const item = items.get(t.task_id + "|" + d.device_id);
              return item ? (
                <div className="matrix-actions">
                  <button
                    className="matrix-cell"
                    title="打开本任务并定位这台设备，登记完成不会在此直接发生"
                    onClick={() => onTask(t.task_id, d.device_id)}
                  >
                    <Tag>{confirmation(data, item) ? "已完成" : "未完成"}</Tag>
                    <small>查看 / 登记 →</small>
                  </button>
                  <button
                    className="link-btn"
                    onClick={() => onIssue(t.task_id, d.device_id)}
                  >
                    记录问题
                  </button>
                  <button
                    className="link-btn"
                    onClick={() => onWork(t.task_id, d.device_id)}
                  >
                    填写工作记录
                  </button>
                </div>
              ) : (
                <span className="muted">不在本动作范围</span>
              );
            },
          })),
        ]}
      />
      <Pagination page={safePage} count={devices.length} onChange={setPage} />
    </>
  );
}
function Pagination({ page, count, onChange }) {
  return (
    <div className="dep-pagination">
      <span>
        每页25条 · 第 {page + 1} / {Math.max(1, Math.ceil(count / 25))} 页
      </span>
      <Btn small disabled={!page} onClick={() => onChange(page - 1)}>
        上一页
      </Btn>
      <Btn
        small
        disabled={(page + 1) * 25 >= count}
        onClick={() => onChange(page + 1)}
      >
        下一页
      </Btn>
    </div>
  );
}

function DeploymentConfig({ row, initialScope, category, onClose, onSwitch }) {
  const { today, data, commit, role } = useApp();
  const configured = isDeployment(row) || row.category === "硬件实施";
  const deviceScopes = data.scopes.filter(
    (s) =>
      isHardwareScope(s) && s.active!==false &&
      (!category ||
        taskCategory(data, { scope_id: s.scope_id }) === category ||
        s.scope_id === row.scope_id),
  );
  const suggestedScope =
    deviceScopes.find((s) => s.scope_id === (row.scope_id || initialScope)) || null;
  const [draft, setDraft] = useState({
    task_id: row.task_id,
    name: row.name || "",
    detail: row.detail || "",
    parent_id:
      row.parent_id || '',
    scope_id: suggestedScope?.scope_id || "",
    hardware_category: row.hardware_category || category || "",
    mode:
      row.progress_mode || (row.quantity_source === "手工数量"
        ? "quantity"
        : row.task_id && !isDeployment(row)
          ? "overall"
          : isConstructionScope(suggestedScope)
            ? "quantity"
            : "devices"),
    target: row.planned_quantity || suggestedScope?.planned_quantity || "",
    unit: row.unit || suggestedScope?.unit || "台",
    owner_id: row.owner_id || data.members.find(m=>m.role==='技术实施')?.member_id || data.members[0]?.member_id || '',
    planned_start: row.planned_start || today,
    planned_finish: row.planned_finish || '',
    area: row.work_area || "",
    work_content: row.work_content || "无",
    device_ids: configured
      ? deploymentItems(data, row.task_id).map((c) => c.device_id)
      : [],
  });
  const [error, setError] = useState(""),
    [query, setQuery] = useState(""),
    [deviceType, setDeviceType] = useState("");
  const set = (k, v) => setDraft((p) => ({ ...p, [k]: v }));
  const chosenScope = data.scopes.find((s) => s.scope_id === draft.scope_id);
  const devices = data.devices;
  const matches = filterDeploymentDevices(devices, deviceType, query);
  const original = new Set(
    deploymentItems(data, row.task_id).map((c) => c.device_id),
  );
  const hasHistory = data.quantities.some((e) => e.task_id === row.task_id) || !!overallDeploymentResult(data, row.task_id);
  const conflict = deploymentConflict(data, draft);
  const selectAll = () =>
    set("device_ids", mergeDeviceSelection(draft.device_ids, matches));
  return (
    <Modal
      title={
        configured
          ? "调整任务对象与目标"
          : row.task_id
            ? "关联部署工作对象"
            : "新建硬件实施任务"
      }
      subtitle="维护计划动作、对象、目标和日期；实际完成量请从“登记执行”填写"
      onClose={onClose}
      wide
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            if (role !== "项目经理")
              throw Error("工作范围和计划由项目经理维护");
            commit((d) => {
              const t = configureDeployment(d, draft);
              t.work_content = draft.work_content;
            }, "保存部署工作范围");
            onClose();
          } catch (e) {
            setError(e.message);
          }
        }}
      >
        <div className="form-body">
          {conflict && (
            <Notice>
              <p>
                该节点已有“{conflict.name}”
                {isDeployment(conflict)
                  ? `部署记录，已完成 ${deploymentProgress(data, conflict).completed} / ${conflict.planned_quantity} ${conflict.unit}`
                  : "动作"}
                。请选择原记录继续维护，避免重复计量。
              </p>
              <Btn type="button" onClick={() => onSwitch(conflict)}>
                打开已有{isDeployment(conflict) ? "部署记录" : "动作"}
              </Btn>
            </Notice>
          )}
          <div className="form-grid">
                <Field label="默认工作记录类别（选填）" hint="仅选择打开工作记录时的默认类别；不限制其他记录，也不自动确认完成。">
                <select
                  value={draft.work_content}
                  onChange={(e) => set("work_content", e.target.value)}
                >
                  {WORK_CONTENT_OPTIONS.filter(value => !isConstructionScope(chosenScope) || !["网络信息", "系统与网络"].includes(value)).map(value => <option key={value}>{value}</option>)}
                  {!WORK_CONTENT_OPTIONS.includes(draft.work_content) && <option>{draft.work_content}</option>}
                </select>
              </Field>
            <Field label="动作名称" required>
              <input
                required
                list="hardware-action-suggestions"
                value={draft.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder="选择推荐动作或输入自定义名称"
              />
              <datalist id="hardware-action-suggestions">
                {projectChoices(data,"deploySuggestions").map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </Field>
            {isDirectRoot(row) ? <Field label="计划归属"><div className="muted">{row.wbs} {row.name} · 直接执行</div></Field> : <Field label="主归属工作节点" required>
              <select
                disabled={!!row.task_id}
                value={draft.parent_id}
                onChange={(e) => set("parent_id", e.target.value)}
              >
                <option value="">请选择已有主计划工作节点</option>
                {data.tasks
                  .filter(
                    (t) =>
                      !isDirectRoot(t) && t.node_type !== "实施动作" &&
                      t.measure !== "数量" &&
                      (row.task_id ||
                        t.node_type === "大节点" ||
                        data.tasks.some((c) => c.parent_id === t.task_id) ||
                        (t.status !== "已完成" &&
                          !t.actual_start &&
                          !t.actual_finish &&
                          !data.quantities.some(
                            (e) => e.task_id === t.task_id,
                          ))),
                  )
                  .sort(comparePlanWbs)
                  .map((t) => (
                    <option value={t.task_id} key={t.task_id}>
                      {t.wbs} {t.name}
                    </option>
                  ))}
              </select>
            </Field>}
            <Field label="硬件分组 / 施工范围（选填）">
              <select
                value={draft.scope_id}
                disabled={configured && (hasHistory || original.size > 0)}
                onChange={(e) => {
                  const s = data.scopes.find(
                    (s) => s.scope_id === e.target.value,
                  );
                  setDraft((p) => ({
                    ...p,
                    scope_id: e.target.value,
                    device_ids: p.device_ids,
                    unit: s?.unit || p.unit || "台",
                    target: p.target || s?.planned_quantity || "",
                    mode:
                      isConstructionScope(s) && p.mode === "devices"
                        ? "quantity"
                        : p.mode,
                    work_content: isConstructionScope(s) && ["网络信息", "系统与网络"].includes(p.work_content)
                      ? "无"
                      : p.work_content,
                  }));
                }}
              >
                <option value="">不关联范围，直接选择设备或填写任务数量</option>
                {deviceScopes.map((s) => (
                  <option value={s.scope_id} key={s.scope_id}>
                    {s.name} · {s.planned_quantity?`计划 ${s.planned_quantity} ${s.unit}`:"已导入设备分组"}
                  </option>
                ))}
              </select>
              <small>有分批到货或分区域施工时可关联已有范围；未划分范围也可保存任务。</small>
            </Field>
            <Field label="硬件分类（选填）">
              <input list="deployment-hardware-categories" value={draft.hardware_category} onChange={e => set("hardware_category", e.target.value)} placeholder="选择项目已有分类或输入自定义分类" />
              <datalist id="deployment-hardware-categories">{projectChoices(data,"hardwareGroups").map(value => <option key={value} value={value}/>)}</datalist>
              <small>用于任务分类查看；无需硬件分组，不自动决定设备类型或网络要求。</small>
            </Field>
            <Field label="记录方式" hint="开箱、入网等需要追溯设备编号的工作，选择逐台设备确认，再从台账勾选设备。">
              <select
                value={draft.mode}
                disabled={configured && (hasHistory || original.size > 0)}
                onChange={(e) => set("mode", e.target.value)}
              >
                {!isConstructionScope(chosenScope) && (
                  <option value="devices">逐台设备确认</option>
                )}
                <option value="quantity">按数量填报（可分区域）</option>
                <option value="overall">整体任务确认</option>
                {Object.entries(PERCENT_MODE_LABELS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
              </select>
            </Field>
            <Field label="负责人" required>
              <select
                value={draft.owner_id}
                onChange={(e) => set("owner_id", e.target.value)}
              >
                {data.members.map((m) => (
                  <option key={m.member_id} value={m.member_id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </Field>
            {["devices", "quantity"].includes(draft.mode) && (
              <Field label="单位">
                <input
                  required
                  value={draft.unit}
                  onChange={(e) => set("unit", e.target.value)}
                  placeholder="台 / 套 / 组"
                />
              </Field>
            )}
            <Field label="计划开始" required>
              <input
                required
                type="date"
                value={draft.planned_start}
                onInput={(e) => set("planned_start", e.currentTarget.value)}
                onChange={(e) => set("planned_start", e.target.value)}
              />
            </Field>
            <Field label="计划完成" required>
              <input
                required
                type="date"
                value={draft.planned_finish}
                onInput={(e) => set("planned_finish", e.currentTarget.value)}
                onChange={(e) => set("planned_finish", e.target.value)}
              />
            </Field>
            <PlanDateNotice task={draft} />
            <Field label="任务内容与完成标准" wide>
              <textarea
                value={draft.detail}
                onChange={(e) => set("detail", e.target.value)}
                placeholder="可填写需核对的机器人参数、施工质量要求或其他具体工作；不要求每个项目使用相同动作。"
              />
            </Field>
            {draft.mode === "quantity" && (
              <>
                <Field label="计划总数量">
                  <input
                    required
                    type="number"
                    min="1"
                    step="1"
                    value={draft.target}
                    onChange={(e) => set("target", e.target.value)}
                  />
                </Field>
                {chosenScope?.device_kind !== "AGV" && (
                  <Field label="固定区域（选填）">
                    <input
                      value={draft.area}
                      onChange={(e) => set("area", e.target.value)}
                      placeholder="例如 A区；仅记录本任务工作区域，不自动新建范围"
                    />
                  </Field>
                )}
              </>
            )}
          </div>
          {chosenScope && (
            <p className="muted">
              项目范围：{chosenScope.planned_quantity?`${chosenScope.planned_quantity} ${chosenScope.unit}`:'未设计划数量'}
              {!isConstructionScope(chosenScope) &&
                ` · 已登记设备 ${devices.length} 台`}
              {chosenScope.work_area ? " · " + chosenScope.work_area : ""}
            </p>
          )}
          {draft.mode === "devices" &&
            chosenScope &&
            draft.device_ids.length < chosenScope.planned_quantity && (
              <Notice>
                本动作仅覆盖已选的 {draft.device_ids.length} /{" "}
                {chosenScope.planned_quantity} {chosenScope.unit}
                。未选设备不计入本工作项目标，也不会显示为已完成。
              </Notice>
            )}
          {draft.mode === "devices" && (
            <>
              <div className="catalog-toolbar">
                <b>
                  已关联台账设备：{draft.device_ids.length} {draft.unit}
                </b>
                <Select label="设备类型" value={deviceType} onChange={setDeviceType}>
                  <option value="">全部设备类型</option>
                  {deploymentDeviceTypes(devices).map(type => <option key={type} value={type}>{type === "__untyped__" ? "未填写类型" : type}</option>)}
                </Select>
                <input
                  className="search-input"
                  aria-label="筛选待关联设备"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="设备编号、型号或批次"
                />
                <Btn type="button" onClick={selectAll}>
                  选择当前筛选设备
                </Btn>
              </div>
              <p className="muted">当前显示 {matches.length} 台，已选共 {draft.device_ids.length} 台；切换类型或搜索保留已选设备。</p>
              <div className="device-picker">
                {matches.map((d) => (
                  <label key={d.device_id}>
                    <input
                      type="checkbox"
                      disabled={original.has(d.device_id)}
                      checked={draft.device_ids.includes(d.device_id)}
                      onChange={(e) =>
                        set(
                          "device_ids",
                          e.target.checked
                            ? [...draft.device_ids, d.device_id]
                            : draft.device_ids.filter((x) => x !== d.device_id),
                        )
                      }
                    />
                    <span>
                      <DeploymentDeviceNumber device={d} />
                      <small>{deploymentDeviceType(d) === "__untyped__" ? "未填写类型" : d.kind}{d.nameplate ? " · " + d.nameplate : ""}{d.implementation_batch ? " · " + d.implementation_batch : ""}</small>
                    </span>
                  </label>
                ))}
              </div>
              {!devices.length && (
                <Notice>
                  请先在硬件台账登记实际设备；不要求建立硬件分组或施工范围。
                </Notice>
              )}
              {devices.length > 0 && matches.length === 0 && <Notice>当前筛选没有匹配设备，请调整设备类型或搜索条件；已选设备仍保留。</Notice>}
            </>
          )}
          {!configured &&
            row.status === "已完成" &&
            draft.mode !== "overall" && (
              <Notice>
                原动作已有完成记录，请保留整体任务确认。不能直接切换为数量或逐设备统计，也不会批量生成设备完成事实。
              </Notice>
            )}
          {configured && (
            <p className="section-footnote">
              已有设备关联保留；新增设备会增加目标量，已完成工作项会重新打开。已有执行记录后不支持直接切换记录方式。
            </p>
          )}
          {!!row.task_id && (
            <p className="section-footnote">
              正在维护已有动作；保存后不会新增另一条同名计划。
            </p>
          )}
          {error && <Notice tone="red">{error}</Notice>}
        </div>
        <footer>
          <Btn type="button" onClick={onClose}>
            取消
          </Btn>
          <Btn primary type="submit" disabled={!!conflict}>
            保存任务设置
          </Btn>
        </footer>
      </form>
    </Modal>
  );
}

function DeploymentDetail({ taskId, initialView = '完成明细', initialDeviceId = '', initialRosterFilter, initialNetworkFilter = 'all', initialExecutionDay = '', initialPlanDate = '', initialPlanEntry = false, dailyReturn, onClose, onEdit }) {
  const { today, data, commit, navigate, role } = useApp();
  const task = data.tasks.find((t) => t.task_id === taskId);
  const [view, setView] = useState(initialView),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState(() => initialRosterFilter || (initialDeviceId || initialNetworkFilter !== "all" ||
      role === "项目总监" || task?.status === "已完成" ? "all" : "pending")),
    [networkFilter, setNetworkFilter] = useState(initialNetworkFilter),
    [executionDay, setExecutionDay] = useState(initialExecutionDay),
    [selected, setSelected] = useState([]),
    [paste, setPaste] = useState(null),
    [pasteMessage, setPasteMessage] = useState(""),
    [page, setPage] = useState(0),
    [entry, setEntry] = useState(null),
    [reverse, setReverse] = useState(null),
    [error, setError] = useState(""),
    [dayPlan, setDayPlan] = useState(() => initialPlanEntry && role !== '项目总监'
      ? (validDate(initialPlanDate) ? initialPlanDate : task?.planned_start) : ''),
    [issueEntry, setIssueEntry] = useState(null),
    [work, setWork] = useState(null),
    [focusedDevice, setFocusedDevice] = useState(initialDeviceId);
  const issueTrigger = useRef(null);
  if (!task || !isDeployment(task)) return null;
  const flow = deploymentWorkflow(data, task);
  const progress = flow.progress,
    items = deploymentItems(data, taskId),
    scope = data.scopes.find((s) => s.scope_id === task.scope_id);
  const deviceMap = new Map(data.devices.map((d) => [d.device_id, d]));
  const matchingDeviceIds = new Set(filterDeploymentDevices(data.devices, '', query).map(d => d.device_id));
  const isNetworkTask = isDeviceNetworkTask(task);
  const networkReview = isNetworkTask ? networkReviewByDevice(data) : null;
  const missingIps = new Set(flow.missingIps.map(device => device.device_id));
  const networkMatches = row => networkFilter === 'all' ||
    (networkFilter === 'required' && missingIps.has(row.device_id)) || (
    networkReview?.get(row.device_id)?.key === networkFilter &&
    (networkFilter !== 'ready' || !confirmation(data, row))
  );
  const filtered = items.filter(
    (c) =>
      (!focusedDevice || c.device_id === focusedDevice) && matchingDeviceIds.has(c.device_id) && networkMatches(c) &&
      (filter === "all" ||
        Boolean(confirmation(data, c)) === (filter === "done")),
  );
  const shownPage = Math.min(
    page,
    Math.max(0, Math.ceil(filtered.length / 25) - 1),
  );
  const filteredItemIds = new Set(filtered.map(item => item.record_id));
  const outsideFilter = selected.filter(id => !filteredItemIds.has(id)).length;
  const selectableIds = filtered.filter(c => !missingIps.has(c.device_id) && !confirmation(data, c))
    .map(c => c.record_id);
  const selectedMissing = items.some(c => selected.includes(c.record_id) && missingIps.has(c.device_id));
  const records = data.quantities
    .filter(e => e.task_id === taskId && e.record_kind === "实际执行" && (!executionDay || e.business_date === executionDay))
    .slice()
    .reverse();
  const roster = filtered.slice(shownPage * 25, (shownPage + 1) * 25);
  const deviceSelection = item => <input type="checkbox"
    aria-label={"选择" + (deviceMap.get(item.device_id)?.equipment_no || deviceName(deviceMap.get(item.device_id)))}
    disabled={role === "项目总监" || !!confirmation(data, item) ||
      (missingIps.has(item.device_id) && !selected.includes(item.record_id))}
    title={missingIps.has(item.device_id) ? "需由我方登记 IP，请先补录" : undefined}
    checked={selected.includes(item.record_id)}
    onChange={event => {
      if (event.target.checked) setSelected(previous => [...previous, item.record_id]);
      else setSelected(previous => previous.filter(id => id !== item.record_id));
    }} />;
  const networkLabel = item => missingIps.has(item.device_id)
    ? "缺 IP · 由我方登记" : networkReview?.get(item.device_id)?.label;
  function returnToDevice() {
    setIssueEntry(null);
    const origin = issueTrigger.current;
    if (origin) requestAnimationFrame(() => {
      origin.focus({ preventScroll: true });
      origin.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }
  const deviceActions = item => <div className="row-actions">
    <Btn small onClick={event => {
      issueTrigger.current = event.currentTarget;
      setIssueEntry({ taskId, deviceIds: [item.device_id], returnDirectly: window.matchMedia("(max-width:800px)").matches });
    }}>记录问题</Btn>
    <Btn small onClick={() => setWork({ taskId, initialDeviceId: item.device_id, supplement: missingIps.has(item.device_id) })}>
      {missingIps.has(item.device_id) ? "补录 IP" : "填写工作记录"}
    </Btn>
  </div>;
  const hardwareReturn = { tab: "deployment", taskId, deviceId: focusedDevice, detailView: view };
  return (<>
    <Modal suspended={issueEntry?.returnDirectly}
      title={task.name}
      subtitle={[task.wbs, scope?.name || task.work_area, task.quantity_source === "逐项用例" ? "按台账逐台登记" : "按数量填报"].filter(Boolean).join(" · ")}
      onClose={onClose}
      wide
    >
      <div className="form-body">
        <div className="dep-detail-stats">
          <div>
            <small>{task.quantity_source === "逐项用例" ? "已逐台确认 / 已关联台账设备" : "已登记数量 / 目标（无逐台明细）"}</small>
            <strong><button type="button" className="link-btn dep-detail-count" title="查看本任务的执行明细" onClick={() => {
              setView(task.quantity_source === "逐项用例" ? "完成明细" : "执行记录");
              setFilter("all"); setNetworkFilter("all"); setExecutionDay(""); setQuery(""); setFocusedDevice(""); setPage(0);
            }}>
              {progress.completed}
              <em>
                {" "}
                / {progress.planned} {task.unit}
              </em>
            </button></strong>
          </div>
          <div>
            <small>尚待登记</small>
            <strong>
              {progress.planned - progress.completed}
              <em> {task.unit}</em>
            </strong>
          </div>
          <div>
            <small>计划完成</small>
            <b>{task.planned_finish}</b>
            <WorkflowStatus data={data} task={task} onIssues={() => setView('关联问题')} />
          </div>
        </div>
        <div className="progress-track">
          <i style={{ width: progress.ratio * 100 + "%" }} />
        </div>
        <div className="deployment-next-step" role="status">
          <div><b>下一步：{flow.nextStep.label}</b><p>{flow.nextStep.text}</p></div>
          {['issues', 'review'].includes(flow.nextStep.kind) && <Btn small onClick={() => setView('关联问题')}>{flow.nextStep.label}</Btn>}
        </div>
        <p className="deployment-plan-context">计划归属：{isDirectRoot(task) ? `${task.wbs} ${task.name} · 直接执行` : `${data.tasks.find(p => p.task_id === task.parent_id)?.wbs || ""} ${data.tasks.find(p => p.task_id === task.parent_id)?.name || ""}`} · 与计划共用本任务。</p>
        <Tabs
          items={[["完成明细", "登记进度"], ["每日计划", "每日安排"], ["执行记录", "执行历史"], ["关联问题", `问题与恢复${flow.issues.length ? `（${flow.issues.length}）` : ''}`]]}
          value={view}
          onChange={setView}
        />
        <div className="catalog-toolbar">
          <Btn onClick={() => setIssueEntry({ taskId })}>记录问题</Btn>
          <Btn onClick={() => setWork({ taskId })}>填写工作记录</Btn>
          <span className="muted">
            网络、参数与质量资料单独维护，不代表任务已完成
          </span>
        </div>
        {view === "关联问题" ? (
          <><ProgressImpact taskId={taskId}/><RelatedIssues type="tasks" id={taskId} hardwareReturn={hardwareReturn} /></>
        ) : view === "每日计划" ? (
          <>
            <div className="section-heading">
              <h3>计划每日完成多少 {task.unit}</h3>
              <Btn primary disabled={role === '项目总监'} onClick={() => setDayPlan(validDate(initialPlanDate) ? initialPlanDate : task.planned_start)}>
                安排日计划
              </Btn>
            </div>
            <Table
              onRow={role === '项目总监' ? undefined : row => setDayPlan(row.business_date)}
              rows={data.quantities
                .filter(
                  (e) => e.task_id === taskId && e.record_kind === "日计划",
                )
                .sort((a, b) => a.business_date.localeCompare(b.business_date))}
              columns={[
                { key: "business_date", label: "日期" },
                { key: "quantity", label: "计划完成数量" },
                { key: "unit", label: "单位" },
              ]}
            />
            <p className="section-footnote">
              同一天再次保存会更新当天计划；日期不能超出所属工作项，合计不能超过目标。
            </p>
          </>
        ) : view === "完成明细" && task.quantity_source === "逐项用例" ? (
          <>
            {!!focusedDevice && <div className="deployment-device-focus"><span>当前设备：<b><DeploymentDeviceNumber device={deviceMap.get(focusedDevice)} /></b></span><Btn small onClick={() => { setFocusedDevice(''); setFilter("all"); setNetworkFilter("all"); setQuery(""); setPage(0); }}>查看本任务全部设备</Btn></div>}
            <div className={isNetworkTask ? "catalog-toolbar deployment-network-toolbar" : "catalog-toolbar"}>
              <input
                className="search-input"
                aria-label="筛选部署设备"
                placeholder="搜索车号、设备编号、SN或型号"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
              <Select
                label="完成情况"
                value={filter}
                onChange={(v) => {
                  setFilter(v);
                  if (v === 'done' && networkFilter === 'ready') setNetworkFilter('all');
                  setPage(0);
                }}
              >
                <option value="all">全部设备</option>
                <option value="pending">待登记（{progress.planned - progress.completed} 台）</option>
                <option value="done">已完成</option>
              </Select>
              {isNetworkTask && <Select label="网络登记" value={networkFilter} onChange={value => {
                setNetworkFilter(value);
                if (value === 'ready' && filter === 'done') setFilter('all');
                setPage(0);
              }}>
                <option value="all">全部网络状态</option>
                <option value="missing">缺网络配置</option>
                <option value="required">缺 IP · 由我方登记</option>
                <option value="review">需核对</option>
                <option value="ready">已填配置、待现场确认</option>
                <option value="skip">按策略无需登记 IP</option>
              </Select>}
              {isNetworkTask && role !== '项目总监' && networkProfiles(data).length > 0 && <Btn small
                title="按共用网段为未分配 IP 的设备自动分配地址，并选中全部可确认设备"
                onClick={() => {
                  try {
                    const profile = networkProfiles(data)[0];
                    const assign = d => {
                      const values = autoAssignNetworkIps(d, taskId, profile.id);
                      if (Object.keys(values).length) saveBatchNetwork(d, taskId, profile.id, values);
                      return Object.keys(values).length;
                    };
                    const draft = structuredClone(data);
                    const assigned = assign(draft);
                    const ready = deploymentItems(draft, taskId).filter(c => !devicesMissingRequiredIp(draft, task, [c]).length && !confirmation(draft, c)).map(c => c.record_id);
                    if (assigned) commit(d => { assign(d); }, '按网段自动分配设备 IP');
                    setSelected(ready);
                    setError('');
                    setPasteMessage(`${assigned ? `已按网段分配 ${assigned} 台 IP；` : '所有设备已有 IP；'}已选中 ${ready.length} 台可确认设备，点“登记所选设备完成”即可确认`);
                  } catch (failure) { setError(failure.message); }
                }}>
                按网段自动分配 IP 并全选
              </Btn>}
              <Btn
                small
                disabled={role === '项目总监' || !selectableIds.length}
                onClick={() => {
                  setSelected(previous => [...new Set([...previous, ...selectableIds])]);
                }}
              >
                选择筛选内可确认的 {selectableIds.length} 台
              </Btn>
              <Btn small onClick={() => setSelected([])}>
                清空选择
              </Btn>
              {role !== '项目总监' && <Btn small aria-expanded={paste !== null} onClick={() => setPaste(paste === null ? "" : null)}>粘贴车号登记</Btn>}
            </div>
            {paste !== null && <div className="deployment-paste">
              <label>
                <span>粘贴本次完成的车号 / 设备编号 / SN（逗号、顿号、空格或换行分隔）</span>
                <textarea rows={3} autoFocus value={paste} onChange={e => setPaste(e.target.value)} placeholder="如：24116、24117 24118" />
              </label>
              <Btn primary small disabled={!paste.trim()} onClick={() => {
                const result = matchDeploymentPaste(data, taskId, paste, missingIps);
                const name = id => deviceName(deviceMap.get(id) || { device_id: id });
                const parts = [`可登记 ${result.selectable.length} 台`,
                  result.done.length && `已完成 ${result.done.length} 台（${result.done.map(name).join("、")}）`,
                  result.missingIp.length && `缺 IP ${result.missingIp.length} 台（${result.missingIp.map(name).join("、")}），请先补录`,
                  result.notInTask.length && `不在本任务 ${result.notInTask.length} 台（${result.notInTask.map(name).join("、")}）`,
                  result.unknown.length && `台账未找到：${result.unknown.join("、")}`].filter(Boolean);
                setPasteMessage(parts.join("；"));
                if (!result.selectable.length) return;
                setSelected(result.selectable);
                setPaste(null);
                setEntry(true);
              }}>选中并登记完成</Btn>
              <Btn small disabled={!paste.trim()} onClick={() => {
                const result = matchDeploymentPaste(data, taskId, paste, missingIps);
                const inTask = [...result.selectable.map(id => items.find(c => c.record_id === id)?.device_id), ...result.done, ...result.missingIp].filter(Boolean);
                const name = id => deviceName(deviceMap.get(id) || { device_id: id });
                setPasteMessage([`记录问题 ${inTask.length} 台`,
                  result.notInTask.length && `不在本任务 ${result.notInTask.length} 台（${result.notInTask.map(name).join("、")}），未带入`,
                  result.unknown.length && `台账未找到：${result.unknown.join("、")}`].filter(Boolean).join("；"));
                if (!inTask.length) return;
                setPaste(null);
                setIssueEntry({ taskId, deviceIds: inTask });
              }}>为这些设备记录问题</Btn>
            </div>}
            {pasteMessage && <Notice>{pasteMessage}</Notice>}
            {filter === "pending" && !roster.length && !query && !focusedDevice && networkFilter === "all" && <p className="muted">
              当前没有待登记设备。<button type="button" className="link-btn" onClick={() => setView("执行记录")}>查看执行历史</button>
            </p>}
            <div className="deployment-desktop-roster">
              <Table rows={roster} empty={<Empty title="当前名单为空" text="可切换完成情况或调整搜索条件。" />} columns={[
                { label: "选择", render: deviceSelection },
                { label: "设备编号", render: c => <DeploymentDeviceNumber device={deviceMap.get(c.device_id)} /> },
                ...(isNetworkTask ? [{ label: "网络配置", render: c => networkLabel(c) || "—" }] : []),
                { label: "操作", render: deviceActions },
                { label: "批次", render: c => deviceMap.get(c.device_id)?.implementation_batch || "—" },
                { label: "完成状态", render: c => <Tag>{confirmation(data, c) ? "已完成" : "未完成"}</Tag> },
                { label: "实际完成 / 执行人", render: c => {
                  const event = confirmation(data, c);
                  return event ? event.business_date + " · " + event.performer_name : "—";
                }},
              ]} />
            </div>
            <div className="deployment-mobile-roster">
              {roster.length ? <ul aria-label="逐台登记设备">
                {roster.map(item => {
                  const device = deviceMap.get(item.device_id);
                  const event = confirmation(data, item);
                  const meta = [device?.implementation_batch, event?.business_date, event?.performer_name].filter(Boolean);
                  return <li key={item.record_id} className="deployment-device-row">
                    <div className="deployment-device-row-heading">
                      {deviceSelection(item)}
                      <strong>{device?.equipment_no || deviceName(device)}</strong>
                      <Tag>{event ? "已完成" : "未完成"}</Tag>
                    </div>
                    {(networkLabel(item) || meta.length > 0) && <small className="muted">
                      {[networkLabel(item), ...meta].filter(Boolean).join(" · ")}
                    </small>}
                    {deviceActions(item)}
                  </li>;
                })}
              </ul> : <Empty title="没有符合筛选条件的设备" />}
            </div>
            <Pagination
              page={shownPage}
              count={filtered.length}
              onChange={setPage}
            />
          </>
        ) : view === "完成明细" ? (
          <div className="quantity-entry">
            <h3>按数量推进{task.work_area || scope?.work_area ? " · " + (task.work_area || scope.work_area) : ""}</h3>
            <p>本次填报新增完成量；各区域单独汇总，不能重复填累计数量。</p>
            <Btn primary disabled={role === '项目总监'} onClick={() => setEntry(true)}>
              登记本次完成数量
            </Btn>
          </div>
        ) : (
          <>
          {executionDay && <div className="catalog-toolbar" aria-label="执行历史日期">
            <strong>{executionDay} 的实际执行</strong>
            <Btn small onClick={() => setExecutionDay("")}>显示全部日期</Btn>
          </div>}
          <Table
            rows={records}
            columns={[
              { key: "business_date", label: "日期" },
              {
                label: "设备 / 数量",
                render: (e) =>
                  e.test_case_id
                    ? <DeploymentDeviceNumber device={deviceMap.get(items.find(c => c.record_id === e.test_case_id)?.device_id)} />
                    : `${e.quantity} ${e.unit}`,
              },
              { key: "execution_kind", label: "类型" },
              { key: "performer_name", label: "执行人" },
              { key: "reason", label: "说明" },
              {
                label: "更正",
                render: (e) => {
                  const c = items.find((c) => c.record_id === e.test_case_id);
                  const active =
                    e.execution_kind === "数量确认"
                      ? remainingCorrection(data, e) > 0
                      : e.execution_kind === "完成确认" &&
                        c &&
                        confirmation(data, c)?.record_id === e.record_id;
                  return active ? (
                    <Btn small disabled={role === '项目总监'} onClick={() => setReverse(e)}>
                      撤销此记录
                    </Btn>
                  ) : (
                    "—"
                  );
                },
              },
            ]}
          />
          </>
        )}
        <p className="deployment-finish-hint">{flow.finishHint}</p>
        {flow.missingIps.length > 0 && <Btn small onClick={() => {
          setView("完成明细");
          setFocusedDevice("");
          setQuery("");
          setFilter("all");
          setNetworkFilter("required");
          setPage(0);
        }}>查看缺 IP 的设备</Btn>}
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer className="deployment-detail-footer">
        {view === "完成明细" && task.quantity_source === "逐项用例" && <div className="deployment-selection-bar">
          <b aria-live="polite">已选 {selected.length} 台{outsideFilter > 0 && ` · ${outsideFilter} 台在筛选外`}</b>
          {outsideFilter > 0 && <Btn small onClick={() => setSelected(previous => previous.filter(id => filteredItemIds.has(id)))}>
            移除筛选外设备
          </Btn>}
          <Btn disabled={!selected.length || role === "项目总监"} onClick={() => setIssueEntry({ taskId,
            deviceIds: [...new Set(items.filter(c => selected.includes(c.record_id)).map(c => c.device_id))] })}>
            为所选设备记录问题
          </Btn>
          <Btn primary disabled={!selected.length || selectedMissing || role === "项目总监"} onClick={() => setEntry(true)}>
            登记所选设备完成
          </Btn>
          {selectedMissing && <span className="red-text">已选设备中有设备需要补录 IP。</span>}
        </div>}
        {dailyReturn && <Btn onClick={onClose}>返回日报</Btn>}
        <Btn disabled={role !== '项目经理'} title="由项目经理维护对象、目标和计划日期" onClick={() => onEdit(task)}>调整对象与目标</Btn>
        <Btn
          onClick={() => {
            if (!dailyReturn) onClose();
            navigate("plan", { ganttTaskId: taskId, major: task.major_no, dailyReturn });
          }}
        >
          查看任务甘特图
        </Btn>
        <Btn
          primary
          disabled={!flow.canFinish || role === '项目总监'}
          title={flow.finishHint}
          onClick={() => {
            try {
              commit(
                (d) => finishDeployment(d, taskId, today, projectBusinessDay(d)),
                "确认部署工作项完成",
              );
            } catch (e) {
              setError(e.message);
            }
          }}
        >
          确认任务完成
        </Btn>
        {!!flow.blockers.length && <small className="deployment-footer-hint">有 {flow.blockers.length} 项阻隔，整项完成需先解除阻隔。</small>}
      </footer>
      {(entry || reverse) && (
        <DeploymentEntry
          task={task}
          itemIds={selected}
          filteredItemIds={filteredItemIds}
          original={reverse}
          onClose={() => {
            setEntry(null);
            setReverse(null);
          }}
          onSaved={() => {
            setEntry(null);
            setReverse(null);
            setSelected([]);
          }}
        />
      )}

      {work && <WorkContent {...work} onClose={() => {
        if (work.supplement && !missingIps.has(work.initialDeviceId)) {
          setFocusedDevice(work.initialDeviceId);
          setFilter("all");
          setNetworkFilter("all");
          setQuery("");
          setPage(0);
        }
        setWork(null);
      }} />}
      {dayPlan && <DayPlan task={task} initialDate={dayPlan} onClose={() => setDayPlan('')} />}
    </Modal>
      {issueEntry && (
        <RecordIssue {...issueEntry} hardwareReturn={{ ...hardwareReturn, deviceId: issueEntry.deviceIds?.[0] || focusedDevice, detailView: "完成明细" }}
          onClose={returnToDevice} />
      )}
  </>);
}
function DayPlan({ task, initialDate, onClose }) {
  const { data, commit } = useApp();
  const dateToPlan = validDate(initialDate) ? initialDate : task.planned_start;
  const existingPlan = day => data.quantities.find(row => row.task_id === task.task_id &&
    row.record_kind === "日计划" && row.business_date === day);
  const [date, setDate] = useState(dateToPlan),
    [quantity, setQuantity] = useState(() => existingPlan(dateToPlan)?.quantity ?? ""),
    [error, setError] = useState("");
  return (
    <Modal
      title="部署日计划"
      subtitle={
        task.name + " · 目标 " + task.planned_quantity + " " + task.unit
      }
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            commit(
              (d) => planDeploymentDay(d, task.task_id, date, quantity),
              "保存部署日计划",
            );
            onClose();
          } catch (e) {
            setError(e.message);
          }
        }}
      >
        <div className="form-body form-grid">
          <Field label="计划日期">
            <input
              type="date"
              required
              min={task.planned_start}
              max={task.planned_finish}
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setQuantity(existingPlan(e.target.value)?.quantity ?? "");
              }}
            />
          </Field>
          <Field label="当天计划数量">
            <input
              type="number"
              required
              min="0"
              step="1"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </Field>
          {error && <Notice tone="red">{error}</Notice>}
        </div>
        <footer>
          <Btn type="button" onClick={onClose}>
            取消
          </Btn>
          <Btn primary type="submit">
            保存日计划
          </Btn>
        </footer>
      </form>
    </Modal>
  );
}
function DeploymentEntry({ task, itemIds, filteredItemIds, original, onClose, onSaved }) {
  const { today, data, commit, role } = useApp();
  const [date, setDate] = useState(today),
    // 默认当前角色对应的成员，其次任务负责人；仍可修改。
    [performer, setPerformer] = useState(() => {
      const active = data.members.filter(member => member.active !== '否' && member.name?.trim());
      return currentMember(data, role)?.member_id ||
        (active.some(member => member.member_id === task.owner_id) ? task.owner_id : "");
    }),
    [quantity, setQuantity] = useState(""),
    [reason, setReason] = useState(""),
    [error, setError] = useState("");
  const perDevice = !original && task.quantity_source === "逐项用例";
  const itemsById = new Map(deploymentItems(data, task.task_id).map(item => [item.record_id, item]));
  const devicesById = new Map(data.devices.map(device => [device.device_id, device]));
  const outsideFilter = perDevice ? itemIds.filter(id => !filteredItemIds.has(id)).length : 0;
  const performers = data.members.filter(member => member.active !== '否' && member.name?.trim());
  return (
    <Modal
      title={original ? "撤销错误完成记录" : "登记部署完成"}
      subtitle={
        original
          ? "保留原记录，追加有原因的更正；重新打开已完成工作项"
          : task.quantity_source === "逐项用例"
            ? `已选择 ${itemIds.length} 台设备`
            : "只填写本次新增完成量"
      }
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            commit(
              (d) =>
                original
                  ? reverseDeployment(
                      d,
                      original.record_id,
                      { date, reason, performer },
                      today,
                    )
                  : recordDeployment(
                      d,
                      task.task_id,
                      { date, performer, quantity, reason, item_ids: itemIds },
                      today,
                    ),
              original ? "更正部署执行记录" : "登记部署完成量",
            );
            onSaved();
          } catch (e) {
            setError(e.message);
          }
        }}
      >
        <div className="form-body form-grid">
          {perDevice && <section className="span2 deployment-entry-devices" aria-label="本次登记设备">
            <h3>本次登记设备（{itemIds.length} 台）</h3>
            {outsideFilter > 0 && <p>其中 {outsideFilter} 台不在当前筛选范围。</p>}
            <ul>
              {itemIds.map(id => {
                const device = devicesById.get(itemsById.get(id)?.device_id);
                return <li key={id}>
                  <DeploymentDeviceNumber device={device} />
                  {!filteredItemIds.has(id) && <small>筛选范围外</small>}
                </li>;
              })}
            </ul>
          </section>}
          <Field label="实际日期">
            <input
              type="date"
              required
              max={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field label={original ? "更正人" : "实际执行人"} required>
            <select
              required
              value={performer}
              onChange={(e) => setPerformer(e.target.value)}
            >
              <option value="">请选择在用项目成员</option>
              {performers.map((m) => (
                <option key={m.member_id} value={m.member_id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          {!original && task.quantity_source === "手工数量" && (
            <Field label={"本次完成数量（" + task.unit + "）"}>
              <input
                type="number"
                min="1"
                step="1"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </Field>
          )}
          <Field label={original ? "更正原因" : "完成说明（选填）"} wide>
            <textarea
              required={!!original}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          {error && <Notice tone="red">{error}</Notice>}
        </div>
        <footer>
          <Btn type="button" onClick={onClose}>
            取消
          </Btn>
          <Btn type="submit" primary disabled={!performer || role === '项目总监'}>
            {original ? "确认撤销此记录" : "保存完成记录"}
          </Btn>
        </footer>
      </form>
    </Modal>
  );
}
