import React, { useEffect, useMemo, useRef, useState } from "react";
import "./issue-card.css";
import { isExecutablePlanTask } from '../data-model/engineering/rules.mjs';
import { ArrowRight, Link2, Clock, AlertTriangle, X } from "lucide-react";
import { useApp } from "./store.jsx";
import { uid, MAJORS, schema } from "./data.mjs";
import { formatProjectDateTime } from "./project-time.mjs";
import { normalizeIssueCategory } from "./issue-categories.mjs";
import { DAILY_ISSUE_DIMENSIONS, DAILY_ISSUE_RANGES, readDailyIssueDrilldown, resolveDailyIssueDrilldown } from './daily-issue-focus.mjs';
import './daily-issue-focus.css';
import { issueElement, issueImpactIndex, matchesIssueElements } from "./issue-review.mjs";
import { WORK_ENVIRONMENTS, workEnvironment } from "./work-environment.mjs";
import {
  metrics,
  overdue,
  workdays,
  exceptions,
  blocks,
  taskBlockers,
  issueAge,
  isOpenIssue,
} from "./domain.mjs";
import { EditForm, ISSUE_FEEDBACK_FIELDS, newDefaults } from "./forms.jsx";
import { IssueTrace } from "./DeviceWork.jsx";
import { EvidenceSteps } from "./UatSteps.jsx";
import { ManageOptionsButton } from "./ProjectOptions.jsx";
import { IssueProgress, IssueProgressForm, IssueStatusForm } from "./IssueProgress.jsx";
import { ReleaseForm, ReleaseLinks } from "./ReleaseLinks.jsx";
import { IssueImpactPreview } from "./RelationFields.jsx";
import { DeviceIssueFilter } from './DeviceIssueFilter.jsx';
import { DevicePagination } from './DevicePicker.jsx';
import { buildDeviceIndex, searchDevices, buildDeviceIssueIndex, deviceIssueIds, deviceIdentity, devicePage } from './device-search.mjs';
import { entityName, releaseLink, related } from "./linked-work.mjs";
import { PROGRESS_HOLD, holdProgress } from './progress-impact.mjs';
import { ProgressImpact, RestoreProgressForm, CorrectIssueLinkForm } from './ProgressImpact.jsx';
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

const issueCategory = issue => normalizeIssueCategory(issue.issue_type) || "未分类";
const issueOwner = issue => String(issue.owner_name ?? "").trim() || "待分配";
const issueOptions = (issues, label) =>
  [...new Set(issues.map(label))].sort((a, b) => a.localeCompare(b, "zh-CN"));
const issueFields = schema.tables.find(table => table.key === "issues").fields;
const issueFieldLabels = new Map(issueFields.map(field => [field.key, field.label]));
const issueStatuses = issueFields.find(field => field.key === "status").options;
const ISSUE_TEXT_FIELDS = [
  ['description', '故障描述'],
  ['root_cause', '根因分析'],
  ['temporary_solution', '临时解决措施'],
  ['permanent_solution', '永久解决方案'],
];
const ISSUE_TIME_FIELDS = new Set(['reported_at', 'occurred_at', 'discovered_at', 'resolved_at', 'closed_at', 'expected_release']);
const ISSUE_ELEMENT_FILTERS = {
  discovery_party: { key: 'source', label: '问题发现方' },
  phase: { key: 'phase', label: '项目阶段' },
  responsible_org: { key: 'org', label: '责任方' },
};

