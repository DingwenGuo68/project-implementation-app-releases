import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { activeTask } from '../data-model/engineering/rules.mjs';
import { ChartGantt, ChevronDown, ChevronRight, Maximize2 } from 'lucide-react';
import { useApp } from './store.jsx';
import { Btn, Modal } from './ui.jsx';
import { issueTaskIds, issueTaskLinks } from './issue-workflow.mjs';
import { actionLabel, availableActions } from './linked-work.mjs';
import { PROGRESS_HOLD, currentTaskStatus } from './progress-impact.mjs';
import { comparePlanWbs } from './project-config.mjs';
import { planBranches, visiblePlanRows } from './plan-view.mjs';
import { buildGanttTimeline, ganttBarPosition, ganttFitWindow, ganttGridBackground } from './gantt-view.mjs';
import './issue-task-gantt.css';

const taskLabel = task => [task.wbs, task.name].filter(Boolean).join(' ');

function taskPath(task, byId) {
  const path = new Set();
  while (task && !path.has(task.task_id)) {
    path.add(task.task_id);
    task = byId.get(task.parent_id);
  }
  return [...path];
}

function toggle(ids, id, checked) {
  const next = new Set(ids);
  if (checked) next.add(id);
  else next.delete(id);
  return [...next];
}

function TimelineAxis({ timeline }) {
  if (!timeline) return <div className="issue-gantt-axis">暂无计划日期</div>;
  let offset = 0, lastLabel = -100;
  return <div className="issue-gantt-axis" aria-hidden="true">
    {timeline.buckets.map(bucket => {
      const left = offset / timeline.days * 100;
      offset += bucket.days;
      if (left - lastLabel < 18 || left > 85) return null;
      lastLabel = left;
      return <span key={bucket.start} style={{ left: left + '%' }}>{bucket.label}</span>;
    })}
  </div>;
}

function TaskLane({ task, timeline, branch }) {
  const { planned_start: start, planned_finish: finish } = task;
  const position = timeline && ganttBarPosition(timeline, start, finish);
  const dates = start && finish ? start + ' 至 ' + finish
    : start ? '计划开始 ' + start : finish ? '计划完成 ' + finish : '未排期';
  return <div className="issue-gantt-lane" title={dates} aria-label={dates}>
    {position ? <span className={'issue-gantt-bar' + (position.point ? ' point' : '') + (branch ? ' summary' : '')}
      style={{ left: position.left + '%', width: position.point ? undefined : position.width + '%' }} />
      : <small>{start || finish ? '计划日期待核对' : '未排期'}</small>}
  </div>;
}

function TaskImpacts({ task, links, choices, closed, executable, onToggle }) {
  const id = task.task_id;
  const blocked = links.some(link => link.relation === '阻隔');
  const held = links.some(link => link.relation === PROGRESS_HOLD);
  const blocking = choices._blockingTaskIds.includes(id);
  const holding = choices._progressHoldTaskIds.includes(id);
  return <fieldset className="issue-gantt-impacts">
    <legend>{taskLabel(task)}的计划影响</legend>
    <label><input type="checkbox" checked={blocked || blocking} disabled={blocked || (closed && !blocking)}
      onChange={event => onToggle('_blockingTaskIds', id, event.target.checked)} />阻止继续执行{blocked && '（已生效）'}</label>
    <label><input type="checkbox" checked={held || holding} disabled={held || !executable || (closed && !holding)}
      onChange={event => onToggle('_progressHoldTaskIds', id, event.target.checked)} />这项工作需要重新检查{held && '（已生效）'}</label>
    {(task.planned_start || task.planned_finish) && <small>计划开始 {task.planned_start || '未填写'} · 计划完成 {task.planned_finish || '未填写'}</small>}
    {holding && !held && <small>保存问题后，此项暂不计入已完成进度，原执行记录保留。</small>}
    {!executable && <small>请选择具体动作设置复核。</small>}
    {!!links.length && <small>已保存的关联及影响可在问题详情中处理。</small>}
  </fieldset>;
}

