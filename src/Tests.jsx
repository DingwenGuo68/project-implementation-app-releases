import React, { useState } from "react";
import { FlaskConical } from "lucide-react";
import { validDate } from "../data-model/engineering/rules.mjs";
import { useApp } from "./store.jsx";
import { testProgress, caseState, addExecution, testExecutionTasks, activeExecutionMembers } from "./domain.mjs";
import { productionReview } from "./release-review.mjs";
import { EditForm, newDefaults } from "./forms.jsx";
import { TestCaseBatch } from "./TestCaseBatch.jsx";
import { TestTaskForm, TestCaseDefinitionForm } from './TestTaskForm.jsx';
import { caseDefinitionReady, completeCaseTest, isCaseCompletionTask, testCaseList } from './test-case-workflow.mjs';
import { ManageOptionsButton } from "./ProjectOptions.jsx";
import { RunSteps, RunEvidence } from "./UatSteps.jsx";
import { caseSteps, runSnapshot } from "./uat-evidence.mjs";
import { CatalogPage } from "./CatalogPages.jsx";
import { ReleaseWorkspace } from "./Upgrades.jsx";
import { related } from "./linked-work.mjs";
import { suggestedTestEnvironment, WORK_ENVIRONMENTS, workEnvironment } from "./work-environment.mjs";
import {
  Btn,
  AddBtn,
  Tabs,
  Table,
  Stat,
  Tag,
  Select,
  Modal,
  Field,
  Notice,
  Empty,
} from "./ui.jsx";
export function Tests({ title }) {
  const { today, data, selection, role, navigate } = useApp();
  const tasks = testExecutionTasks(data);
  const planDate = validDate(selection?.planDate) ? selection.planDate : today;
  const production = React.useMemo(() => productionReview(data), [data]);
  const [selected, setSelected] = useState(selection?.taskId || null),
    [tab, setTab] = useState(
      ['部署准备', '每日计划', '执行记录', '发布与验证'].includes(selection?.tab) ? selection.tab : '测试与用例',
    ),
    [executionId, setExecutionId] = useState(selection?.executionId || ""),
    [event, setEvent] = useState(() => {
      const task = tasks.find(item => item.task_id === selection?.taskId);
      if (!selection?.planEntry || !task || role === '项目总监') return null;
      return { task, kind: '日计划', initialDate: planDate,
        existing: data.quantities.find(item => item.task_id === task.task_id &&
          item.record_kind === '日计划' && item.business_date === planDate) };
    }),
    [edit, setEdit] = useState(null),
    [batchTask, setBatchTask] = useState(null),
    [taskForm, setTaskForm] = useState(null),
    [caseForm, setCaseForm] = useState(null),
    [caseView, setCaseView] = useState(selection?.caseView || { query: '', status: 'all', page: 0 });
  const task = selected === null ? tasks[0] : tasks.find(t => t.task_id === selected);
  const unavailableTask = selected !== null && !task;
  const readOnly = role === '项目总监';
  const progress = task ? testProgress(task, data) : null,
    cases = data.tests.filter((c) => task && c.task_id === task.task_id),
    failed = cases.filter(
      (c) =>
        c.active === "是" && caseState(c, data).last?.test_result === "失败",
    ).length,
    plans = data.quantities.filter(
      (e) => task && e.task_id === task.task_id && e.record_kind === "日计划",
    ).sort((a, b) => a.business_date.localeCompare(b.business_date));
  const quantityEntryUnavailable = task?.quantity_source === '手工数量' &&
    (task.status === '已完成' || progress.completed >= progress.planned);
  const quantityEntryHint = quantityEntryUnavailable
    ? '已达到目标或已确认完成，可查看执行记录或更正原数量。'
    : undefined;
  const caseList = task?.quantity_source === '逐项用例' ? testCaseList(data, task.task_id, caseView) : null;
  const caseItems = new Map((caseList?.rows || []).map(item => [item.row.record_id, item]));
  const strictCases = isCaseCompletionTask(task);
  const updateCaseView = patch => setCaseView(previous => ({ ...previous, page: 0, ...patch }));
  const openCase = row => setCaseForm({ task, row });
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{title}</h1>
          <p>创建具体用例，生成测试任务，逐项记录实际结果与完成情况。</p>
        </div>
        {!["部署准备", "发布与验证"].includes(tab) && !unavailableTask && (
          <AddBtn
            disabled={role !== '项目经理'}
            onClick={() => setTaskForm({})}
          >
            添加测试任务
          </AddBtn>
        )}
      </div>
      <Tabs
        items={["部署准备", "测试与用例", "每日计划", "执行记录", "发布与验证"]}
        value={tab}
        onChange={setTab}
      />
      {tab === "发布与验证" ? <ReleaseWorkspace releaseId={selection?.releaseId} /> : tab === "部署准备" ? (
        <>
          <p className="section-footnote">
            先在测试环境部署并测试；具备条件的硬件批次再参与生产环境联调。配置记录可关联已有动作，不会自动生成计划任务。
          </p>
          <CatalogPage type="setup" embedded />
        </>
      ) : unavailableTask ? (
        <Empty
          title="原测试任务不可登记"
          text="该任务已移除、停用或不属于联调数量任务。请核对原计划，或明确选择其他测试任务。"
          action={tasks.length > 0 && (selected === '' ? (
            <Select label="测试任务" value="" onChange={setSelected}>
              <option value="">请选择测试任务</option>
              {tasks.map(t => <option key={t.task_id} value={t.task_id}>{t.wbs} {t.name}</option>)}
            </Select>
          ) : <Btn onClick={() => setSelected('')}>选择其他测试任务</Btn>)}
        />
      ) : !task ? (
        <Empty
          title="还没有测试任务"
          text="先维护部署准备，或由 PM 添加本项目的测试任务。"
        />
      ) : (
        <div className="test-layout">
          <aside className="test-sidebar">
            <h3>测试任务</h3>
            {tasks.map((t) => (
              <button
                className={task.task_id === t.task_id ? "active" : ""}
                key={t.task_id}
                onClick={() => { setSelected(t.task_id); setExecutionId(""); setCaseView({ query: '', status: 'all', page: 0 }); }}
              >
                <FlaskConical size={19} />
                <div>
                  <strong>{t.name}</strong>
                  <small>
                    {t.wbs} · {t.quantity_source} · {t.owner_name}
                  </small>
                </div>
              </button>
            ))}
            <p>可按内部接口、外部接口、外部设备或系统业务拆解。</p>
          </aside>
          <section className="test-main">
            <div className="section-heading">
              <div>
                <h2>{task.name}</h2>
                <p>
                  {task.wbs} · 计划完成 {task.planned_finish} ·
                  支持按批次具备条件后启动
                </p>
              </div>
              <Btn disabled={role !== '项目经理'} onClick={() => task.quantity_source === '逐项用例' ? setTaskForm({ task }) : setEdit({ table: "tasks", row: task })}>
                维护测试计划
              </Btn>
            </div>
            <div className="stats compact">
              <Stat
                number={progress.planned}
                label={caseList ? '有效测试用例' : "目标总量 / " + task.unit}
              />
              <Stat
                number={caseList ? caseList.counts.executed : progress.completed}
                label={caseList ? '已执行用例' : "累计确认 / " + task.unit}
                tone="teal"
              />
              <Stat
                number={caseList ? progress.completed : Math.max(0, progress.planned - progress.completed)}
                label={caseList ? strictCases ? '通过并完成' : '历史确认完成' : "未确认 / " + task.unit}
                tone="ink"
              />
              {task.quantity_source === "逐项用例" ? (
                <Stat number={caseList.counts.failed} label="失败或受阻用例" tone="red" />
              ) : (
                <Stat
                  number={
                    plans.find((p) => p.business_date === today)?.quantity || 0
                  }
                  label={"今日日计划 / " + task.unit}
                  tone="orange"
                />
              )}
            </div>
            <div className="progress-track">
              <i style={{ width: `${Math.min(progress.ratio, 1) * 100}%` }} />
            </div>
            <div className="section-heading">
              <h3>
                {tab === "每日计划"
                  ? "安排每日完成量"
                  : tab === "执行记录"
                    ? "执行事实与复测记录"
                    : task.quantity_source === "逐项用例"
                      ? "测试用例"
                      : "手工数量确认"}
              </h3>
              <div className="actions">
                {tab === "测试与用例" &&
                  task.quantity_source === "逐项用例" && (
                    <><ManageOptionsButton type="testKinds"/><Btn
                      disabled={readOnly}
                      onClick={() => setCaseForm({ task })}
                    >
                      添加用例
                    </Btn>
                    <Btn disabled={readOnly || task.status === '已完成'} onClick={() => setBatchTask(task)}>
                      批量添加用例
                    </Btn></>
                  )}
                <AddBtn
                  disabled={readOnly || (tab !== '每日计划' && (quantityEntryUnavailable ||
                    (task.quantity_source === '逐项用例' && !cases.some(c => c.active === '是'))))}
                  title={tab !== '每日计划' ? quantityEntryHint : undefined}
                  onClick={() =>
                    setEvent({
                      task,
                      initialDate: tab === "每日计划" ? planDate : undefined,
                      kind:
                        tab === "每日计划"
                          ? "日计划"
                          : task.quantity_source === "逐项用例"
                            ? "用例执行"
                            : "数量确认",
                    })
                  }
                >
                  {tab === "每日计划" ? "安排日计划" : caseList ? '完成测试' : "登记执行"}
                </AddBtn>
              </div>
            </div>
            {tab === "每日计划" ? (
              <Table
                rows={plans}
                onRow={(r) => setEvent({ task, kind: "日计划", existing: r })}
                columns={[
                  { key: "business_date", label: "日期" },
                  { key: "quantity", label: "计划完成数量" },
                  { key: "unit", label: "单位" },
                ]}
              />
            ) : tab === "执行记录" ? (
              <>
              {executionId && <div className="actions">
                <span className="muted">当前显示日报引用的记录</span>
                <Btn small onClick={() => setExecutionId("")}>查看全部执行记录</Btn>
              </div>}
              <Table
                rows={data.quantities.filter(
                  (e) =>
                    e.task_id === task.task_id && e.record_kind === "实际执行" &&
                    (!executionId || e.record_id === executionId),
                )}
                columns={[
                  { key: "business_date", label: "日期" },
                  { key: "execution_kind", label: "记录类型" },
                  { label: "执行环境", render: e => workEnvironment(e.environment) || "—" },
                  {
                    label: "用例 / 数量",
                    render: (e) =>
                      e.quantity ??
                      data.tests.find((c) => c.record_id === e.test_case_id)
                        ?.content,
                  },
                  { key: "test_result", label: "结果" },
                  { key: "attempt", label: "轮次" },
                  { label: "过程与报文", render: e => <RunEvidence steps={e.uat_steps} attempt={e.attempt} performer={e.performer_name}/> },
                  { key: "performer_name", label: "执行人" },
                  { label: "问题", render: e => !readOnly && ["失败", "受阻"].includes(e.test_result) && <Btn small onClick={() => {
                    const testCase = cases.find(c => c.record_id === e.test_case_id);
                    setEdit({
                      table: "issues",
                      row: {
                        ...newDefaults.issues,
                        title: testCase?.content || task.name,
                        issue_type: suggestedTestEnvironment(testCase, task) ? "系统接口" : "测试",
                        environment: workEnvironment(e.environment),
                        occurred_at: e.business_date,
                        _sourceRunId: e.record_id,
                        _taskIds: [task.task_id],
                      },
                    });
                  }}>登记问题</Btn> },
                ]}
              />
              </>
            ) : task.quantity_source === "逐项用例" ? (
              <section className="test-case-list" aria-label="测试用例清单">
                <div className="test-case-list-tools">
                  <Field label="搜索用例"><input type="search" value={caseView.query || ''} placeholder="用例名称、原问题编号、负责人或来源分表" onChange={e => updateCaseView({ query: e.target.value })} /></Field>
                  <Field label="用例状态"><select value={caseView.status || 'all'} onChange={e => updateCaseView({ status: e.target.value })}>
                    <option value="all">全部用例</option><option value="pending">未执行 / 待重测</option><option value="draft">步骤或预期待完善</option>
                    <option value="passed">最近结果通过</option><option value="confirmed">已确认完成</option><option value="failed">最近结果失败</option><option value="blocked">最近结果受阻</option><option value="inactive">已停用</option>
                  </select></Field>
                </div>
                <p className="test-case-list-note">共 {caseList.total} 条匹配用例 · {caseList.counts.draft} 条待完善步骤或预期。{strictCases ? '通过后计入完成；失败和受阻保留执行记录。' : '历史确认记录保留原口径，新的执行按实际结果确认。'}</p>
                <Table rows={caseList.rows.map(item => item.row)} columns={[
                  { label: '测试用例', render: c => <>
                    <button type="button" className="cell-link test-case-name" title={c.content} onClick={() => openCase(c)}>{c.content}{c.active !== '是' && '（已停用）'}</button>
                    <span className="test-case-meta">{c.category}{c.source_sheet && ` · ${c.source_sheet}`}{c.source_issue_no && ` · 原编号 ${c.source_issue_no}`}</span>
                    {!caseItems.get(c.record_id).definitionReady && <Tag tone="amber">步骤 / 预期待完善</Tag>}
                    {c.source_issue_id && <button type="button" className="trace-link test-case-source" onClick={() => navigate('issues', {
                      issueId: c.source_issue_id, testReturn: { taskId: task.task_id, tab: '测试与用例', caseView },
                    })}>查看关联问题</button>}
                  </> },
                  { label: '负责人 / 计划', render: c => <div className="test-case-result"><span>{c.owner_name || task.owner_name || '待分配'}</span><small>{c.planned_date || '日期待安排'}</small></div> },
                  { label: '实际测试结果', render: c => {
                    const item = caseItems.get(c.record_id), environment = workEnvironment(item.last?.environment);
                    return <div className="test-case-result"><Tag tone={item.stale ? 'amber' : item.last?.test_result === '失败' ? 'red' : item.last?.test_result === '通过' ? 'teal' : 'gray'}>
                      {item.stale ? '用例已修改，待重测' : item.last?.test_result || '未执行'}
                    </Tag>{item.last && <small>第 {item.last.attempt} 轮 · {item.last.business_date}{environment && ` · ${environment}`}</small>}</div>;
                  } },
                  { label: strictCases ? '通过完成' : '完成确认', render: c => <Tag>{caseItems.get(c.record_id).confirmed ? strictCases ? '已完成' : '历史已确认' : '未完成'}</Tag> },
                  { label: '发布验证', render: c => {
                    const ids = new Set(related(data, 'tests', c.record_id, 'upgrades', '验证').map(row => row.release_id).filter(Boolean));
                    const releases = (data.releases || []).filter(release => ids.has(release.id));
                    const pending = production.filter(item => item.target?.type === 'tests' && item.target.id === c.record_id);
                    return <>{releases.map(release => <button key={release.id} type="button" className="trace-link" onClick={() => navigate('tests', { tab: '发布与验证', releaseId: release.id })}>{release.name}</button>)}
                      {pending.map(item => <button key={item.key} type="button" className="trace-link" onClick={() => navigate('tests', { tab: '发布与验证', releaseId: item.release.id })}>{item.upgrade?.device_name} · {item.status}</button>)}{!releases.length && !pending.length && '—'}</>;
                  } },
                  { label: '操作', render: c => <div className="actions">
                    <Btn small disabled={readOnly || c.active !== '是'} onClick={() => strictCases && !caseDefinitionReady(c) ? openCase(c) : setEvent({ task, kind: '用例执行', caseId: c.record_id })}>
                      {strictCases && !caseDefinitionReady(c) ? '完善用例' : caseItems.get(c.record_id).last ? '复测' : '完成测试'}
                    </Btn>
                    {caseItems.get(c.record_id).last && <Btn small onClick={() => { setTab('执行记录'); setExecutionId(caseItems.get(c.record_id).last.record_id); }}>执行记录</Btn>}
                  </div> },
                ]} />
                <div className="test-case-pagination"><span>每页 20 条 · 第 {caseList.page + 1} / {caseList.pages} 页</span><div className="actions">
                  <Btn small disabled={caseList.page === 0} onClick={() => updateCaseView({ page: caseList.page - 1 })}>上一页</Btn>
                  <Btn small disabled={caseList.page + 1 >= caseList.pages} onClick={() => updateCaseView({ page: caseList.page + 1 })}>下一页</Btn>
                </div></div>
              </section>
            ) : (
              <div className="manual-test">
                <div>
                  <strong>
                    {progress.completed}
                    <span>
                      {" "}
                      / {progress.planned} {task.unit}
                    </span>
                  </strong>
                  <p>此任务保留历史手工数量记录。新测试请通过上方「添加测试任务」创建具体用例。</p><p>{quantityEntryHint || '已有数量事实继续保留在执行记录中。'}</p>
                </div>
                <Btn
                  primary
                  disabled={readOnly || quantityEntryUnavailable}
                  onClick={() => setEvent({ task, kind: "数量确认" })}
                >
                  登记完成数量
                </Btn>
                <Btn disabled={readOnly} onClick={() => setEvent({ task, kind: "数量更正" })}>
                  更正已确认数量
                </Btn>
              </div>
            )}
          </section>
        </div>
      )}
      {edit && <EditForm {...edit} onClose={() => setEdit(null)} />}
      {taskForm && <TestTaskForm {...taskForm} onClose={() => setTaskForm(null)} onSaved={saved => { setSelected(saved.task_id); setTab('测试与用例'); setCaseView({ query: '', status: 'all', page: 0 }); }} />}
      {caseForm && <TestCaseDefinitionForm {...caseForm} onClose={() => setCaseForm(null)} />}
      {batchTask && <TestCaseBatch task={batchTask} onClose={() => setBatchTask(null)} />}
      {event && <ExecutionForm {...event} onClose={() => setEvent(null)} />}
    </>
  );
}
function ExecutionForm({ task, kind, caseId, existing, initialDate, onClose }) {
  const { today, data, commit, notify } = useApp();
  const cases = data.tests.filter(
    (c) => c.task_id === task.task_id && c.active === "是",
  );
  const members = activeExecutionMembers(data);
  const dayPlan = kind === '日计划';
  const caseEntry = ['用例执行', '完成确认'].includes(kind);
  const precision = task.quantity_precision ?? 0;
  const scale = 10 ** precision;
  const minimumQuantity = 1 / scale;
  const progress = kind === '数量确认' ? testProgress(task, data) : null;
  const remaining = progress && Math.max(0, Math.round((progress.planned - progress.completed) * scale)) / scale;
  const [date, setDate] = useState(existing?.business_date || (dayPlan && validDate(initialDate) ? initialDate : today)),
    [quantity, setQuantity] = useState(existing?.quantity ?? (dayPlan ? 1 : '')),
    [selected, setSelected] = useState(caseId || ""),
    [performer, setPerformer] = useState(() => members.some(member => member.member_id === cases.find(row => row.record_id === caseId)?.owner_id) ? cases.find(row => row.record_id === caseId).owner_id : ''),
    [result, setResult] = useState(''),
    [chosenEnvironment, setChosenEnvironment] = useState(null),
    [reason, setReason] = useState(""),
    [original, setOriginal] = useState(
      data.quantities.find(
        (e) => e.task_id === task.task_id && e.execution_kind === "数量确认",
      )?.record_id || "",
    ),
    [error, setError] = useState("");
  const recommendedEnvironment = selected ? suggestedTestEnvironment(cases.find(c => c.record_id === selected), task) : "";
  const selectedCase = cases.find(c => c.record_id === selected);
  const [evidence, setEvidence] = useState({});
  const runSteps = caseSteps(selectedCase);
  const runValues = evidence[selected] || {};
  function updateEvidence(stepId, patch) {
    setEvidence(previous => {
      const currentCase = previous[selected] || {};
      return {
        ...previous,
        [selected]: {
          ...currentCase,
          [stepId]: { ...currentCase[stepId], ...patch },
        },
      };
    });
  }
  const latestResult = selectedCase ? caseState(selectedCase, data).last?.test_result : '';
  const environment = chosenEnvironment ?? recommendedEnvironment;
  const definitionIncomplete = kind === '用例执行' && isCaseCompletionTask(task) && selectedCase && !caseDefinitionReady(selectedCase);
  const canSave = !!date && (dayPlan || !!performer) && (!caseEntry || !!selected) &&
    (kind !== '用例执行' || !!result) && (caseEntry || quantity !== '') &&
    (kind !== '数量更正' || !!original && !!reason.trim()) && !definitionIncomplete;
  return (
    <Modal
      wide={kind === '用例执行'}
      title={dayPlan ? existing ? "编辑日计划" : "安排日计划" : kind === '用例执行' ? '完成测试并记录结果' : kind === '完成确认' ? '确认已执行' : kind}
      subtitle={[task.wbs, task.name, task.quantity_source].filter(Boolean).join(' · ')}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            if (kind === '用例执行') {
              let saved;
              commit(draft => { saved = completeCaseTest(draft, {
                task_id: task.task_id, test_case_id: selected, business_date: date,
                performed_by: performer, test_result: result, environment,
                uat_steps: runSnapshot(selectedCase, runValues),
              }); }, result === '通过' ? '测试通过并确认完成' : '保存本轮测试结果');
              if (saved.completionPending) notify(`测试结果已保存；${saved.completionPending}`);
              onClose(); return;
            }
            const event = {
              task_id: task.task_id,
              record_kind: kind === "日计划" ? "日计划" : "实际执行",
              business_date: date,
              ...(!dayPlan ? { performed_by: performer } : {}),
            };
            if (kind === "日计划")
              Object.assign(event, {
                quantity: Number(quantity),
                unit: task.unit,
              });
            else if (["数量确认", "数量更正"].includes(kind))
              Object.assign(event, {
                execution_kind: kind,
                quantity:
                  kind === "数量更正"
                    ? -Math.abs(Number(quantity))
                    : Number(quantity),
                unit: task.unit,
                ...(kind === "数量更正"
                  ? { reverses_id: original, reason }
                  : {}),
              });
            else
              Object.assign(event, {
                execution_kind: kind,
                test_case_id: selected,
                ...(kind === "用例执行"
                  ? {
                      test_result: result,
                      uat_steps: runSnapshot(selectedCase, runValues),
                      environment,
                      attempt:
                        Math.max(
                          0,
                          ...data.quantities
                            .filter((e) => e.test_case_id === selected)
                            .map((e) => e.attempt || 0),
                        ) + 1,
                    }
                  : {}),
              });
            commit(
              (d) => addExecution(d, event, { planId: existing?.record_id }),
              kind === "日计划" ? "保存测试日计划" : "登记" + kind,
            );
            onClose();
          } catch (e) {
            setError(e.message);
          }
        }}
      >
        <div className="form-body form-grid">
          <Field label={kind === "日计划" ? "计划日期" : "实际执行日期"}
            hint={existing && dayPlan ? `原日期 ${existing.business_date}。改期会移动此计划。` : undefined} required>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          {["日计划", "数量确认", "数量更正"].includes(kind) ? (
            <Field
              label={
                (kind === '数量确认' ? '本次新增完成量' : kind === '数量更正' ? '冲减数量' : '数量') + ' / ' + task.unit
              }
              hint={progress ? `目标 ${progress.planned} ${task.unit} · 已确认 ${progress.completed} ${task.unit} · 剩余 ${remaining} ${task.unit}` : undefined}
              required
            >
              <input
                type="number"
                required
                min={dayPlan ? 0 : minimumQuantity}
                step={minimumQuantity}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </Field>
          ) : (
            <Field label="测试用例" required>
              <select
                required
                value={selected}
                onChange={(e) => { setSelected(e.target.value); setResult(""); setChosenEnvironment(null); }}
              >
                <option value="">请选择测试用例</option>
                {cases.map((c) => (
                  <option key={c.record_id} value={c.record_id}>
                    {c.content}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {!dayPlan && <Field label="执行人" required>
            <select required value={performer} onChange={e => setPerformer(e.target.value)}>
              <option value="">请选择在用项目成员</option>
              {members.map(member => <option key={member.member_id} value={member.member_id}>
                {[member.name, member.role, member.organization].filter(Boolean).join(' · ')}
              </option>)}
            </select>
          </Field>}
          {!dayPlan && !members.length && <Notice>请先在项目资料与团队中登记在用成员，再保存执行记录。</Notice>}
          {kind === "用例执行" && (<>
            {definitionIncomplete && <Notice tone="amber">此用例的步骤、预期结果或接口信息尚未完整，请先在用例详情补充后再测试。</Notice>}
            <Field label="执行环境" hint={recommendedEnvironment ? "接口用例建议先在测试环境执行，可按实际情况改选。" : undefined}>
              <select value={environment} onChange={e => setChosenEnvironment(e.target.value)}>
                <option value="">未标注</option>
                {WORK_ENVIRONMENTS.map(value => <option key={value}>{value}</option>)}
              </select>
            </Field>
            {selectedCase && <RunSteps key={selected} history={data.quantities.filter(row => row.test_case_id === selected && row.execution_kind === "用例执行").sort((a,b) => b.attempt-a.attempt)} steps={runSteps} values={runValues} onChange={updateEvidence}/>}
            <Field label="测试结果" required>
              <select
                required
                value={result}
                onChange={(e) => setResult(e.target.value)}
              >
                <option value="">请选择实际结果</option>
                <option>通过</option>
                <option>失败</option>
                <option>受阻</option>
              </select>
            </Field>
          </>)}
          {kind === "数量更正" && (
            <>
              <Field label="原确认记录">
                <select
                  value={original}
                  onChange={(e) => setOriginal(e.target.value)}
                >
                  {data.quantities
                    .filter(
                      (e) =>
                        e.task_id === task.task_id &&
                        e.execution_kind === "数量确认",
                    )
                    .map((e) => (
                      <option key={e.record_id} value={e.record_id}>
                        {e.business_date} · {e.quantity} {e.unit}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="更正原因" wide required>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
            </>
          )}
          {kind === "完成确认" && <Notice tone={['失败', '受阻'].includes(latestResult) ? 'amber' : undefined}>
            <strong>最近结果：{latestResult || '未登记'}</strong>
            <p>本次保存执行确认。测试结果及关联问题继续在用例中查看。</p>
          </Notice>}
          {error && <Notice tone="red">{error}</Notice>}
        </div>
        <footer>
          <Btn type="button" onClick={onClose}>
            取消
          </Btn>
          <Btn primary type="submit" disabled={!canSave}>
            {kind === '用例执行' ? result === '通过' ? '通过并完成' : ['失败', '受阻'].includes(result) ? '保存本轮结果' : '完成测试' : '保存记录'}
          </Btn>
        </footer>
      </form>
    </Modal>
  );
}