export function Issues() {
  const { today, data, commit, selection, navigate, role } = useApp();
  const [tab, setTab] = useState(selection?.blockerTaskId ? "阻隔关系" : selection?.requestId ? "需求与变更" : "问题清单"),
    [blockerTaskId, setBlockerTaskId] = useState(selection?.blockerTaskId || ''),
    [selected, setSelected] = useState(selection?.issueId || ""),
    [detailOpen, setDetailOpen] = useState(!!selection?.issueId),
    [filter, setFilter] = useState(selection?.overdue ? "超时" : "全部"),
    [dailyDrilldown, setDailyDrilldown] = useState(() => readDailyIssueDrilldown(selection?.dailyIssueDrilldown)),
    [severity, setSeverity] = useState(""),
    [environment, setEnvironment] = useState(""),
    [category, setCategory] = useState(""),
    [owner, setOwner] = useState(""),
    [sourceSheet, setSourceSheet] = useState(""),
    [elements, setElements] = useState({}),
    [edit, setEdit] = useState(() => {
      const request = data.requests.find(row => row.record_id === selection?.requestId);
      return request ? { table: "requests", row: request } : null;
    }),
    [progressIssue, setProgressIssue] = useState(null),
    [statusEntry, setStatusEntry] = useState(null),
    [link, setLink] = useState(null),
    [reviewing, setReviewing] = useState(null),
    [releaseSource, setReleaseSource] = useState(null),
    [correcting, setCorrecting] = useState(null),
    [deviceQuery, setDeviceQuery] = useState(() => selection?.deviceId ? deviceIdentity(data.devices.find(d => d.device_id === selection.deviceId)) : ''),
    [deviceId, setDeviceId] = useState(selection?.deviceId || ''),
    [includeReleased, setIncludeReleased] = useState(false),
    [issuePaging, setIssuePaging] = useState({ key: '', page: 0 });
  const issueFilterControl = useRef(null);
  const issueList = useRef(null);
  const listPosition = useRef(null);
  const childOpen = !!(edit || progressIssue || statusEntry || link || correcting || reviewing || releaseSource);
  const lastDetailControl = useRef(null);
  const childWasOpen = useRef(false);
  useEffect(() => {
    const returning = childWasOpen.current && !childOpen && detailOpen;
    childWasOpen.current = childOpen;
    if (returning) {
      const frame = requestAnimationFrame(() => lastDetailControl.current?.focus({ preventScroll: true }));
      return () => cancelAnimationFrame(frame);
    }
  }, [childOpen, detailOpen]);
  const deviceIndex = useMemo(() => buildDeviceIndex(data.devices, data.scopes, data.links), [data.devices, data.scopes, data.links]);
  const activeDeviceRelations = useMemo(() => buildDeviceIssueIndex(data.links), [data.links]);
  const deviceRelations = useMemo(() => includeReleased ? buildDeviceIssueIndex(data.links, true) : activeDeviceRelations, [data.links, includeReleased, activeDeviceRelations]);
  const matchedDevices = useMemo(() => searchDevices(deviceIndex, { query: deviceQuery }), [deviceIndex, deviceQuery]);
  const selectedDevice = deviceIndex.byId.get(deviceId)?.device;
  const deviceFilterActive = !!deviceId || !!deviceQuery.trim();
  const activeMatchingIssueIds = deviceFilterActive ? deviceIssueIds(activeDeviceRelations, deviceId ? [deviceId] : matchedDevices.map(e => e.id)) : null;
  const matchingIssueIds = deviceFilterActive ? deviceIssueIds(deviceRelations, deviceId ? [deviceId] : matchedDevices.map(e => e.id)) : null;
  const m = metrics(data),
    table = tab === "风险跟踪" ? "risks" : "requests";
  const latestUpdates = useMemo(() => new Map((data.issue_updates || []).map(row => [row.issue_id, row])), [data.issue_updates]);
  const impacts = useMemo(() => issueImpactIndex(data, today), [data, today]);
  const updateElement = (key, value) => setElements(current => ({ ...current, [key]: value }));
  const extraCount = ['source', 'phase', 'org'].filter(key => elements[key]).length;
  const categories = useMemo(() => issueOptions(data.issues, issueCategory), [data.issues]);
  const owners = useMemo(() => issueOptions(data.issues, issueOwner), [data.issues]);
  const sourceSheets = useMemo(() => [...new Set(data.issues.map(row => row.source_sheet).filter(Boolean))], [data.issues]);
  const importedDateGaps = data.issues.filter(row => row.source_sheet && isOpenIssue(row) && !row.occurred_at).length;
  const dailyScope = useMemo(() => resolveDailyIssueDrilldown(dailyDrilldown, data.issues), [dailyDrilldown, data.issues]);
  const rows = (dailyScope ? dailyScope.rows : data.issues).filter(
    (i) =>
      (!matchingIssueIds || matchingIssueIds.has(i.issue_id)) &&
      (!severity || i.severity === severity) &&
      (!environment || workEnvironment(i.environment) === (environment === "unassigned" ? "" : environment)) &&
      (!category || issueCategory(i) === category) &&
      (!owner || issueOwner(i) === owner) &&
      (!sourceSheet || i.source_sheet === sourceSheet) &&
      matchesIssueElements(i, elements, impacts.get(i.issue_id), data) &&
      (filter === "全部" ||
        (filter === "超时" && overdue(i, data)) ||
        (filter === "未解决" && isOpenIssue(i)) ||
        (filter === "已关闭" && i.status === "已关闭")),
  );
  const issuePageKey = JSON.stringify([dailyDrilldown?.issueIds, filter, severity, environment, category, owner, sourceSheet, elements, deviceQuery, deviceId, includeReleased]);
  const initialIssuePage = Math.floor(Math.max(0, rows.findIndex(i => i.issue_id === selected)) / 20);
  const issuePage = devicePage(rows, issuePaging.key === issuePageKey ? issuePaging.page : initialIssuePage);
  const issue = detailOpen && data.issues.find(i => i.issue_id === selected);
  const feedbackKeys = issue ? ISSUE_FEEDBACK_FIELDS.filter(key => key !== "resolution" && !ISSUE_TEXT_FIELDS.some(([field]) => field === key) && String(issue[key] ?? "").trim()) : [];
  const activeFilters = [elements.keyword && `关键词 ${elements.keyword}`, elements.status, severity,
    environment === 'unassigned' ? '环境未标注' : environment, category, owner,
    elements.effect && { blocked: '有有效阻隔', review: '有待复核', clear: '无阻隔及待复核' }[elements.effect],
    ...['source', 'phase', 'org'].map(key => elements[key]), sourceSheet, deviceQuery.trim()].filter(Boolean);
  const setQuickFilter = value => {
    setFilter(value);
    if (value !== '全部') updateElement('status', '');
  };
  const openIssue = id => {
    listPosition.current = { scroll: window.scrollY, trigger: document.activeElement };
    setIssuePaging({ key: issuePageKey, page: issuePage.page });
    setSelected(id);
    setDetailOpen(true);
  };
  const backToIssues = () => {
    setDetailOpen(false);
    requestAnimationFrame(() => {
      const saved = listPosition.current;
      const marker = [...(issueList.current?.querySelectorAll('[data-issue-id]') || [])]
        .find(node => node.dataset.issueId === selected && node.getClientRects().length);
      const fallback = saved?.trigger?.isConnected && saved.trigger !== document.body ? saved.trigger : issueFilterControl.current;
      (marker?.closest('tr,button') || fallback)?.focus({ preventScroll: true });
      if (saved) window.scrollTo(0, saved.scroll);
    });
  };
  const selectDevice = id => { setDeviceId(id); setDeviceQuery(deviceIdentity(deviceIndex.byId.get(id)?.device)); };
  const clearDevice = () => { setDeviceId(''); setDeviceQuery(''); setIncludeReleased(false); };
  function openIssueMetric(nextFilter, nextElements = {}) {
    // The cards count the whole project, so discard narrower list filters.
    setDailyDrilldown(null);
    clearDevice();
    setSeverity('');
    setEnvironment('');
    setCategory('');
    setOwner('');
    setSourceSheet('');
    setElements(nextElements);
    setSelected('');
    setDetailOpen(false);
    setIssuePaging({ key: '', page: 0 });
    setFilter(nextFilter);
    setTab('问题清单');
    requestAnimationFrame(() => issueFilterControl.current?.focus());
  }
  function clearOverdueFilter() {
    setFilter('全部');
    issueFilterControl.current?.focus();
  }
  function clearDailyFilter() {
    setDailyDrilldown(null);
    setIssuePaging({ key: '', page: 0 });
    requestAnimationFrame(() => issueFilterControl.current?.focus());
  }
  function focusSavedIssue(row) {
    if (!detailOpen) {
      setTab("问题清单");
      setSelected(row.issue_id);
      setDetailOpen(true);
    }
  }
  return (
    <>
      <div className="page-heading issues-heading">
        <div>
          <h1>问题与风险</h1>
          <p>让每个问题都有责任人，每个阻隔都有下一步。</p>
        </div>
        <div className="actions">{tab === "问题清单" && <ManageOptionsButton type="issueKinds"/>}{tab === "风险跟踪" && <ManageOptionsButton type="riskLevels"/>}
        <AddBtn disabled={role === '项目总监'}
          onClick={() =>
            setEdit({
              table:
                tab === "风险跟踪"
                  ? "risks"
                  : tab === "需求与变更"
                    ? "requests"
                    : "issues",
              row: newDefaults[table] || newDefaults.issues,
              ...(tab === "问题清单" || tab === "阻隔关系"
                ? { row: { ...newDefaults.issues, environment: workEnvironment(environment), _deviceIds: selectedDevice ? [selectedDevice.device_id] : [] } }
                : {}),
            })
          }
        >
          登记
          {tab === "风险跟踪" ? "风险" : tab === "需求与变更" ? "需求" : "问题"}
        </AddBtn></div>
      </div>
      <Tabs
        items={["问题清单", "阻隔关系", "风险跟踪", "需求与变更"]}
        value={tab}
        onChange={setTab}
      />
      {["问题清单", "阻隔关系"].includes(tab) ? (
        <>
          <div className="stats compact">
            <Stat
              number={m.open}
              label="未解决问题"
              tone="ink"
              onClick={() => openIssueMetric("未解决")}
            />
            <Stat
              number={m.overdue}
              label="超时未解决"
              tone="red"
              onClick={() => openIssueMetric("超时")}
            />
            <Stat
              number={[...impacts.values()].filter(impact => impact.blocked).length}
              label="存在阻隔的问题"
              tone="orange"
              onClick={() => openIssueMetric('全部', { effect: 'blocked' })}
            />
            <Stat
              number={
                new Set(
                  blocks(data).map((l) => l.target_type + ":" + l.target_id),
                ).size
              }
              label="受阻任务与里程碑"
              tone="purple"
            />
          </div>
          {importedDateGaps > 0 && <p className="section-footnote">{importedDateGaps} 条未解决的导入问题尚未填写发生时间，超时状态待核对；原表发现时间已单独保留。</p>}
          {tab === "阻隔关系" ? (
            <>
              <div className="section-heading">
                <h2>逐条管理影响与解除</h2>
                <AddBtn disabled={role === '项目总监'} onClick={() => setLink({})}>
                  建立关联
                </AddBtn>
              </div>
              {blockerTaskId && <div className="catalog-toolbar">
                <strong>{entityName(data, "tasks", blockerTaskId)} · 有效阻隔</strong>
                <Btn small onClick={() => setBlockerTaskId("")}>查看全部关系</Btn>
              </div>}
              <Table
                rows={blockerTaskId ? taskBlockers(data, blockerTaskId) : data.links.filter((l) =>
                  ["阻隔", "影响", PROGRESS_HOLD].includes(l.relation),
                )}
                columns={[
                  {
                    label: "阻隔或影响来源",
                    render: l => l.source_type === "issues"
                      ? <button type="button" className="link-btn" onClick={() => openIssue(l.source_id)}>
                          {entityName(data, l.source_type, l.source_id)}</button>
                      : entityName(data, l.source_type, l.source_id),
                  },
                  { key: "relation", label: "关系" },
                  {
                    label: "受影响节点",
                    render: (l) =>
                      (l.target_type === "milestones"
                        ? data.milestones.find(
                            (m) => m.milestone_id === l.target_id,
                          )?.name
                        : data.tasks.find((t) => t.task_id === l.target_id)
                            ?.name) ||
                      entityName(data, l.target_type, l.target_id),
                  },
                  { label: "状态", render: (l) => <Tag>{l.status}</Tag> },
                  { key: "release_basis", label: "解除依据" },
                  {
                    label: "操作",
                    render: (l) => (
                      <Btn
                        small
                        disabled={l.status !== "有效" || role === '项目总监'}
                        onClick={() => setLink({ release: l })}
                      >
                        {l.relation===PROGRESS_HOLD?'确认恢复进度':'记录解除'}
                      </Btn>
                    ),
                  },
                ]}
              />
            </>
          ) : (
            <>
              {dailyScope && <section className="daily-issue-source-filter" aria-label="日报问题筛选">
                <div>
                  <h3>来自{dailyDrilldown.date ? ` ${dailyDrilldown.date} ` : ''}日报 · {DAILY_ISSUE_RANGES[dailyDrilldown.range]}
                    {dailyDrilldown.dimension ? ` · ${DAILY_ISSUE_DIMENSIONS[dailyDrilldown.dimension]}：${dailyDrilldown.label}` : ''}</h3>
                  <p>图表范围 {dailyDrilldown.issueIds.length} 个问题 · 当前可查看 {dailyScope.rows.length} 个 · 筛选后 {rows.length} 个</p>
                  <p>{dailyDrilldown.archived ? '按归档中的问题范围筛选，详情显示当前状态和责任人。' : '按点击时的图表范围筛选，可继续叠加下方条件。'}</p>
                  {dailyScope.missingIds.length > 0 && <p className="daily-issue-source-missing">其中 {dailyScope.missingIds.length} 个问题已不在当前项目中。</p>}
                </div>
                <Btn small onClick={clearDailyFilter}>清除日报筛选</Btn>
              </section>}
              <div className="issue-list-controls">
              <DeviceIssueFilter query={deviceQuery} onQuery={v => { setDeviceId(''); setDeviceQuery(v); }} device={selectedDevice}
                matches={matchedDevices} onChoose={selectDevice} onClear={clearDevice} relationIndex={deviceRelations}
                includeReleased={includeReleased} onIncludeReleased={setIncludeReleased} issueCount={rows.length}/>
              <div className="issue-quick-filters" role="group" aria-label="问题快捷筛选">
                {["全部", "未解决", "超时"].map(value => (
                  <Btn small key={value} ref={value === '全部' ? issueFilterControl : undefined}
                    aria-pressed={filter === value} onClick={() => setQuickFilter(value)}>
                    {value === '全部' ? dailyScope ? '范围内全部' : '全部问题' : value}
                  </Btn>
                ))}
              </div>
              <div className="toolbar issue-filters">
                <Field label="搜索问题">
                  <input type="search" value={elements.keyword || ''} placeholder="故障名称、描述、根因、措施或问题单号"
                    onChange={e => updateElement('keyword', e.target.value)} />
                </Field>
                <Select label="问题状态" value={elements.status || ''} onChange={value => {
                  updateElement('status', value);
                  if (!isOpenIssue({ status: value })) setFilter('全部');
                }}>
                  <option value="">全部状态</option>
                  {issueOptions([...data.issues, ...issueStatuses.map(status => ({ status }))], row => issueElement(row.status))
                    .map(status => <option key={status}>{status}</option>)}
                </Select>
                <Select label="影响状态" value={elements.effect || ''} onChange={value => updateElement('effect', value)}>
                  <option value="">全部影响</option>
                  <option value="blocked">有有效阻隔</option>
                  <option value="review">有待复核</option>
                  <option value="clear">无阻隔及待复核</option>
                </Select>
                <Select
                  label="故障等级"
                  value={severity}
                  onChange={setSeverity}
                >
                  <option value="">全部</option>
                  {["P1", "P2", "P3"].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </Select>
                <Select label="发生环境" value={environment} onChange={setEnvironment}>
                  <option value="">全部环境</option>
                  {WORK_ENVIRONMENTS.map(value => <option key={value}>{value}</option>)}
                  <option value="unassigned">未标注</option>
                </Select>
                <Select label="故障类别" value={category} onChange={setCategory}>
                  <option value="">全部分类</option>
                  {categories.map(value => <option key={value}>{value}</option>)}
                </Select>
                <Select label="责任人" value={owner} onChange={setOwner}>
                  <option value="">全部责任人</option>
                  {owners.map(value => <option key={value}>{value}</option>)}
                </Select>
                {sourceSheets.length > 0 && <Select label="来源分表" value={sourceSheet} onChange={setSourceSheet}>
                  <option value="">全部来源</option>
                  {sourceSheets.map(value => <option key={value}>{value}</option>)}
                </Select>}
              </div>
              <div className="issue-filter-summary">
                <span className="muted" role="status">
                  {filter === '超时' ? '已启用超时筛选 · ' : ''}{rows.length} 个问题
                </span>
                {(filter !== '全部' || activeFilters.length > 0) && <span className="muted">
                  已筛选 {filter !== '全部' ? [filter, ...activeFilters].join(' · ') : activeFilters.join(' · ')}
                </span>}
                {filter === '超时' && <Btn small onClick={clearOverdueFilter}>清除超时筛选</Btn>}
                {(dailyScope || filter !== '全部' || severity || environment || category || owner || sourceSheet || deviceFilterActive || Object.values(elements).some(Boolean)) &&
                  <Btn small onClick={() => openIssueMetric('全部')}>清除筛选</Btn>}
              </div>
              <details className="issue-link-history issue-element-filters">
                <summary>更多问题要素{extraCount > 0 ? `（已选 ${extraCount} 项）` : ''}</summary>
                <div className="toolbar issue-filters">
                  {Object.entries(ISSUE_ELEMENT_FILTERS).map(([field, { key, label }]) =>
                    <Select key={key} label={label} value={elements[key] || ''} onChange={value => updateElement(key, value)}>
                      <option value="">全部</option>
                      {issueOptions(data.issues, row => issueElement(row[field])).map(value => <option key={value}>{value}</option>)}
                    </Select>
                  )}
                </div>
              </details>
              </div>
              <div className="issue-results">
                <div className="issue-list" ref={issueList}>
                  <div className="issue-desktop-list">
                  <Table
                    rows={issuePage.rows}
                    empty={<Empty
                      title={filter === '超时' ? '当前筛选没有超时未解决的问题' : '没有符合条件的问题'}
                      text="可调整问题状态、影响状态或其他筛选条件。"
                      action={deviceFilterActive ? <Btn onClick={clearDevice}>清除设备筛选</Btn> : null}
                    />}
                    onRow={(i) => openIssue(i.issue_id)}
                    columns={[
                      {
                        label: "故障名称 / 类别",
                        render: (i) => (
                          <div className="issue-title" data-issue-id={i.issue_id}>
                            <strong>
                              {i.title || (i.description || "").slice(0, 25)}
                            </strong>
                            <small>
                              {issueCategory(i)} · {workEnvironment(i.environment) || "环境未标注"}
                            </small>
                            {i.source_sheet && <small>{i.source_sheet} · 原编号 {i.source_number || '未填'} · 第 {i.source_row} 行</small>}
                            {(i.discovery_party || i.phase || i.responsible_org || i.external_no) && <small>
                              {[i.discovery_party, i.phase, i.responsible_org, i.external_no].filter(Boolean).join(' · ')}
                            </small>}
                            {latestUpdates.has(i.issue_id) && <small className="issue-latest-update">{latestUpdates.get(i.issue_id).note}</small>}
                          </div>
                        ),
                      },
                      { label: "报障 / 发现时间", render: i => <time dateTime={i.reported_at || i.discovered_at || undefined} className="issue-reported-time">{i.reported_at ? formatProjectDateTime(i.reported_at, data) : i.discovered_at ? `发现 ${formatProjectDateTime(i.discovered_at, data)}` : '未记录'}</time> },
                      { label: "故障等级", render: i => <Tag>{i.severity}</Tag> },
                      { label: "问题提出人", render: i => i.proposer_name || '未记录' },
                      { label: "责任人", render: issueOwner },
                      {label:'受影响设备',render:i=>{const ids=[...(activeDeviceRelations.byIssue.get(i.issue_id)||[])];if(!ids.length && deviceFilterActive && includeReleased)return '仅历史设备关联';return ids.length?`${ids.length} 台 · ${ids.slice(0,2).map(id=>deviceIdentity(deviceIndex.byId.get(id)?.device)).join('、')}${ids.length>2?'…':''}`:'未指定';}},
                      {
                        label: "问题状态",
                        render: (i) => (
                          <>
                            <Tag>{i.status}</Tag>
                            {!!impacts.get(i.issue_id)?.blocked && <small className="red-text block">有效阻隔 {impacts.get(i.issue_id).blocked}</small>}
                            {!!impacts.get(i.issue_id)?.review && <small className="block">待复核 {impacts.get(i.issue_id).review}</small>}
                            {deviceFilterActive && includeReleased && !activeMatchingIssueIds.has(i.issue_id) && <small className="block muted">历史设备关联</small>}
                            {overdue(i, data) && (
                              <small className="red-text block">
                                超时{" "}
                                {issueAge(i, data) -
                                  Number(
                                    data.project[
                                      i.severity.toLowerCase() + "_days"
                                    ],
                                  )}{" "}
                                工作日
                              </small>
                            )}
                          </>
                        ),
                      },
                    ]}
                  />
                  </div>
                  <div className="issue-mobile-list">
                    {issuePage.rows.map(row => (
                      <button className="issue-mobile-row" type="button" key={row.issue_id}
                        data-issue-id={row.issue_id} onClick={() => openIssue(row.issue_id)}>
                        <strong>{row.title || (row.description || '').slice(0, 25)}</strong>
                        {row.source_sheet && <span className="issue-mobile-meta">{row.source_sheet} · 原编号 {row.source_number || '未填'} · 第 {row.source_row} 行</span>}
                        <span className="issue-mobile-meta">
                          <Tag>{row.severity}</Tag><span>{issueCategory(row)}</span><Tag>{row.status}</Tag>
                          {!!impacts.get(row.issue_id)?.blocked && <span className="red-text">有阻隔</span>}
                          {overdue(row, data) && <span className="red-text">超时</span>}
                        </span>
                        <span className="issue-mobile-meta">报障时间 <time dateTime={row.reported_at || undefined}>{formatProjectDateTime(row.reported_at, data) || '未记录'}</time></span>
                        {!row.reported_at && row.discovered_at && <span className="issue-mobile-meta">发现时间 <time dateTime={row.discovered_at}>{formatProjectDateTime(row.discovered_at, data)}</time></span>}
                        <span className="issue-mobile-meta">问题提出人 {row.proposer_name || '未记录'} · 责任人 {issueOwner(row)}</span>
                      </button>
                    ))}
                    {!issuePage.rows.length && <Empty title="没有符合条件的问题" text="可调整筛选条件或清除筛选" />}
                  </div>
                  <DevicePagination page={issuePage} label="问题列表分页" onChange={p => {
                    setIssuePaging({ key: issuePageKey, page: p });
                  }}/>
                </div>

              </div>
            </>
          )}
        </>
      ) : (
        <>
          <div className="section-heading">
            <h2>{tab}</h2>
            <span className="muted">按项目需要添加，保留原表记录内容</span>
          </div>
          <Table
            rows={data[table]}
            onRow={(r) => setEdit({ table, row: r })}
            columns={[
              {
                key: "name",
                label: tab === "风险跟踪" ? "风险事项" : "需求名称",
              },
              {
                key: "description",
                label: "说明",
                render: (r) => r.description || r.detail,
              },
              { key: "owner", label: "责任人" },
              { key: "status", label: "状态" },
              ...(table === "requests" ? [{ label: "发布与验证", render: row => <ReleaseLinks type="requests" id={row.record_id} /> }] : []),
            ]}
          />
        </>
      )}
      {issue && <Modal wide title={issue.title || "问题详情"} subtitle={["问题详情", issue.source_number ? `原编号 ${issue.source_number}` : issue.sequence ? `#${issue.sequence}` : "", issue.severity, issue.status || "状态待核对"].filter(Boolean).join(" · ")}
        onClose={backToIssues} suspended={childOpen}>
        <div className="issue-detail-card" onFocusCapture={event => { lastDetailControl.current = event.target; }}>
                    {selection?.hardwareReturn && selection.issueId === issue.issue_id && <Btn small
                      onClick={() => navigate("devices", selection.hardwareReturn)}>
                      {selection.hardwareReturn.deviceId ? "返回原设备登记" : "返回原任务"}
                    </Btn>}
                    {selection?.dailyReturn && <Btn small onClick={() => navigate("daily", { dailyView: selection.dailyReturn })}>返回本次日报</Btn>}
                    {selection?.testReturn && <Btn small onClick={() => navigate("tests", selection.testReturn)}>返回测试用例</Btn>}
                    {issue.source_sheet && <p className="section-footnote">来源：{issue.source_sheet} · 第 {issue.source_row} 行 · 原编号 {issue.source_number || '未填'} · 原状态 {issue.source_status || '未填'} · 原等级 {issue.source_severity || '未填'}</p>}
                    {role !== "项目总监" && <div className="issue-header-actions">
                      <Btn small primary onClick={() => setProgressIssue(issue)}>记录处理</Btn>
                      {issue.status === "已解决" ? <Btn small
                        onClick={() => setStatusEntry({ issue, action: "close" })}>记录关闭</Btn>
                        : isOpenIssue(issue) && <Btn small
                          onClick={() => setStatusEntry({ issue, action: "resolve" })}>记录解决</Btn>}
                      <Btn small onClick={() => setEdit({ table: "issues", row: issue })}>编辑问题资料</Btn>
                    </div>}
                    <dl className="details">
                      <dt>报障时间</dt>
                      <dd>{formatProjectDateTime(issue.reported_at, data) || '未记录'}</dd>
                      <dt>故障等级</dt>
                      <dd><Tag>{issue.severity}</Tag></dd>
                      <dt>故障类别</dt>
                      <dd>{issueCategory(issue)}</dd>
                      <dt>发生环境</dt>
                      <dd>{workEnvironment(issue.environment) || "未标注"}</dd>
                      <dt>问题提出人</dt>
                      <dd>{issue.proposer_name || "未记录"}</dd>
                      <dt>责任人</dt>
                      <dd>{issueOwner(issue)}</dd>
                      <dt>发生时间</dt>
                      <dd>{formatProjectDateTime(issue.occurred_at, data) || "未记录"}</dd>
                      <dt>发现时间</dt>
                      <dd>{formatProjectDateTime(issue.discovered_at, data) || "未记录"}</dd>
                      <dt>问题发现方</dt>
                      <dd>{issue.discovery_party || "未记录"}</dd>
                      <dt>项目阶段</dt>
                      <dd>{issue.phase || "未标注"}</dd>
                      <dt>责任方</dt>
                      <dd>{issue.responsible_org || "未标注"}</dd>
                      <dt>问题状态</dt>
                      <dd>
                        <Tag>{issue.status}</Tag>
                      </dd>
                      <dt>处理时限</dt>
                      <dd>
                        {data.project[issue.severity.toLowerCase() + "_days"]}{" "}
                        工作日
                        {overdue(issue, data) && (
                          <b className="red-text"> · 已超时</b>
                        )}
                      </dd>
                    </dl>
                    <div className="issue-analysis-fields">
                      {ISSUE_TEXT_FIELDS.map(([key, label]) => <section key={key} className="inspector-section">
                        <h3>{label}</h3>
                        <p className={issue[key] ? 'issue-long-text' : 'muted'}>{issue[key] || '未填写'}</p>
                      </section>)}
                    </div>
                    {issue.resolution && <details className="issue-link-history">
                      <summary>历史处理记录</summary>
                      <p className="issue-long-text">{issue.resolution}</p>
                    </details>}
                    {related(data, "issues", issue.issue_id, "quantities", "来源执行").map(run => <section className="inspector-section uat-steps" key={run.record_id}>
                      <h3>来源执行 · 第 {run.attempt} 轮 · {run.test_result}</h3>
                      <p>{[data.tests.find(c=>c.record_id===run.test_case_id)?.content, run.business_date, run.environment, run.performer_name].filter(Boolean).join(" · ")}</p>
                      <details><summary>查看本轮请求、响应与现场观察</summary><EvidenceSteps steps={run.uat_steps}/></details>
                    </section>)}
                    <ProgressImpact issueId={issue.issue_id} onReview={setReviewing}/>
                    <div className="inspector-section">
                      <h3>受影响的节点</h3>
                      {data.links
                        .filter(
                          (l) =>
                            l.source_id === issue.issue_id &&
                            l.target_type !== 'devices' &&
                            ["阻隔", "影响"].includes(l.relation),
                        )
                        .map((l) => (
                          <div key={l.link_id} className="impact-item">
                            <span className="impact-dot" />
                            <div>
                              <b>
                                {(l.target_type === "milestones"
                                  ? data.milestones.find(
                                      (m) => m.milestone_id === l.target_id,
                                    )?.name
                                  : data.tasks.find(
                                      (t) => t.task_id === l.target_id,
                                    )?.name) ||
                                  entityName(data, l.target_type, l.target_id)}
                              </b>
                              <small>
                                {l.relation} · {l.status}
                                {l.released_date
                                  ? ` · ${l.released_date} · ${l.release_basis}`
                                  : ""}
                              </small>
                            </div>
                            {l.status === "有效" && (
                              <button
                                className="link-btn"
                                onClick={() => setLink({ release: l })}
                              >
                                解除
                              </button>
                            )}
                          </div>
                        ))}
                      <button
                        className="link-btn"
                        onClick={() => setLink({ issueId: issue.issue_id })}
                      >
                        ＋ 添加影响或阻隔
                      </button>
                    </div>
                    <div className="inspector-section">
                      <h3>问题登记时的下一步</h3>
                      <p>{issue.next_action || "待填写"}</p>
                      <small className="muted">
                        预计解除：{formatProjectDateTime(issue.expected_release, data) || "待确认"}
                      </small>
                    </div>
                    <IssueProgress key={issue.issue_id} issue={issue} />
                    {feedbackKeys.length > 0 && <details className="issue-link-history">
                      <summary>处理、确认与问题单号</summary>
                      <dl className="details issue-feedback">
                        {feedbackKeys.map(key => <React.Fragment key={key}>
                          <dt>{issueFieldLabels.get(key)}</dt>
                          <dd className="issue-long-text">{ISSUE_TIME_FIELDS.has(key) ? formatProjectDateTime(issue[key], data) : issue[key]}</dd>
                        </React.Fragment>)}
                      </dl>
                    </details>}
                    <section className="inspector-section">
                      <h3>发布与验证</h3>
                      <p className="muted">按需关联本问题涉及的修复版本和验证记录。</p>
                      <ReleaseLinks type="issues" id={issue.issue_id} onCreate={setReleaseSource} />
                    </section>
                    <IssueTrace issue={issue} onRelease={l=>setLink({release:l})} onCorrect={setCorrecting}/>
                    <details className="issue-link-history"><summary>关联记录与误关联更正</summary>
                      <p className="muted">选错对象或影响判断有误时使用更正；实际处理完成请解除阻隔或复核。设备关联请在上方设备名单中办理。</p>
                      {data.links.filter(l => l.source_type === 'issues' && l.source_id === issue.issue_id && l.target_type !== 'devices' && ['关联', '影响', '阻隔', PROGRESS_HOLD].includes(l.relation)).map(l => <div className="impact-item" key={l.link_id}>
                        <div><b>{entityName(data, l.target_type, l.target_id)}</b><small>{l.relation} · {l.release_method || l.status}{l.release_basis ? ` · ${l.release_basis}` : ''}</small></div>
                        {l.status === '有效' && <Btn small disabled={role === '项目总监'} onClick={() => setCorrecting(l)}>更正误关联</Btn>}
                      </div>)}
                    </details>
                    <p className="section-footnote">
                      问题解决后，关联阻隔仍需填写解除依据。
                    </p>
        </div>
      </Modal>}
      {reviewing && <RestoreProgressForm {...reviewing} onClose={() => setReviewing(null)} />}
      {releaseSource && <ReleaseForm source={releaseSource} onClose={() => setReleaseSource(null)}
        onSaved={release => navigate("tests", { tab: "发布与验证", releaseId: release.id })} />}
      {progressIssue && <IssueProgressForm key={progressIssue.issue_id} issue={progressIssue}
        onClose={() => setProgressIssue(null)} />}
      {statusEntry && <IssueStatusForm {...statusEntry} onClose={() => setStatusEntry(null)} />}
      {edit && <EditForm {...edit} onSaved={edit.table === "issues" ? focusSavedIssue : undefined} onClose={() => setEdit(null)} />}
      {link && <LinkForm {...link} onClose={() => setLink(null)} />}
      {correcting && <CorrectIssueLinkForm link={correcting} onClose={() => setCorrecting(null)}/>}
    </>
  );
}
function LinkForm({ issueId: initialIssueId, release, onClose }) {
  const { today, data, commit } = useApp();
  const [issueId, setIssueId] = useState(initialIssueId || ''),
    [target, setTarget] = useState(''),
    [relation, setRelation] = useState("影响"),
    [basis, setBasis] = useState(""),
    [date, setDate] = useState(today),
    [error, setError] = useState("");
  const source = data.issues.find(i => i.issue_id === issueId);
  const issueLabel = i => [i.sequence && `#${i.sequence}`, i.title || i.description || i.issue_id, i.status].filter(Boolean).join(' · ');
  if(release?.relation===PROGRESS_HOLD)return <RestoreProgressForm link={release} onClose={onClose}/>;
  return (
    <Modal
      title={release ? "记录解除依据" : "关联受影响节点"}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            if (release && !basis.trim()) throw Error("请填写实际解除依据");
            if (date > today) throw Error("实际解除日期不能在未来");
            commit(
              (d) => {
                if (release) {
                  const l = d.links.find((l) => l.link_id === release.link_id);
                  releaseLink(d, l.link_id, date, basis);
                } else {
                  const [target_type, target_id] = target.split(":");
                  const source = d.issues.find(i => i.issue_id === issueId);
                  if(!source)throw Error('请先选择问题');
                  if(['已关闭','已作废'].includes(source.status) && relation !== '影响')throw Error('问题关闭后不能新增阻隔或复核要求');
                  if(!target_id || !d[target_type]?.some(r=>(r.task_id||r.milestone_id)===target_id))throw Error('请选择有效受影响节点');
                  if(relation===PROGRESS_HOLD){if(target_type!=='tasks')throw Error('进度影响请选择具体动作');holdProgress(d,issueId,target_id,basis);return;}
                  if (
                    d.links.some(
                      (l) =>
                        l.source_id === issueId &&
                        l.target_id === target_id &&
                        l.relation === relation &&
                        l.status === "有效",
                    )
                  )
                    throw Error("已有相同有效关联");
                  d.links.push({
                    link_id: uid("LINK"),
                    relation,
                    source_type: "issues",
                    source_id: issueId,
                    target_type,
                    target_id,
                    status: "有效",
                    description: basis,
                    effective_date: today,
                  });
                }
              },
              release ? "解除关联阻隔" : "建立问题关联",
            );
            onClose();
          } catch (e) {
            setError(e.message);
          }
        }}
      >
        <div className="form-body form-grid">
          {release ? (
            <Field label="实际解除日期">
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
          ) : (
            <>
              <Field label="来源问题" wide required={!initialIssueId}>
                {initialIssueId ? (
                  <p>{source ? issueLabel(source) : '来源问题已不存在'}</p>
                ) : (
                  <select required value={issueId} onChange={e => { setIssueId(e.target.value); setError(''); }}>
                    <option value="">请选择来源问题</option>
                    {data.issues.map(i => <option key={i.issue_id} value={i.issue_id}>{issueLabel(i)}</option>)}
                  </select>
                )}
              </Field>
              {!data.issues.length && <Notice>请先登记问题，再建立关联。</Notice>}
              <Field label="关系类型">
                <select
                  value={relation}
                  onChange={(e) => { setRelation(e.target.value); setTarget(''); }}
                >
                  <option value="影响">仅记录影响，不改变进度</option>
                  <option value="阻隔">阻止继续执行</option>
                  <option value={PROGRESS_HOLD}>这项工作需要重新检查</option>
                </select>
              </Field>
              <Field label="受影响节点" required>
                <select
                  required
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  <option value="">请选择受影响的任务或里程碑</option>
                  {data.tasks
                    .filter(t => t.applicability === '适用' && t.status !== '已取消' && (relation !== PROGRESS_HOLD || isExecutablePlanTask(t, data.tasks)))
                    .map((t) => (
                      <option key={t.task_id} value={"tasks:" + t.task_id}>
                        {t.wbs} {t.name}
                      </option>
                    ))}
                  {(relation === PROGRESS_HOLD ? [] : data.milestones).map((m) => (
                    <option
                      key={m.milestone_id}
                      value={"milestones:" + m.milestone_id}
                    >
                      里程碑 · {m.name}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          )}
          <Field
            label={release ? "实际解除依据" : "影响说明"}
            wide
            required={Boolean(release)}
          >
            <textarea
              rows={4}
              value={basis}
              onChange={(e) => setBasis(e.target.value)}
            />
          </Field>
          {!release && source && target.startsWith('tasks:') && <IssueImpactPreview draft={{ issue_id: issueId,
            _taskIds: [target.slice(6)], _blockingTaskIds: relation === '阻隔' ? [target.slice(6)] : [],
            _progressHoldTaskIds: relation === PROGRESS_HOLD ? [target.slice(6)] : [] }}/>}
          {error && <Notice tone="red">{error}</Notice>}
        </div>
        <footer>
          <Btn type="button" onClick={onClose}>
            取消
          </Btn>
          <Btn primary type="submit" disabled={!release && (!source || !target)}>
            {release ? "确认解除" : "保存关联"}
          </Btn>
        </footer>
      </form>
    </Modal>
  );
}