function TaskPicker({ draft, onApply, onClose }) {
  const { data } = useApp();
  const [choices, setChoices] = useState(() => ({
    _taskIds: draft._taskIds || [],
    _blockingTaskIds: draft._blockingTaskIds || [],
    _progressHoldTaskIds: draft._progressHoldTaskIds || [],
  }));
  const [query, setQuery] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const [collapsed, setCollapsed] = useState([]);
  const tree = useMemo(() => {
    const tasks = [...data.tasks].sort(comparePlanWbs);
    const byId = new Map(tasks.map(task => [task.task_id, task]));
    const paths = new Map(tasks.map(task => [task.task_id, taskPath(task, byId)]));
    const eligible = new Set(availableActions(data).map(task => task.task_id));
    const links = new Map();
    for (const link of issueTaskLinks(data, draft.issue_id)) {
      if (!links.has(link.target_id)) links.set(link.target_id, []);
      links.get(link.target_id).push(link);
    }
    const candidates = new Set([...eligible, ...issueTaskIds(data, draft)]);
    const included = new Set();
    for (const task of tasks) {
      if (activeTask(task) || candidates.has(task.task_id)) {
        for (const id of paths.get(task.task_id)) included.add(id);
      }
    }
    const rows = tasks.filter(task => included.has(task.task_id));
    const fit = ganttFitWindow(rows);
    const timeline = fit && buildGanttTimeline(fit.start, fit.days, fit.scale);
    const searchLabels = new Map(rows.map(task => {
      const ancestors = paths.get(task.task_id).slice(1).map(id => taskLabel(byId.get(id)));
      const text = [task.task_id, actionLabel(data, task), ...ancestors].join(' ').toLocaleLowerCase();
      return [task.task_id, text];
    }));
    return { rows, paths, eligible, links, candidates, searchLabels, timeline,
      background: timeline && ganttGridBackground(timeline) };
  }, [data, draft]);
  const selected = new Set([...choices._taskIds, ...tree.links.keys()]);
  const needle = query.trim().toLocaleLowerCase();
  const matching = new Set();
  for (const task of tree.rows) {
    if (onlySelected && !selected.has(task.task_id)) continue;
    const path = tree.paths.get(task.task_id);
    if (!needle || tree.searchLabels.get(task.task_id).includes(needle)) {
      for (const id of path) matching.add(id);
    }
  }
  const filtered = tree.rows.filter(task => matching.has(task.task_id));
  const branches = planBranches(filtered);
  const visible = visiblePlanRows(filtered, new Set(collapsed));
  const closed = ['已关闭', '已作废'].includes(draft.status);

  function selectTask(id, checked) {
    setChoices(previous => ({
      _taskIds: toggle(previous._taskIds, id, checked),
      _blockingTaskIds: checked ? previous._blockingTaskIds : previous._blockingTaskIds.filter(value => value !== id),
      _progressHoldTaskIds: checked ? previous._progressHoldTaskIds : previous._progressHoldTaskIds.filter(value => value !== id),
    }));
  }
  function changeImpact(key, id, checked) {
    setChoices(previous => ({ ...previous, [key]: toggle(previous[key], id, checked) }));
  }
  return createPortal(<Modal wide title="项目甘特图 · 关联任务" subtitle={data.project.name} onClose={onClose}>
    <div className="issue-gantt-body">
      <div className="issue-gantt-tools">
        <input type="search" aria-label="搜索计划任务" placeholder="搜索任务名称、WBS 编号或负责人"
          value={query} onChange={event => { setQuery(event.target.value); setCollapsed([]); }}/>
        <label><input type="checkbox" checked={onlySelected}
          onChange={event => { setOnlySelected(event.target.checked); setCollapsed([]); }}/>只看已选（{selected.size}）</label>
      </div>
      <p className="issue-gantt-hint">{closed ? '问题已关闭或作废，已生效的影响可在问题详情中处理。'
        : '勾选任务后可在该行设置阻隔或复核，两项可同时选择。'}</p>
      <div className="issue-gantt-scroll" aria-label="项目任务与计划时间轴" style={{ '--ig-grid': tree.background }}>
        <div className="issue-gantt-header">
          <strong>任务结构</strong>
          <div><strong>计划日期</strong>{tree.timeline && <small>{tree.timeline.start} — {tree.timeline.end}</small>}
            <TimelineAxis timeline={tree.timeline}/></div>
        </div>
        {visible.map(task => {
          const id = task.task_id, title = taskLabel(task);
          const branch = branches.has(id), open = !collapsed.includes(id);
          const checked = selected.has(id), eligible = tree.eligible.has(id), saved = tree.links.get(id) || [];
          const name = <span className="issue-gantt-name"><b>{title}</b>{tree.candidates.has(id) &&
            <small>{task.owner_name || '待分配'} · {currentTaskStatus(task, data)}</small>}</span>;
          return <div key={id} className={'issue-gantt-item' + (checked ? ' selected' : '')}>
            <div className="issue-gantt-row">
              <div className="issue-gantt-title" style={{ '--ig-depth': Math.min(5, tree.paths.get(id).length - 1) }}>
                {branch && <button className="icon-btn" type="button" aria-expanded={open} aria-label={(open ? '折叠' : '展开') + title}
                  onClick={() => setCollapsed(previous => toggle(previous, id, open))}>
                  {open ? <ChevronDown size={16}/> : <ChevronRight size={16}/>}
                </button>}
                {tree.candidates.has(id) ? <label><input type="checkbox" checked={checked}
                  aria-label={title} disabled={saved.length > 0 || (!eligible && !checked)}
                  onChange={event => selectTask(id, event.target.checked)}/>{name}</label> : name}
              </div>
              <TaskLane task={task} timeline={tree.timeline} branch={branch}/>
            </div>
            {checked && <TaskImpacts task={task} links={saved} closed={closed} choices={choices}
              executable={eligible} onToggle={changeImpact}/>}
          </div>;
        })}
        {!visible.length && <p className="issue-gantt-empty">{query.trim() ? '没有匹配任务，试试其他名称、编号或负责人。'
          : onlySelected ? '尚未选择任务。取消“只看已选”可浏览计划。' : '当前项目暂无可关联任务。'}</p>}
      </div>
    </div>
    <footer><span aria-live="polite">已选 {selected.size} 项任务</span>
      <Btn type="button" onClick={onClose}>取消</Btn>
      <Btn type="button" primary onClick={() => onApply(choices)}>确认选择</Btn>
    </footer>
  </Modal>, document.body);
}

export function IssueTaskGantt({ draft, setDraft }) {
  const { data } = useApp();
  const [open, setOpen] = useState(false);
  const selected = new Set(issueTaskIds(data, draft));
  const rows = data.tasks.filter(task => selected.has(task.task_id)).sort(comparePlanWbs);
  return <>
    <button type="button" className="issue-gantt-entry" aria-label="展开项目甘特图" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <ChartGantt size={21} aria-hidden="true"/>
      <span><strong>展开项目甘特图</strong><small>{rows.length
        ? rows.slice(0, 2).map(taskLabel).join('、') + (rows.length > 2 ? ' 等 ' + rows.length + ' 项' : '')
        : '按项目计划选择任务和影响'}</small></span>
      <Maximize2 size={17} aria-hidden="true"/>
    </button>
    {open && <TaskPicker draft={draft} onClose={() => setOpen(false)} onApply={choices => {
      setDraft(previous => ({ ...previous, ...choices }));
      setOpen(false);
    }}/>}
  </>;
}
