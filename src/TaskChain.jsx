import React, { useMemo, useState } from 'react';
import { useApp } from './store.jsx';
import { Btn, Field, Modal, Notice } from './ui.jsx';
import { currentMember } from './current-member.mjs';
import { WORK_CONTENT_OPTIONS } from './work-content.mjs';
import { CHAIN_TEMPLATES, chainDeviceGroups, chainParents, chainStepName, defaultChainTemplate, previewTaskChain, createTaskChain } from './task-chain.mjs';
import './task-chain.css';

const byWbs = (a, b) => String(a.wbs).localeCompare(String(b.wbs), 'en', { numeric: true });
const later = (a, b) => (a || '') > (b || '') ? a : b;

export function TaskChain({ hardwareRoute, onClose }) {
  const { data, today, role, commit, notify, navigate } = useApp();
  const groups = chainDeviceGroups(data);
  const parents = useMemo(() => [...chainParents(data)].sort(byWbs), [data]);
  const members = data.members.filter(member => member.active !== '否' && member.name?.trim());
  const [scopeId, setScopeId] = useState(groups[0]?.scope.scope_id || '');
  const group = groups.find(row => row.scope.scope_id === scopeId);
  // 归属节点默认取名称里包含设备型号的工作节点，例如“Q1P实施”。
  const guessParent = scope => parents.find(task => scope?.device_model && task.name.includes(scope.device_model))?.task_id || '';
  const [parentId, setParentId] = useState(() => guessParent(group?.scope));
  const parent = parents.find(task => task.task_id === parentId);
  const [ownerId, setOwnerId] = useState(() => currentMember(data, role)?.member_id || members[0]?.member_id || '');
  const [start, setStart] = useState(() => later(today, parent?.planned_start));
  const [templateId, setTemplateId] = useState(() => defaultChainTemplate(group?.scope).id);
  const [steps, setSteps] = useState(() => structuredClone(defaultChainTemplate(group?.scope).steps));
  const [error, setError] = useState('');
  const input = { scope_id: scopeId, parent_id: parentId, owner_id: ownerId, start, steps };
  const preview = useMemo(() => scopeId && parentId ? previewTaskChain(data, input) : null,
    [data, scopeId, parentId, ownerId, start, steps]);
  const setStep = (index, patch) => setSteps(rows => rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  const move = (index, offset) => setSteps(rows => {
    const next = [...rows], target = index + offset;
    if (target < 0 || target >= next.length) return rows;
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  });
  if (!groups.length) return <Modal title="按设备分组生成任务链" onClose={onClose}><div className="form-body">
    <Notice>请先在硬件台账导入设备并归入硬件分组（实施范围）。</Notice></div></Modal>;
  return <Modal wide title="按设备分组生成任务链" subtitle="一组设备 × 多个步骤，一次生成逐台登记的任务" onClose={onClose}>
    <form onSubmit={event => {
      event.preventDefault();
      try {
        let result;
        commit(d => { result = createTaskChain(d, input); }, `生成任务链：${group.scope.name}`);
        notify(`已生成 ${result.created.length} 个动作，每个 ${result.devices} 台设备${result.extended.length ? `；已顺延 ${result.extended.map(row => row.name).join('、')} 的计划日期` : ''}`);
        onClose();
        navigate(hardwareRoute);
      } catch (failure) { setError(failure.message); }
    }}>
      <div className="form-body">
        <div className="form-grid">
          <Field label="设备分组" required><select value={scopeId} onChange={e => {
            const next = groups.find(row => row.scope.scope_id === e.target.value);
            setScopeId(e.target.value);
            const guessed = guessParent(next?.scope);
            if (guessed) { setParentId(guessed); setStart(later(today, parents.find(t => t.task_id === guessed)?.planned_start)); }
          }}>
            {groups.map(row => <option key={row.scope.scope_id} value={row.scope.scope_id}>{row.scope.name}（{row.devices.length} 台）</option>)}
          </select></Field>
          <Field label="归属工作节点" required hint="生成的动作挂在此节点下"><select value={parentId} onChange={e => {
            setParentId(e.target.value); setStart(later(today, parents.find(t => t.task_id === e.target.value)?.planned_start));
          }}>
            <option value="">请选择</option>
            {parents.map(task => <option key={task.task_id} value={task.task_id}>{task.wbs} {task.name}</option>)}
          </select></Field>
          <Field label="负责人" required><select value={ownerId} onChange={e => setOwnerId(e.target.value)}>
            <option value="">请选择</option>
            {members.map(member => <option key={member.member_id} value={member.member_id}>{member.name}</option>)}
          </select></Field>
          <Field label="开始日期" required hint="按工作日顺排各步骤"><input type="date" value={start} onChange={e => setStart(e.target.value)} /></Field>
          <Field label="步骤模板"><select value={templateId} onChange={e => {
            const template = CHAIN_TEMPLATES.find(row => row.id === e.target.value);
            setTemplateId(template.id); setSteps(structuredClone(template.steps));
          }}>{CHAIN_TEMPLATES.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>
        </div>
        <div className="task-chain-steps">
          <table aria-label="任务链步骤">
            <thead><tr><th>顺序</th><th>步骤名称</th><th>工期（工作日）</th><th>工作记录</th><th>计划日期</th><th /></tr></thead>
            <tbody>{steps.map((step, index) => {
              const planned = preview?.ok ? preview.created[index] : null;
              return <tr key={index}>
                <td>{index + 1}</td>
                <td><input aria-label={`步骤 ${index + 1} 名称`} value={step.name} onChange={e => setStep(index, { name: e.target.value })} />
                  {group && step.name.trim() && <small className="muted">生成名称：{chainStepName(group.scope, step.name)}</small>}</td>
                <td><input aria-label={`步骤 ${index + 1} 工期`} type="number" min="1" max="60" value={step.days} onChange={e => setStep(index, { days: e.target.value })} /></td>
                <td><select aria-label={`步骤 ${index + 1} 工作记录`} value={step.work_content} onChange={e => setStep(index, { work_content: e.target.value })}>
                  {WORK_CONTENT_OPTIONS.map(value => <option key={value}>{value}</option>)}</select></td>
                <td className="muted">{planned ? `${planned.planned_start} ~ ${planned.planned_finish}` : '—'}</td>
                <td className="task-chain-row-actions">
                  <Btn type="button" small disabled={!index} aria-label="上移" onClick={() => move(index, -1)}>↑</Btn>
                  <Btn type="button" small disabled={index === steps.length - 1} aria-label="下移" onClick={() => move(index, 1)}>↓</Btn>
                  <Btn type="button" small disabled={steps.length === 1} onClick={() => setSteps(rows => rows.filter((_, i) => i !== index))}>删除</Btn>
                </td>
              </tr>;
            })}</tbody>
          </table>
          <Btn type="button" small onClick={() => setSteps(rows => [...rows, { name: '', days: 1, work_content: '检查与质量记录' }])}>添加步骤</Btn>
        </div>
        {preview?.ok && <Notice>将生成 {preview.created.length} 个动作，每个动作逐台登记 {preview.devices} 台，
          共 {preview.created.length * preview.devices} 条待登记项；步骤间记录先后顺序（仅提示，不阻止现场调整）。
          {preview.extended.length > 0 && ` 计划超出上级期限，将顺延：${preview.extended.map(row => `${row.name} 至 ${row.after.planned_finish}`).join('、')}。`}</Notice>}
        {preview && !preview.ok && <Notice tone="amber">{preview.error}</Notice>}
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer>
        <Btn type="button" onClick={onClose}>取消</Btn>
        <Btn primary type="submit" disabled={!preview?.ok}>生成 {steps.filter(step => step.name.trim()).length} 个动作</Btn>
      </footer>
    </form>
  </Modal>;
}
