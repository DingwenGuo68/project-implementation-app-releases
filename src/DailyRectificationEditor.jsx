import React, { useMemo, useState } from 'react';
import { useApp } from './store.jsx';
import { Btn, Field, Modal } from './ui.jsx';
import { uid } from './data.mjs';
import { comparePlanWbs } from './project-config.mjs';
import { isExecutablePlanTask } from '../data-model/engineering/rules.mjs';
import { readRectificationGroups, saveRectificationGroups } from './daily-operations.mjs';
import './daily-operations.css';

const newGroup = () => ({ id: uid('RECT'), name: '', taskIds: [] });

export function DailyRectificationEditor({ onClose }) {
  const { data, commit, role } = useApp();
  const saved = useMemo(() => readRectificationGroups(data), [data]);
  const [groups, setGroups] = useState(() => saved.groups.length ? saved.groups.map(group => ({ ...group, taskIds: [...group.taskIds] })) : [newGroup()]);
  const [activeId, setActiveId] = useState(() => groups[0]?.id || '');
  const [search, setSearch] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [error, setError] = useState('');
  const tasks = useMemo(() => data.tasks.filter(task => isExecutablePlanTask(task, data.tasks)).sort(comparePlanWbs), [data]);
  const eligibleIds = useMemo(() => new Set(tasks.map(task => task.task_id)), [tasks]);
  const active = groups.find(group => group.id === activeId);
  const assigned = useMemo(() => new Map(groups.flatMap(group => group.taskIds.map(taskId => [taskId, group]))), [groups]);
  const needle = search.trim().toLocaleLowerCase();
  const visible = tasks.filter(task => (!selectedOnly || active?.taskIds.includes(task.task_id)) &&
    (!needle || `${task.wbs || ''} ${task.name || ''} ${task.owner_name || ''}`.toLocaleLowerCase().includes(needle)));
  const readOnly = role === '项目总监';

  function updateActive(change) {
    setError('');
    setGroups(current => current.map(group => group.id === activeId ? { ...group, ...change(group) } : group));
  }

  function addGroup() {
    const group = newGroup();
    setGroups(current => [...current, group]);
    setActiveId(group.id);
    setSearch('');
    setSelectedOnly(false);
    setError('');
  }

  function removeGroup() {
    const next = groups.filter(group => group.id !== activeId);
    setGroups(next);
    setActiveId(next[0]?.id || '');
    setSearch('');
    setSelectedOnly(false);
    setError('');
  }

  function save(event) {
    event.preventDefault();
    setError('');
    try {
      commit(next => saveRectificationGroups(next, groups), '已更新整改专项');
      onClose();
    } catch (failure) {
      setError(failure.message);
    }
  }

  return <Modal title="设置整改专项" subtitle="选择已有任务并归组，日报自动汇总各专项的完成进度与卡点。" onClose={onClose} wide>
    <form className="daily-rectification-editor" onSubmit={save}>
      <div className="form-body">
        {!!saved.errors.length && <div className="daily-op-warning" role="status"><strong>原配置有 {saved.errors.length} 项待核对。</strong>{saved.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
        <div className="daily-op-heading"><h3>整改专项 <span className="muted">{groups.length} 个</span></h3><Btn small type="button" onClick={addGroup} disabled={readOnly}>添加专项</Btn></div>
        {groups.length > 0 && <div className="daily-rectification-group-tabs" role="group" aria-label="选择整改专项">
          {groups.map((group, index) => <button type="button" key={group.id} aria-pressed={activeId === group.id} onClick={() => { setActiveId(group.id); setSearch(''); setSelectedOnly(false); }}>
            <span>{group.name.trim() || `未命名专项 ${index + 1}`}</span><small>{group.taskIds.length} 项</small>
          </button>)}
        </div>}
        {active ? <>
          <div className="daily-rectification-name-row">
            <Field label="专项名称" required><input value={active.name} disabled={readOnly} maxLength={100} onChange={event => updateActive(() => ({ name: event.target.value }))} placeholder="例如：仓位检测整改" /></Field>
            <Btn small type="button" disabled={readOnly} onClick={removeGroup}>移除该专项</Btn>
          </div>
          <div className="daily-rectification-task-tools">
            <Field label="搜索已有任务"><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="输入任务名称、WBS 或负责人" /></Field>
            <label className="daily-rectification-selected-only"><input type="checkbox" checked={selectedOnly} onChange={event => setSelectedOnly(event.target.checked)} />仅看本专项已选</label>
          </div>
          <div className="daily-rectification-task-count" role="status">本专项已选 <b>{active.taskIds.length}</b> 项 · 当前显示 {visible.length} / {tasks.length} 项可执行任务</div>
          {active.taskIds.some(taskId => !eligibleIds.has(taskId)) && <div className="daily-op-warning">
            <strong>以下原选任务已不可执行或不存在，请核对后移除：</strong>
            {active.taskIds.filter(taskId => !eligibleIds.has(taskId)).map(taskId => <div className="daily-rectification-invalid-task" key={taskId}><span>{data.tasks.find(task => task.task_id === taskId)?.name || taskId}</span><Btn small type="button" disabled={readOnly} onClick={() => updateActive(group => ({ taskIds: group.taskIds.filter(id => id !== taskId) }))}>移除该选择</Btn></div>)}
          </div>}
          <div className="daily-rectification-task-list" aria-label={`${active.name || '当前专项'}的任务选择`}>
            {visible.length ? visible.map(task => {
              const belongsTo = assigned.get(task.task_id);
              const elsewhere = belongsTo && belongsTo.id !== active.id;
              const checked = active.taskIds.includes(task.task_id);
              return <label key={task.task_id} className={`daily-rectification-task-option${elsewhere ? ' is-assigned' : ''}`}>
                <input type="checkbox" disabled={readOnly || Boolean(elsewhere && !checked)} checked={checked} onChange={event => {
                  const nextChecked = event.target.checked;
                  updateActive(group => ({ taskIds: nextChecked ? [...group.taskIds, task.task_id] : group.taskIds.filter(id => id !== task.task_id) }));
                }} />
                <span><strong>{task.wbs} {task.name}</strong><small>{task.owner_name || '责任人待分配'}{elsewhere && ` · 已分配到「${belongsTo.name || '未命名专项'}」`}</small></span>
              </label>;
            }) : <p className="daily-op-empty">{!tasks.length ? '主计划中暂无可执行任务。请先在计划中添加具体任务。' : selectedOnly ? '当前筛选下没有本专项已选任务。' : '没有匹配任务，请调整搜索条件。'}</p>}
          </div>
          <p className="daily-op-note">每项任务归入一个整改专项。需要调整归属时，先从原专项取消选择，再加入新专项。</p>
        </> : <p className="daily-op-empty">当前没有整改专项。点击“添加专项”后选择任务；直接保存将清空整改归组。</p>}
        {error && <div className="daily-op-warning" role="alert">{error}</div>}
      </div>
      <footer><span>{groups.length} 个专项 · 共选 {assigned.size} 项任务</span><Btn type="button" onClick={onClose}>取消</Btn><Btn type="submit" primary disabled={readOnly}>保存整改范围</Btn></footer>
    </form>
  </Modal>;
}
