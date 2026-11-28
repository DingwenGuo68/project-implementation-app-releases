import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  ChevronDown,
  CheckCircle2,
  Clock3,
  Circle,
  Diamond,
  AlertCircle,
  GitBranch,
  Plus,
} from "lucide-react";
import { useApp } from "./store.jsx";
import { shortDate, MAJORS, uid } from "./data.mjs";
import { activeTask, isDirectRoot, validDate } from '../data-model/engineering/rules.mjs';
import {
  taskState,
  blocked,
  blocks,
  parseCSV,
  validateTask,
  leafTasks,
  PLAN_METRIC_LABELS,
  planMetricTasks,
} from "./domain.mjs";
import { EditForm, newDefaults } from "./forms.jsx";
import { currentMember } from "./current-member.mjs";
import { isDeployment, deploymentProgress } from "./deployment.mjs";
import { activeModules,planRoots,rootName,previewPlanImport,recordDirectRootProgress } from './project-config.mjs';
import { PlanStructure } from './ProjectConfig.jsx';
import { PlanNodeEditor, PlanBranchRemoval, PlanRootSplit, planNodeDraft } from './PlanNodeEditor.jsx';
import { RecordIssue } from "./DeviceWork.jsx";
import { PlanDateNotice } from './PlanDateNotice.jsx';
import { GanttExport } from './GanttExport.jsx';
import { GanttLane, GanttScheduleConfirmation } from './GanttSchedule.jsx';
import { DeploymentBatch } from './DeploymentBatch.jsx';
import { TaskChain } from './TaskChain.jsx';
import { collapsePlanToDepth, expandPlanPath, filterCompletedPlanRows, planBranches, visiblePlanRows } from './plan-view.mjs';
import { addGanttDays, buildGanttTimeline, ganttBarPosition, ganttDatePosition, ganttFitWindow, ganttGridBackground, ganttScaleForDays, ganttVisibleRows, ganttWindowCoverage, GANTT_WINDOW_DAYS } from './gantt-view.mjs';
import { previewPlanHierarchy } from './plan-hierarchy.mjs';
import { ganttOverrun, overrunText } from './gantt-overrun.mjs';
import { PlanHierarchyReview } from './PlanHierarchyReview.jsx';
import { PercentProgressEditor, PercentProgressHistory } from "./PercentProgress.jsx";
import { canRegisterPercentProgress, PERCENT_MODE_LABELS, percentProgress } from "./percent-progress.mjs";
import { ProgressImpact, TaskReviewLinks } from './ProgressImpact.jsx';
import { matchesDailyNextWorkFilter, readDailyNextWorkFilter } from './daily-next-work.mjs';
import { TaskStatusFacts, ExecutionCount } from "./TaskStatusFacts.jsx";
import { currentTaskStatus, assertCompletionReady, progressHolds } from './progress-impact.mjs';
import { assertOverallDeploymentResult, requiresOverallDeploymentResult, overallDeploymentResult, saveOverallDeploymentResult } from './work-content.mjs';
import {
  Btn,
  AddBtn,
  ActionMenu,
  Tabs,
  Select,
  Toolbar,
  Table,
  Tag,
  Modal,
  Field,
  Notice,
  Empty,
} from "./ui.jsx";
export function Plan() {
  const { data, commit, navigate, selection, role } = useApp();
  const ganttFocus = useRef(selection?.ganttTaskId || selection?.taskId);
  const [dailyNextFilter, setDailyNextFilter] = useState(() => readDailyNextWorkFilter(selection?.dailyNextFilter));
  const [tab, setTab] = useState(selection?.milestoneId ? "里程碑" : selection?.metric || dailyNextFilter ? "列表" : "甘特图"),
    [metric, setMetric] = useState(selection?.metric || ""),
    [milestoneId, setMilestoneId] = useState(selection?.milestoneId || ""),
    [major, setMajor] = useState(
      selection?.major ? String(selection.major) : "",
    ),
    [owner, setOwner] = useState(""),
    [mine, setMine] = useState(false),
    [base, setBase] = useState(false),
    [edit, setEdit] = useState(null),
    [detail, setDetail] = useState(selection?.taskId || null),
    [importing, setImporting] = useState(false),[structure,setStructure]=useState(false),[exporting,setExporting]=useState(false),
    [nodeDraft, setNodeDraft] = useState(null), [removingNode, setRemovingNode] = useState(null), [softwareReview, setSoftwareReview] = useState(false),
    [batchRegistration, setBatchRegistration] = useState(false),
    [chainOpen, setChainOpen] = useState(false),
    [splitNode, setSplitNode] = useState(null), [issueTask, setIssueTask] = useState(null),
    [addedNode, setAddedNode] = useState(null),
    [listView, setListView] = useState(() => ({ projectId: data.project.project_id, hasTasks: !!data.tasks.length, collapsed: collapsePlanToDepth(data.tasks, 2) }));
  const collapsed = listView.projectId === data.project.project_id && listView.hasTasks ? listView.collapsed : collapsePlanToDepth(data.tasks, 2);
  const setCollapsed = next => setListView({ projectId: data.project.project_id, hasTasks: !!data.tasks.length, collapsed: next });
  const softwarePreview = useMemo(() => {
    try { return previewPlanHierarchy(data); }
    catch (err) { return { groups: [], actionCount: 0, error: err.message }; }
  }, [data]);
  const canMaintain = role === '项目经理';
  const self = currentMember(data, role);
  const canMatchLegacyName = self && data.members.filter(m => m.name === self.name).length === 1;
  const milestone = data.milestones.find(m => m.milestone_id === milestoneId);
  const prerequisites = milestone && data.tasks.filter(t => activeTask(t) && data.links.some(l =>
    l.status === '有效' && l.source_type === 'tasks' && l.source_id === t.task_id &&
    l.target_type === 'milestones' && l.target_id === milestoneId &&
    (l.relation === '关联' || l.constraint === '硬约束'),
  )).sort((a, b) => a.wbs.localeCompare(b.wbs, 'en', { numeric: true }));
  const hardwareModule = activeModules(data).find(m => m.capability === 'devices');
  const batchHint = !canMaintain ? '由项目经理生成实施登记' : !hardwareModule ? '请先在项目设置启用硬件实施模块' : '';
  const canAddChild = t => !isDirectRoot(t) && t.node_type !== '实施动作' && t.measure !== '数量' &&
    (data.tasks.some(child => child.parent_id === t.task_id) ||
      !(t.actual_start || t.actual_finish || data.quantities.some(q => q.task_id === t.task_id)));
  const addAction = parent => setNodeDraft(planNodeDraft(data, parent, '实施动作'));
  const openSplit = node => { setDetail(null); setSplitNode(node); };
  const openIssue = id => { setDetail(null); setIssueTask(id); };
  function finishNodeEdit(saved) {
    setCollapsed(expandPlanPath(data.tasks, collapsed, saved.parent_id));
    if (!nodeDraft.task_id && tab === '甘特图') setAddedNode(saved);
    if (major && major !== String(saved.major_no)) setMajor('');
    if (owner && owner !== saved.owner_name) setOwner('');
    if (!nodeDraft.task_id) {
      setMetric('');
      if (mine && !(saved.owner_id ? saved.owner_id === self?.member_id : canMatchLegacyName && saved.owner_name === self?.name))
        setMine(false);
    }
    setNodeDraft(null);
  }
  const matches = (metric ? planMetricTasks(data, metric) : data.tasks).filter(
    (t) =>
      matchesDailyNextWorkFilter(t, dailyNextFilter) &&
      t.applicability === '适用' && t.status !== '已取消' && (!major || String(t.major_no) === major) &&
      (mine ? !!self && (t.owner_id ? t.owner_id === self.member_id : canMatchLegacyName && t.owner_name === self.name)
        : !owner || t.owner_name === owner),
  );
  const included = new Set(matches.map((t) => t.task_id));
  for (const t of metric || dailyNextFilter ? [] : matches) {
    let p = t.parent_id;
    while (p) {
      included.add(p);
      p = data.tasks.find((x) => x.task_id === p)?.parent_id;
    }
  }
  const tasks = data.tasks
    .filter((t) => included.has(t.task_id))
    .sort((a, b) => a.wbs.localeCompare(b.wbs, "en", { numeric: true }));
  const listTasks = visiblePlanRows(tasks, collapsed), branches = planBranches(tasks);
  const dailyNextAvailable = dailyNextFilter ? data.tasks.filter(task => activeTask(task) && matchesDailyNextWorkFilter(task, dailyNextFilter)).length : 0;
  const dailyNextUnavailable = dailyNextFilter ? dailyNextFilter.taskIds.length - dailyNextAvailable : 0;
  const blocker = blocks(data)[0];
  const blockedName = blocker
    ? blocker.target_type === "milestones"
      ? data.milestones.find((m) => m.milestone_id === blocker.target_id)?.name
      : data.tasks.find((t) => t.task_id === blocker.target_id)?.name
    : "";
  return (
    <>
      <div className="page-heading plan-heading">
        <div>
          <h1>计划与甘特</h1>
          <p>按本项目调整节点与动作，对比计划和实际执行。</p>
        </div>
        <div className="actions">
          <Btn disabled={!!batchHint} title={batchHint || '选一组设备和步骤模板，一次生成整条逐台任务链'}
            onClick={() => setChainOpen(true)}>按设备分组生成任务链</Btn>
          <Btn disabled={!!batchHint} title={batchHint || '从已有计划动作批量准备硬件实施登记'}
            onClick={() => setBatchRegistration(true)}>生成实施登记</Btn>
          {!data.tasks.length&&<Btn primary onClick={()=>setStructure('initialize')}>初始化参考计划</Btn>}
          <ActionMenu label="更多计划操作">
            <Btn onClick={() => setImporting(true)}>导入计划</Btn>
            <Btn disabled={!data.tasks.some(t=>t.applicability==='适用'&&t.status!=='已取消')} onClick={()=>setExporting(true)}>导出甘特图</Btn>
            <Btn onClick={()=>setStructure(true)}>管理计划结构</Btn>
          </ActionMenu>
          <AddBtn
            disabled={!canMaintain}
            title={canMaintain ? '创建大节点、小节点或任务' : '项目计划结构由 PM 维护'}
            onClick={() => setNodeDraft(planNodeDraft(data))}
          >
            添加节点 / 任务
          </AddBtn>
        </div>
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        items={["列表", "看板", "甘特图", "里程碑"]}
      />
      {!!softwarePreview.actionCount && <div className="software-hierarchy-notice">
        <div><strong>将“分类 / 动作”拆成真实层级</strong><p>{softwarePreview.actionCount} 项动作可拆分，新增 {softwarePreview.newGroupCount} 个分类节点；原执行与问题记录保留。</p></div>
        <Btn disabled={!canMaintain} onClick={() => setSoftwareReview(true)}>拆分分类与动作</Btn>
      </div>}
      {softwarePreview.error && <Notice tone="amber">分类层级拆分需先核对：{softwarePreview.error}</Notice>}
      {dailyNextFilter && <section aria-label="日报下一步筛选">
        <Notice>
          <div className="actions">
            <span role="status">来自 {dailyNextFilter.date || '日期待核对'} 日报 · {dailyNextFilter.label} · 当前显示 {matches.length} / {dailyNextFilter.taskIds.length} 项</span>
            <Btn small onClick={() => setDailyNextFilter(null)}>清除日报筛选</Btn>
          </div>
          {dailyNextFilter.invalid ? <p>来源筛选信息不完整，请返回日报重新选择。</p>
            : <p>{dailyNextFilter.archived ? '按归档任务编号筛选，以下为这些任务的当前计划与状态。' : '仅展示图表所选类型的任务，可继续按主节点和负责人筛选。'}
              {dailyNextUnavailable > 0 && ` ${dailyNextUnavailable} 项任务已移除、取消或不再适用。`}</p>}
        </Notice>
      </section>}
      {tab !== "里程碑" && <Toolbar>
        <Select label="主节点" value={major} onChange={value => { setMajor(value); setCollapsed(new Set()); }}>
          <option value="">全部</option>
          {planRoots(data).map((n) => (
            <option key={n.task_id} value={n.major_no}>
              {n.wbs} {n.name}
            </option>
          ))}
        </Select>
        <Select label="负责人" value={mine ? self?.name || "" : owner} onChange={value => { setOwner(value); setMine(false); setCollapsed(new Set()); }}>
          <option value="">全部</option>
          {data.members.map((m) => (
            <option key={m.member_id}>{m.name}</option>
          ))}
        </Select>
        <Btn small disabled={!self} aria-pressed={mine} title={self ? `当前演示成员：${self.name}` : '当前演示角色未匹配到唯一在用成员'}
          onClick={() => { setMine(!mine); setOwner(""); setCollapsed(new Set()); }}>
          与我相关
        </Btn>
        {mine && <span className="muted" role="status">当前演示成员：{self?.name}</span>}
        <div className="spacer" />
        {tab === "甘特图" && (
          <>
            <div className="legend gantt-status-legend" aria-label="甘特图图例">
              <span><i className="plan summary level-0" />一级节点</span>
              <span><i className="plan summary level-1" />二级节点</span>
              <span><i className="plan" />任务计划</span>
              <span><i className="actual running" />实际 · 进行中</span>
              <span><i className="actual complete" />实际 · 已完成</span>
              <span><i className="overrun" />超出计划（延期）</span>
              {tasks.some(task => taskState(task, data).status === '待复核') &&
                <span><i className="actual review" />实际 · 待复核</span>}
            </div>
          </>
        )}
      </Toolbar>}
      {metric && tab !== "里程碑" && <Notice tone="teal">
        <div className="actions">
          <span role="status">已启用筛选 · {PLAN_METRIC_LABELS[metric]} · {matches.length} 项</span>
          <Btn small onClick={() => setMetric("")}>清除指标筛选</Btn>
        </div>
      </Notice>}
      {tab === "甘特图" ? (
        <Gantt
          key={data.tasks[0]?.task_id||'empty'}
          tasks={tasks}
          focusRequest={ganttFocus}
          baseline={base}
          onBaseline={setBase}
          onTask={(t) => setDetail(t.task_id)}
          onMilestone={(row) => setEdit({ table: "milestones", row })}
          onAddAction={canMaintain ? addAction : undefined}
          onSplit={canMaintain ? openSplit : undefined}
          canAddChild={canAddChild}
          addedNode={addedNode}
        />
      ) : tab === "列表" ? (
        <div className="plan-list">
          {!metric && !dailyNextFilter && <div className="plan-fold-toolbar" role="group" aria-label="计划列表层级展示">
            <Btn small onClick={() => setCollapsed(collapsePlanToDepth(data.tasks, 1))}>仅大节点</Btn>
            <Btn small onClick={() => setCollapsed(collapsePlanToDepth(data.tasks, 2))}>展开两级</Btn>
            <Btn small onClick={() => setCollapsed(new Set())}>全部展开</Btn>
            <span className="muted">显示 {listTasks.length} / {tasks.length} 项</span>
          </div>}
          <Table
          rows={metric || dailyNextFilter ? tasks : listTasks}
          empty={metric || dailyNextFilter ? <Empty title="没有匹配的计划任务" text={dailyNextFilter ? "可调整负责人、主节点，清除日报筛选或返回日报重新选择。" : "可调整负责人、主节点或清除指标筛选。"} /> : undefined}
          onRow={(t) => setDetail(t.task_id)}
          columns={[
            {
              label: "任务名称",
              render: (t) => (
                <div className={'plan-node-name ' + (t.node_type !== '实施动作' ? 'bold' : '')} style={{paddingLeft: Math.min((t.wbs.split('.').length - 1) * 16, 96)}}>
                  {branches.has(t.task_id) ? <button type="button" className="plan-fold-toggle" aria-expanded={!collapsed.has(t.task_id)}
                    aria-label={`${collapsed.has(t.task_id) ? '展开' : '折叠'} ${t.wbs} ${t.name}`}
                    onClick={e => { e.stopPropagation(); const next = new Set(collapsed); next.has(t.task_id) ? next.delete(t.task_id) : next.add(t.task_id); setCollapsed(next); }}>
                    {collapsed.has(t.task_id) ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                  </button> : <span className="plan-fold-space" />}
                  <span>{t.wbs}　{t.name}</span>
                </div>
              ),
            },
            { key: "owner_name", label: "负责人" },
            { key: "planned_start", label: "计划开始" },
            { key: "planned_finish", label: "计划完成" },
            {
              label: "执行进度",
              render: (t) =>
                percentProgress(data, t)?.label || (isDeployment(t)
                  ? <ExecutionCount task={t}/>
                  : "—"),
            },
            {
              label: "实际完成",
              render: (t) => taskState(t, data).finish || "—",
            },
            {
              label: "状态",
              render: (t) => (
                <><TaskStatusFacts task={t}/>{progressHolds(data,t.task_id).length > 0 && <TaskReviewLinks taskId={t.task_id}/>}</>
              ),
            },
            ...(canMaintain ? [{ label: '操作', render: t => <div className="plan-row-actions" onClick={e => e.stopPropagation()}>
              <Btn small aria-label={`编辑 ${t.wbs} ${t.name}`} onClick={() => setNodeDraft({ ...t })}>编辑</Btn>
              {!isDirectRoot(t) && t.node_type !== '实施动作' && t.measure !== '数量' && <Btn small disabled={!canAddChild(t)}
                title={canAddChild(t) ? '在此节点下添加小节点或动作' : '此节点已有执行记录，请另建工作节点以保留原完成记录'}
                aria-label={`添加下级 ${t.wbs} ${t.name}`} onClick={() => setNodeDraft(planNodeDraft(data, t))}>添加下级</Btn>}
              {!isDirectRoot(t) && t.node_type !== '实施动作' && t.measure !== '数量' && <Btn small disabled={!canAddChild(t)}
                aria-label={`在 ${t.wbs} ${t.name} 下添加任务`} onClick={() => addAction(t)}>添加任务</Btn>}
              {isDirectRoot(t) && <Btn small onClick={() => openSplit(t)}>拆分为汇总阶段</Btn>}
              <Btn small className="plan-remove-button" aria-label={`移除 ${t.wbs} ${t.name}`} onClick={() => setRemovingNode(t)}>移除</Btn>
            </div> }] : []),
          ]}
        /></div>
      ) : tab === "看板" ? (
        <div className="board">
          {["未开始", "进行中", "待复核", "已完成"].map((status) => (
            <section key={status}>
              <h3>
                <Tag>{status}</Tag>
                <small>
                  {
                    leafTasks(data).filter(
                      (t) => tasks.includes(t) && currentTaskStatus(t,data) === status,
                    ).length
                  }
                </small>
              </h3>
              {leafTasks(data)
                .filter((t) => tasks.includes(t) && currentTaskStatus(t,data) === status)
                .map((t) => (
                  <button
                    className="task-card"
                    key={t.task_id}
                    onClick={() => setDetail(t.task_id)}
                  >
                    <small>
                      {t.wbs} · {rootName(data,t)}
                    </small>
                    <strong>{t.name}</strong>
                    <div>
                      {t.owner_name}
                      <span>{shortDate(t.planned_finish)}</span>
                    </div>
                    <TaskStatusFacts task={t} quantity interactive={false}/>
                  </button>
                ))}
            </section>
          ))}
        </div>
      ) : (
        <>
          <div className="section-heading">
            <h2>项目里程碑</h2>
            <AddBtn
              onClick={() =>
                setEdit({ table: "milestones", row: newDefaults.milestones })
              }
            >
              添加里程碑
            </AddBtn>
          </div>
          <Table
            rows={milestone ? [milestone] : data.milestones}
            onRow={(r) => setEdit({ table: "milestones", row: r })}
            columns={[
              { key: "name", label: "里程碑" },
              { key: "planned_date", label: "计划达成" },
              { key: "forecast_date", label: "预测达成" },
              { key: "actual_date", label: "实际达成" },
              {
                label: "状态",
                render: (r) => (
                  <Tag>
                    {blocked(r.milestone_id, data) ? "有阻隔" : r.status}
                  </Tag>
                ),
              },
              { key: "conditions", label: "达成条件" },
              { label: "操作", render: r => <Btn small onClick={e => { e.stopPropagation(); setMilestoneId(r.milestone_id); }}>查看前置任务</Btn> },
            ]}
          />
          {milestone && <section aria-label="里程碑前置任务">
            <div className="section-heading">
              <h3>{milestone.name} · 前置任务（{prerequisites.length}）</h3>
              <Btn small onClick={() => setMilestoneId("")}>查看全部里程碑</Btn>
            </div>
            <Table rows={prerequisites} onRow={t => setDetail(t.task_id)}
              empty={<Empty title="尚未关联前置任务" text="此里程碑的达成条件见上方记录。" />}
              columns={[
                { key: "wbs", label: "节点" },
                { key: "name", label: "前置任务" },
                { key: "owner_name", label: "负责人" },
                { key: "planned_finish", label: "计划完成" },
                { label: "状态", render: t => <Tag>{taskState(t, data).status}</Tag> },
              ]}/>
          </section>}
        </>
      )}
      {blocker && (
        <div className="plan-alert">
          <AlertCircle size={18} />
          <span>{blockedName}存在关联阻隔，请跟进解除条件。</span>
          <button
            onClick={() => navigate("issues", { issueId: blocker.source_id })}
          >
            查看问题与影响 →
          </button>
        </div>
      )}
      {detail && (
        <TaskDetail
          id={detail}
          onIssue={openIssue}
          onSplit={canMaintain ? openSplit : undefined}
          onClose={() => setDetail(null)}
          onEdit={(r) => {
            setDetail(null);
            setEdit({ table: "tasks", row: r });
          }}
        />
      )}
      {edit && <EditForm {...edit} onClose={() => setEdit(null)} />}{" "}
      {importing && <ImportPlan onClose={() => setImporting(false)} />}
      {exporting && <GanttExport currentIds={matches.map(t=>t.task_id)} onClose={()=>setExporting(false)} />}
      {chainOpen && hardwareModule && <TaskChain hardwareRoute={hardwareModule.module_id} onClose={() => setChainOpen(false)} />}
      {batchRegistration && hardwareModule && <DeploymentBatch hardwareRoute={hardwareModule.module_id} initialMajor={major} onClose={() => setBatchRegistration(false)} />}
      {structure && <PlanStructure initialize={structure==='initialize'} onClose={()=>setStructure(false)}/>}
      {nodeDraft && <PlanNodeEditor initial={nodeDraft} onClose={() => setNodeDraft(null)} onSaved={finishNodeEdit}
        title={!nodeDraft.task_id && nodeDraft.node_type === '实施动作' ? '添加实施动作' : undefined} />}
      {splitNode && <PlanRootSplit node={splitNode} onClose={() => setSplitNode(null)} onSaved={({ action }) => {
        setSplitNode(null);
        setCollapsed(expandPlanPath(data.tasks, collapsed, action.parent_id));
        if (tab === '甘特图') setAddedNode(action);
      }} />}
      {issueTask && <RecordIssue taskId={issueTask} planEntry onClose={() => { setDetail(issueTask); setIssueTask(null); }} />}
      {removingNode && <PlanBranchRemoval node={removingNode} onClose={() => setRemovingNode(null)} onRemoved={() => { setRemovingNode(null); setMajor(''); }} />}
      {softwareReview && <PlanHierarchyReview preview={softwarePreview} onClose={() => setSoftwareReview(false)} onApplied={({ tasks: updated, summary }) => {
        setSoftwareReview(false); setListView({ projectId: data.project.project_id, hasTasks: true, collapsed: collapsePlanToDepth(updated, 3) });
        setMajor(String(updated.find(t => t.task_id === summary.groups[0]?.parent_id)?.major_no || '')); setOwner(''); setTab('列表');
      }} />}
    </>
  );
}
export function Gantt({ tasks, focusRequest, baseline, onBaseline, onTask, onMilestone, onAddAction, onSplit, canAddChild, addedNode }) {
  const { today, data, role, storageKey } = useApp();
  const windowKey = storageKey + ":gantt-window";
  const [focusId] = useState(() => focusRequest.current);
  const focusTask = tasks.find(task => task.task_id === focusId);
  const [collapsed, setCollapsed] = useState(() => new Set()),
    [depth, setDepth] = useState('all'),
    [view, setView] = useState(() => {
      let saved = { start: addGanttDays(data.tasks.map(t => t.planned_start).filter(validDate).sort()[0] || today, -7),
        days: 20, scale: 'day', fit: false, compact: false };
      try {
        const value = JSON.parse(localStorage.getItem(windowKey));
        if (value && validDate(value.start) && Number.isSafeInteger(value.days) && value.days > 0 &&
            ['day','week','month','quarter','year'].includes(value.scale)) saved = value;
      } catch { /* Use the initial window if the preference is unavailable. */ }
      if (focusTask && !saved.fit) {
        const first = focusTask.planned_start || focusTask.planned_finish;
        const last = focusTask.planned_finish || first;
        if (validDate(first) && validDate(last) && (last < saved.start || first > addGanttDays(saved.start, saved.days - 1)))
          return { ...saved, start: first };
      }
      return saved;
    }),
    [hideCompleted, setHideCompleted] = useState(false),
    [alignEndpoints, setAlignEndpoints] = useState(true),
    [dateChange, setDateChange] = useState(null);
  const lastRevealed = useRef(null);
  useEffect(() => {
    if (!addedNode || lastRevealed.current === addedNode.task_id) return;
    lastRevealed.current = addedNode.task_id;
    setCollapsed(previous => expandPlanPath(data.tasks, previous, addedNode.parent_id));
    setDepth(previous => Number(previous) < addedNode.wbs.split('.').length ? 'all' : previous);
  }, [addedNode, data.tasks]);
  const filtered = hideCompleted
    ? filterCompletedPlanRows(tasks, new Set(tasks.filter(t => taskState(t, data).status === '已完成').map(t => t.task_id)), data.tasks)
    : { rows: tasks, hiddenCount: 0 };
  const fit = ganttFitWindow(filtered.rows, data.milestones);
  const { start, days, scale } = view.fit && fit ? fit : view;
  const compact = view.fit || view.compact;
  const canAdjustDates = role === '项目经理';
  const timeline = useMemo(() => buildGanttTimeline(start, days, scale), [start, days, scale]);
  const timelineGrid = useMemo(() => ({
    background: ganttGridBackground(timeline),
    columns: timeline.buckets.map(bucket => `minmax(0, ${bucket.days}fr)`).join(' '),
    minWidth: `${timeline.buckets.length * (scale === 'day' ? 28 : 56)}px`,
  }), [timeline, scale]);
  const { rows: visible, branches } = ganttVisibleRows(filtered.rows, depth === 'all' ? Infinity : Number(depth), collapsed);
  const tasksById = useMemo(() => new Map(data.tasks.map(row => [row.task_id, row])), [data.tasks]);
  const alignmentContext = alignEndpoints ? { visible, tasksById, timeline } : undefined;
  const coverage = ganttWindowCoverage(timeline, visible);
  const outside = coverage.before + coverage.after;
  const outsideReasons = [
    coverage.before ? `${coverage.before} 项在窗口之前` : '',
    coverage.after ? `${coverage.after} 项在窗口之后` : '',
  ].filter(Boolean);
  const timelineSettings = useRef(null);
  const chartScroll = useRef(null);
  const focusedRow = useRef(null);
  useEffect(() => {
    const row = focusedRow.current;
    const scroller = chartScroll.current;
    if (!focusId || !row || !scroller) return;
    focusRequest.current = null;
    row.scrollIntoView({ block: "center", inline: "nearest" });
    const bar = row.querySelector(".gbar, .date-point");
    if (bar) {
      const left = row.querySelector(".gantt-label").getBoundingClientRect().right;
      const right = scroller.getBoundingClientRect().right;
      const rect = bar.getBoundingClientRect();
      if (rect.right <= left || rect.left >= right) scroller.scrollLeft += rect.left - left - 8;
    }
  }, [focusId, focusRequest]);
  function changeView(fields) {
    const next = { start, days, scale, compact, fit: false, ...fields };
    setView(next);
    try { localStorage.setItem(windowKey, JSON.stringify(next)); } catch { /* Keep the current in-memory window. */ }
    if (chartScroll.current) chartScroll.current.scrollLeft = 0;
  }
  const smallerWindow = GANTT_WINDOW_DAYS.findLast(size => size < days);
  const largerWindow = GANTT_WINDOW_DAYS.find(size => size > days);
  const zoom = size => changeView({ days: size, scale: ganttScaleForDays(size), compact: true });
  const locateSelectedPlan = () => {
    changeView({ start: coverage.firstOutside });
    timelineSettings.current?.focus({ preventScroll: true });
  };
  const todayPosition = ganttDatePosition(timeline, today);
  const changeStart = e => {
    if (validDate(e.currentTarget.value)) changeView({ start: e.currentTarget.value });
  };
  function bar(s, e, cls, label, draggable = false) {
    const position = ganttBarPosition(timeline, s, e);
    if (!position) return null;
    if (position.point) {
      return (
        <span
          className={"date-point " + cls + (draggable ? " gantt-draggable" : "")}
          data-gantt-drag={draggable ? "move" : undefined}
          style={{ left: `${position.left}%` }}
          title={`${label}：${s || e}`}
        />
      );
    }
    return (
      <span
        title={`${label}：${s} → ${e}${draggable ? " · 拖动横条改期" : ""}`}
        className={"gbar " + cls + (draggable ? " gantt-draggable" : "")}
        data-gantt-drag={draggable ? "move" : undefined}
        style={{
          left: `${position.left}%`,
          width: `${position.width}%`,
        }}
      >
        {draggable && s >= start && <span className="gantt-handle start" data-gantt-drag="start" title="拖动以调整计划开始" />}
        {draggable && e <= timeline.end && <span className="gantt-handle finish" data-gantt-drag="finish" title="拖动以调整计划完成" />}
      </span>
    );
  }
  // Summary nodes take their dates from their children, so only leaf bars are dragged.
  const summaries = new Set(data.tasks.filter(activeTask).map(c => c.parent_id).filter(Boolean));
  const rows = visible.map((t) => {
    const state = taskState(t, data),
      group = branches.has(t.task_id),
      expanded = !collapsed.has(t.task_id),
      depth = t.wbs.split(".").length - 1;
    const actualStyle = { "进行中": "running", "已完成": "complete", "待复核": "review" }[state.status] || "recorded";
    const old = data.baseline.find((x) => x.task_id === t.task_id);
    const overrun = ganttOverrun(t, state, today);
    const draggable = canAdjustDates && activeTask(t) && !summaries.has(t.task_id) && validDate(t.planned_finish) &&
      (!t.planned_start || validDate(t.planned_start) && t.planned_start <= t.planned_finish);
    return (
      <div
        ref={t.task_id === focusId ? focusedRow : undefined}
        aria-current={t.task_id === focusId ? "true" : undefined}
        className={"gantt-row " + (depth === 0 ? "root-row " : "") + (t.task_id === focusId ? "gantt-focused" : "") + (overrun ? " gantt-overrun-row" : "")}
        key={t.task_id}
      >
        <div className="gantt-label">
          <div className="task-name" style={{ paddingLeft: depth * 18 }}>
            {group ? (
              <button
                aria-label={`${expanded ? "折叠" : "展开"}${t.name}`}
                aria-expanded={expanded}
                className="icon-btn"
                onClick={() =>
                  setCollapsed((prev) => {
                    const n = new Set(prev);
                    n.has(t.task_id) ? n.delete(t.task_id) : n.add(t.task_id);
                    return n;
                  })
                }
              >
                {expanded ? (
                  <ChevronDown size={15} />
                ) : (
                  <ChevronRight size={15} />
                )}
              </button>
            ) : (
              <span className="icon-space" />
            )}
            {state.status === "已完成" ? (
              <CheckCircle2 size={15} className="gantt-completed-icon" />
            ) : blocked(t.task_id, data) || overrun ? (
              <AlertCircle size={15} className="red-text" />
            ) : state.status === "进行中" ? (
              <Clock3 size={15} className="gantt-running-icon" />
            ) : (
              <Circle size={15} className="muted" />
            )}
            <button className="gantt-task-title" onClick={() => onTask(t)} title={t.name + " · " + state.status}>
              {t.wbs} {t.name}
            </button>
            {state.status === '待复核' && <Tag>待复核</Tag>}
            {overrun && <span className={"gantt-overrun-tag " + overrun.kind} title={`计划 ${t.planned_finish} 完成，${overrunText(overrun)}`}>{overrunText(overrun)}</span>}
            {onAddAction && !isDirectRoot(t) && t.node_type !== '实施动作' && t.measure !== '数量' &&
              <button type="button" className="icon-btn gantt-add-action" disabled={!canAddChild(t)}
                aria-label={`在 ${t.wbs} ${t.name} 下添加任务`}
                title={canAddChild(t) ? '在此节点下添加任务' : '此节点已有执行记录，请另建工作节点'}
                onClick={() => onAddAction(t)}>
                <Plus size={14} aria-hidden="true" /><span className="gantt-add-label">任务</span>
              </button>}
            {onSplit && isDirectRoot(t) && <button type="button" className="icon-btn gantt-add-action"
              title="拆分为汇总阶段" aria-label={`拆分 ${t.wbs} ${t.name} 为汇总阶段`} onClick={() => onSplit(t)}>
              <GitBranch size={14} aria-hidden="true" /><span className="gantt-add-label">拆分</span>
            </button>}
          </div>
          <span>{depth === 0 && state.group ? "—" : t.owner_name || "—"}</span>
          <span className={overrun?.kind === 'overdue' ? "gantt-due-late" : undefined}>{shortDate(t.planned_finish)}</span>
        </div>
        <GanttLane item={draggable ? t : null} table="tasks" days={days} onPropose={setDateChange} alignmentContext={alignmentContext}
          onSelect={() => onTask(t)} label={`${t.name}，${state.status}，计划完成 ${t.planned_finish}${overrun ? `，${overrunText(overrun)}` : ''}`}>
          {preview => <>
          {bar(preview ? preview.planned_start : t.planned_start, preview?.planned_finish || t.planned_finish,
            summaries.has(t.task_id) ? `planned summary level-${Math.min(depth, 2)}` : "planned",
            summaries.has(t.task_id) ? `${["一级节点", "二级节点", "三级及以下节点"][Math.min(depth, 2)]}计划（按下级自动计算）` : "计划", draggable)}
          {bar(state.start, state.recordedFinish || state.finish || (state.start ? today : null), "actual " + actualStyle, "实际 · " + state.status)}
          {overrun && bar(overrun.from, overrun.to, "overrun " + overrun.kind, overrunText(overrun) + "（超出计划完成日）")}
          {baseline &&
            old &&
            bar(old.planned_start, old.planned_finish, "baseline", "基线")}
          {t.planned_finish && t.planned_finish < start && (
            <span className="lane-note">
              {state.finish && state.finish < start
                ? "本窗口前已完成"
                : "计划在窗口前"}
            </span>
          )}
          {(t.planned_start || t.planned_finish) > timeline.end && (
            <span className="lane-note right">
              {t.planned_start ? `${shortDate(t.planned_start)} 开始` : `${shortDate(t.planned_finish)} 完成期限`} →
            </span>
          )}
          {todayPosition !== null && (
            <span
              className="today-line"
              style={{ left: `${todayPosition}%` }}
            />
          )}
          </>}
        </GanttLane>
      </div>
    );
  });
  return (
    <>
      <div className="gantt-range">
        <Select label="时间尺度" value={scale} onChange={scale => changeView({ scale, compact: false })}>
          <option value="day">按天</option>
          <option value="week">按周</option>
          <option value="month">按月</option>
          <option value="quarter">按季度</option>
          <option value="year">按年</option>
        </Select>
        <Btn small onClick={() => changeView({ start: addGanttDays(today, -7) })}>今天</Btn>
        <Btn small disabled={!fit} aria-pressed={view.fit} onClick={() => changeView({ fit: true })}>适应全局</Btn>
        <Btn small onClick={() => changeView({ start: addGanttDays(start, -7) })}>
          ← 前一周
        </Btn>
        <span>
          {start} — {timeline.end}
        </span>
        <Btn small onClick={() => changeView({ start: addGanttDays(start, 7) })}>
          后一周 →
        </Btn>
        <details className="gantt-view-settings">
          <summary className="btn small" ref={timelineSettings}>视图设置 <ChevronDown size={14} aria-hidden="true" /></summary>
          <div className="gantt-settings-panel">
            <Select label="显示层级" value={depth} onChange={setDepth}>
              <option value="all">全部层级</option>
              <option value="1">仅大节点</option>
              <option value="2">前两级</option>
            </Select>
            <Select label="时间窗口" value={view.fit && fit ? "fit" : days}
              onChange={v => v === "fit" ? changeView({ fit: true }) : zoom(Number(v))}>
              <option value="fit" disabled={!fit}>适应全局{fit ? ` · ${fit.days} 天` : ""}</option>
              {!GANTT_WINDOW_DAYS.includes(days) && <option value={days}>{days} 天</option>}
              {GANTT_WINDOW_DAYS.map(size => <option value={size} key={size}>{size} 天</option>)}
            </Select>
            <Field label="时间轴开始日期"><input aria-label="甘特时间轴开始日期" type="date" value={start} onChange={changeStart}/></Field>
            <div className="gantt-zoom" role="group" aria-label="时间轴缩放">
              <Btn small disabled={!largerWindow} onClick={() => zoom(largerWindow)}>− 缩小</Btn>
              <Btn small disabled={!smallerWindow} onClick={() => zoom(smallerWindow)}>＋ 放大</Btn>
            </div>
            <label className="check"><input type="checkbox" checked={hideCompleted}
              onChange={e => setHideCompleted(e.target.checked)} />隐藏已完成任务</label>
            <label className="check"><input type="checkbox" checked={baseline}
              onChange={e => onBaseline(e.target.checked)} />显示基线</label>
            {canAdjustDates && <>
              <label className="check"><input type="checkbox" checked={alignEndpoints}
                onChange={e => setAlignEndpoints(e.target.checked)} />前后吸附对齐</label>
              <small className="muted">拖动计划条边缘对齐日期，按住 Alt 可自由拖动</small>
            </>}
          </div>
        </details>
      </div>
      {filtered.hiddenCount > 0 && <div className="gantt-filter-notice" role="status">
        <span>已隐藏 {filtered.hiddenCount} 项已完成任务，父节点保留用于查看层级。</span>
        <Btn small onClick={() => setHideCompleted(false)}>显示已完成任务</Btn>
      </div>}
      {outside > 0 && <div className="gantt-filter-notice gantt-window-notice">
        <div role="status">
          <strong>{coverage.inWindow ? '部分所选计划不在当前时间窗口' : '所选计划不在当前时间窗口'}</strong>
          <p>{outsideReasons.join('，')}。定位后从这些计划的最早日期开始，仍可手动调整窗口。</p>
        </div>
        <Btn small onClick={locateSelectedPlan}>定位到所选计划</Btn>
      </div>}
      {!visible.length && <div className="gantt-filter-notice" role="status">
        当前筛选没有可显示的任务。可调整主节点、负责人或完成状态筛选。
      </div>}
      {visible.length > 0 && coverage.undated === visible.length && <div className="gantt-filter-notice" role="status">
        当前显示的任务没有有效计划日期。可打开任务详情核对排期。
      </div>}
      <div className="gantt-scroll" ref={chartScroll}>
        <div className={`gantt${compact ? " gantt-compact" : ""}`} style={{
          '--gantt-grid': timelineGrid.background,
          '--gantt-timeline-min': timelineGrid.minWidth,
        }}>
          <div className="gantt-row gantt-head">
            <div className="gantt-label">
              <b>任务名称</b>
              <span>负责人</span>
              <span>计划完成</span>
            </div>
            <div className="date-head" style={{ gridTemplateColumns: timelineGrid.columns }}>
              {timeline.buckets.map((bucket) => (
                <div
                  key={bucket.start}
                  title={bucket.start === bucket.end ? bucket.start : `${bucket.start} 至 ${bucket.end}`}
                  className={
                    bucket.start <= today && today <= bucket.end
                      ? "today"
                      : bucket.weekend
                        ? "weekend"
                        : ""
                  }
                >
                  <span>{bucket.label}</span>
                  {bucket.detail && <small>{bucket.detail}</small>}
                </div>
              ))}
            </div>
          </div>
          {rows}
          {data.milestones.map((m) => {
            const draggable = canAdjustDates && m.status !== '已取消' && validDate(m.planned_date);
            return (
              <div className="gantt-row milestone-row" key={m.milestone_id}>
                <div className="gantt-label">
                  <b>
                    <Diamond size={15} /> {m.name}
                  </b>
                  <span>{m.owner_name}</span>
                  <span>{shortDate(m.planned_date)}</span>
                </div>
                <GanttLane item={draggable ? m : null} table="milestones" days={days} onPropose={setDateChange}
                  onSelect={() => onMilestone(m)} label={`${m.name}，里程碑计划日期 ${m.planned_date}`}>
                  {preview => {
                    const date = preview?.planned_date || m.planned_date;
                    const position = ganttDatePosition(timeline, date);
                    return position === null ? <span className="lane-note">{date}</span> : (
                      <span className={`milestone-dot${draggable ? " gantt-draggable" : ""}`}
                        data-gantt-drag={draggable ? "milestone" : undefined}
                        style={{ left: `${position}%` }} title={draggable ? "拖动以调整里程碑日期" : m.name}>
                        <Diamond size={17} />
                      </span>
                    );
                  }}
                </GanttLane>
              </div>
            );
          })}
        </div>
      </div>
      {dateChange && <GanttScheduleConfirmation change={dateChange} onClose={() => setDateChange(null)} />}
    </>
  );
}
export function TaskDetail({ id, onClose, onEdit, onIssue, onSplit }) {
  const { today, data, commit, navigate, role, selection } = useApp();
  const t = data.tasks.find((t) => t.task_id === id),
    state = taskState(t, data);
  const historyOnly = !activeTask(t);
  const direct = isDirectRoot(t);
  const writable = !historyOnly && role !== '项目总监';
  const hardwareBlocked = ['设备部署', '硬件实施'].includes(t.category) && blocks(data).some(l => l.source_type === 'issues' && l.target_type === 'tasks' && l.target_id === id);
  const hardwareRoute = activeModules(data).find(m => m.capability === 'devices')?.module_id;
  const testRoute = activeModules(data).find(m => m.capability === 'tests')?.module_id;
  const executionRoute = isDeployment(t) ? hardwareRoute : testRoute;
  const overall = !state.group && requiresOverallDeploymentResult(t);
  const result = overall ? overallDeploymentResult(data, id) : null;
  const progress = percentProgress(data, t);
  const [percentOpen, setPercentOpen] = useState(false);
  const [progressOpen, setProgressOpen] = useState(false);
  const [actualStart, setActualStart] = useState(t.actual_start || today);
  const [actualResult, setActualResult] = useState(() => result?.value || '');
  const [error, setError] = useState("");
  return (
    <Modal
      title={t.name}
      subtitle={t.wbs + " · " + (direct ? "直接执行" : rootName(data,t))}
      onClose={onClose}
    >
      <div className="form-body">
        {historyOnly ? <Tag>历史记录</Tag> : <TaskStatusFacts task={t}/>}
        {historyOnly && <Notice>此任务已{t.status === '已取消' ? '取消' : '移除'}，仅可查看历史。原执行记录和关联保留。</Notice>}
        <p>{t.detail || "主计划中的项目工作节点。"}</p>
        <dl className="details">
          <dt>负责人</dt>
          <dd>{t.owner_name}</dd>
          <dt>计划开始</dt>
          <dd>{t.planned_start}</dd>
          <dt>计划完成</dt>
          <dd>{t.planned_finish}</dd>
          {historyOnly && <><dt>原状态</dt><dd>{t.status}</dd></>}
          {(direct || historyOnly || progress) && <><dt>实际开始</dt><dd>{t.actual_start || "—"}</dd></>}
          <dt>实际完成</dt>
          <dd>{state.finish || "未完成"}</dd>
          {!state.group && t.actual_finish && <><dt>原执行完成日期</dt><dd>{t.actual_finish}{state.status==='待复核'?' · 当前完成条件待复核':''}</dd></>}
          <dt>计量方式</dt>
          <dd>
            {state.group
              ? "下级动作汇总"
              : t.measure === "数量"
                ? `${t.planned_quantity} ${t.unit} · ${isDeployment(t) && t.quantity_source === "逐项用例" ? "逐台设备确认" : t.quantity_source}`
                : PERCENT_MODE_LABELS[t.progress_mode] || "人员确认完成"}
          </dd>
          {progress && <><dt>百分比进度</dt><dd>{progress.label}</dd></>}
          {isDeployment(t) && (
            <>
              <dt>设备已执行</dt>
              <dd>
                {historyOnly ? `${deploymentProgress(data,t).completed} / ${t.planned_quantity} ${t.unit}` : <ExecutionCount task={t}/>} ·{" "}
                {data.scopes.find((s) => s.scope_id === t.scope_id)?.name}
              </dd>
            </>
          )}
        </dl>
        {data.links
          .filter((l) => l.target_id === id && l.source_type === "issues" && l.status === "有效")
          .map((l) => (
            <Notice key={l.link_id}>
              {l.relation}：
              {data.issues.find((i) => i.issue_id === l.source_id)?.title ||
                l.description}
              <button
                className="link-btn"
                onClick={() => {
                  onClose();
                  navigate("issues", { issueId: l.source_id });
                }}
              >
                查看关联问题
              </button>
            </Notice>
          ))}
        {state.group && (
          <p className="muted">父项由下级动作汇总，不能重复填报完成数量。</p>
        )}
        {overall && (historyOnly || t.status === '已完成' ? result && <dl className="details">
          <dt>实际执行结果</dt><dd>{result.value}</dd>
        </dl> : <div className="overall-deployment-result">
          <Field label="实际执行结果" hint="先保存现场结果，再确认整体任务完成。">
            <textarea rows={3} value={actualResult} readOnly={role === '项目总监'}
              onChange={e => setActualResult(e.target.value)} placeholder="填写实际完成情况、检查结论或交付结果" />
          </Field>
          <Btn small disabled={role === '项目总监' || !actualResult.trim() || actualResult.trim() === result?.value}
            onClick={() => {
              try { commit(d => saveOverallDeploymentResult(d, id, actualResult, role), '已登记整体实施结果'); setError(''); }
              catch (err) { setError(err.message); }
            }}>保存实际结果</Btn>
          {result && actualResult.trim() === result.value && <span className="muted">实际结果已保存</span>}
        </div>)}
        {progressOpen && writable && <form className="overall-deployment-result" onSubmit={event => {
          event.preventDefault();
          try {
            commit(d => recordDirectRootProgress(d, id, actualStart), '登记进度：' + t.name);
            setProgressOpen(false);
            setError('');
          } catch (err) { setError(err.message); }
        }}>
          <Field label="实际开始日期" required>
            <input required type="date" max={today} value={actualStart} onChange={event => setActualStart(event.target.value)} />
          </Field>
          <Btn type="button" small onClick={() => setProgressOpen(false)}>取消登记</Btn>{' '}
          <Btn type="submit" small primary>保存进度</Btn>
        </form>}
        {!!progress?.regions?.length && <dl className="details percent-current-areas" aria-label="各区当前进度">
          {progress.regions.map(area => <React.Fragment key={area.id}><dt>{area.name}</dt><dd>{area.percent}%</dd></React.Fragment>)}
        </dl>}
        {progress?.ready && t.status !== "已完成" && !percentOpen && <Notice>已达到 100%，核对现场结果后确认完成。</Notice>}
        {progress && <PercentProgressHistory taskId={id} />}
        {percentOpen && <PercentProgressEditor task={t} progress={progress} onClose={() => setPercentOpen(false)} />}
        <ProgressImpact taskId={id} readOnly={historyOnly}/>
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer className="task-detail-actions">
        {historyOnly ? <Btn onClick={onClose}>关闭</Btn> : <>
        <Btn onClick={() => navigate("plan", { ganttTaskId: id, major: t.major_no, dailyReturn: selection?.dailyReturn })}>在甘特图中定位</Btn>
        <Btn onClick={() => onEdit(t)}>编辑计划与记录</Btn>
        {direct && writable && onSplit && <Btn onClick={() => onSplit(t)}>拆分为汇总阶段</Btn>}
        {!state.group && writable && onIssue && <Btn onClick={() => onIssue(id)}>记录 / 关联问题</Btn>}
        {writable && canRegisterPercentProgress(data, t) && t.status !== '已完成' && !percentOpen && !progressOpen &&
          <Btn onClick={() => setPercentOpen(true)}>登记进度</Btn>}
        {direct && writable && !progress && !percentOpen && t.measure !== '数量' && t.status !== '已完成' && !progressOpen &&
          <Btn disabled={!!progressHolds(data, id).length} onClick={() => setProgressOpen(true)}>登记实际开始</Btn>}
        {!state.group && t.measure === "数量" ? (
          <Btn
            primary
            disabled={!executionRoute}
            title={!executionRoute ? `请先启用${isDeployment(t) ? '硬件实施' : '部署与联调测试'}模块` : undefined}
            onClick={() => {
              onClose();
              navigate(
                executionRoute,
                { tab: isDeployment(t) ? 'deployment' : '执行记录', taskId: id },
              );
            }}
          >
            {isDeployment(t) ? "登记设备部署" : "登记测试执行"}
          </Btn>
        ) : (
          !state.group &&
          t.status !== "已完成" && (
            <Btn
              primary
              disabled={role === '项目总监' || percentOpen || progressOpen || progress && !progress.ready || !!progressHolds(data,id).length || hardwareBlocked || (overall && (!result || actualResult.trim() !== result.value))}
              title={progress && !progress.ready ? '请先保存 100% 进度' : hardwareBlocked ? '请先在问题详情核对并解除本任务阻隔，再确认完成' : overall && (!result || actualResult.trim() !== result.value) ? '请先保存实际执行结果' : undefined}
              onClick={() => {
                try {
                  commit((d) => {
                    assertCompletionReady(d,id);
                    assertOverallDeploymentResult(d,id);
                    const row = d.tasks.find((x) => x.task_id === id);
                    row.status = "已完成";
                    row.actual_start = row.actual_start || today;
                    row.actual_finish = today;
                  }, `确认完成：${t.name}`);
                  onClose();
                } catch (e) {
                  setError(e.message);
                }
              }}
            >
              {overall ? '确认任务完成' : '确认今天完成'}
            </Btn>
          )
        )}
        </>}
      </footer>
    </Modal>
  );
}
function ImportPlan({ onClose }) {
  const { data, commit,role } = useApp();
  const example =
    data.tasks.length ? "任务名称,父节点WBS,计划开始,计划完成,负责人,节点类型\n自定义工作节点,"+planRoots(data)[0]?.wbs+",2026-09-29,2026-10-02,,小节点" : "任务名称,父节点WBS,计划开始,计划完成,负责人,节点类型\n现场实施,,2026-09-29,2026-10-02,,大节点\n机器人部署,1,2026-09-29,2026-10-02,,小节点\n入网与通信检查,1.1,2026-09-29,2026-10-02,,任务";
  const [text, setText] = useState(example),
    [checkedPreview, setCheckedPreview] = useState(null),
    [error, setError] = useState("");
  const rows = checkedPreview?.proposals || null;
  function preview() {
    try {
      const csv = parseCSV(text);
      setCheckedPreview(previewPlanImport(data,csv));
      setError("");
    } catch (e) {
      setCheckedPreview(null);
      setError(e.message);
    }
  }
  return (
    <Modal
      title="导入计划"
      subtitle="CSV 演示导入 · 先预览归属和日期，再提交"
      onClose={onClose}
      wide
    >
      <div className="form-body">
        <Field label="粘贴 CSV 或选择文件" wide>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={async (e) => {
              const f = e.target.files[0];
              if (f) {
                setText(await f.text());
                setCheckedPreview(null);
              }
            }}
          />
          <textarea
            rows={7}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setCheckedPreview(null);
            }}
          />
        </Field>
        <p className="muted">
          父节点WBS留空可添加大节点；可选“节点类型”列填写小节点或任务，上级在前、下级在后。WBS只用于本次归属映射，保存后使用稳定任务ID。当前计划导入支持CSV，Excel计划映射待后续适配。
        </p>
        {rows && (
          <Table
            rows={rows}
            columns={[
              { key: "wbs", label: "新WBS" },
              { key: "name", label: "任务" },
              { key: "planned_start", label: "计划开始" },
              { key: "planned_finish", label: "计划完成" },
            ]}
          />
        )}{" "}
        {checkedPreview && <PlanDateNotice dateChanges={checkedPreview.dateChanges || []} />}
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer>
        <Btn onClick={preview}>检查并预览</Btn>
        <Btn
          primary
          disabled={!rows}
          onClick={() => {
            try {
              if(role!=='项目经理')throw Error('项目计划导入由 PM 维护');
              commit((d) => {
                const checked=previewPlanImport(d,parseCSV(text));
                d.tasks=checked.draft.tasks;
                d.project.current_plan_version=checked.draft.project.current_plan_version;
              }, `导入 ${rows.length} 条任务`);
              onClose();
            } catch (e) {
              setError(e.message);
            }
          }}
        >
          确认导入 {rows?.length || ""}
        </Btn>
      </footer>
    </Modal>
  );
}
