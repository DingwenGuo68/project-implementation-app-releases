import React, { useState } from 'react';
import { useApp } from './store.jsx';
import { uid } from './data.mjs';
import { activeExecutionMembers } from './domain.mjs';
import { projectChoices } from './project-options.mjs';
import { selectDraftPlanParent } from './plan-ui-state.mjs';
import { StepEditor } from './UatSteps.jsx';
import { Btn, Field, Modal, Notice } from './ui.jsx';
import { caseDefinitionReady, createCaseTestTask, saveCaseDefinition, saveCaseTestPlan, testTaskParents } from './test-case-workflow.mjs';
import './test-case-workflow.css';

const newCase = () => ({ localId: uid('DRAFT'), content: '', category: '', owner_id: '', active: '是',
  uat_steps: [{ id: uid('STEP'), stepType: '接口调用', method: 'POST', activity: '', expected: '' }] });

export function TestTaskForm({ task, onClose, onSaved }) {
  const { data, commit, role } = useApp();
  const [draft, setDraft] = useState(task || { name: '', parent_id: '', owner_id: '', planned_start: '', planned_finish: '', detail: '' });
  const [cases, setCases] = useState([newCase()]);
  const [editedDates, setEditedDates] = useState({});
  const [error, setError] = useState('');
  const members = activeExecutionMembers(data), parents = testTaskParents(data);
  const update = (key, value) => setDraft(previous => ({ ...previous, [key]: value }));
  const updateCase = (id, patch) => setCases(previous => previous.map(row => row.localId === id ? { ...row, ...patch } : row));
  const save = event => {
    event.preventDefault();
    try {
      if (role !== '项目经理') throw Error('测试任务排期由项目经理维护');
      let result;
      commit(next => {
        if (task) result = { task: saveCaseTestPlan(next, task.task_id, draft) };
        else result = createCaseTestTask(next, { task: draft, cases: cases.map(({ localId, ...row }) => ({ ...row,
          owner_id: row.owner_id || draft.owner_id, owner_name: row.owner_id ? '' : draft.owner_name,
        })) });
      }, task ? '更新测试任务计划' : `已由 ${cases.length} 条用例生成测试任务`);
      onSaved?.(result.task); onClose();
    } catch (failure) { setError(failure.message); }
  };
  return <Modal wide title={task ? '维护测试任务计划' : '创建用例并生成测试任务'}
    subtitle={task ? '任务数量按有效用例自动汇总，完成状态由实际测试结果更新。' : '先定义具体用例，保存后生成任务；执行时逐项记录结果并完成。'} onClose={onClose}>
    <form onSubmit={save}>
      <div className="form-body">
        <div className="form-grid">
          <Field label="测试任务名称" required><input required value={draft.name} onChange={e => update('name', e.target.value)} /></Field>
          <Field label="主归属节点" required><select required value={draft.parent_id || ''} onChange={e => {
            const parent = parents.find(row => row.task_id === e.target.value);
            setDraft(previous => ({ ...selectDraftPlanParent(previous, parent, editedDates),
              ...(!task && !previous.owner_id && parent ? { owner_id: parent.owner_id || '', owner_name: parent.owner_name || '' } : {}),
            }));
          }}><option value="">请选择主归属节点</option>{parents.map(row => <option key={row.task_id} value={row.task_id}>{row.wbs} {row.name}</option>)}</select></Field>
          <Field label="任务负责人"><select value={draft.owner_id || ''} onChange={e => {
            const member = members.find(row => row.member_id === e.target.value);
            setDraft(previous => ({ ...previous, owner_id: member?.member_id || '', owner_name: member?.name || '' }));
          }}><option value="">{draft.owner_name && !draft.owner_id ? `${draft.owner_name}（原记录）` : '待分配'}</option>
            {draft.owner_id && !members.some(row => row.member_id === draft.owner_id) && <option value={draft.owner_id}>{draft.owner_name}（原记录）</option>}
            {members.map(row => <option key={row.member_id} value={row.member_id}>{row.name}</option>)}</select></Field>
          {['planned_start', 'planned_finish'].map(key => <Field key={key} label={key === 'planned_start' ? '计划开始' : '计划完成'} required={key === 'planned_finish'}>
            <input type="date" required={key === 'planned_finish'} value={draft[key] || ''} onChange={e => { update(key, e.target.value); setEditedDates(previous => ({ ...previous, [key]: true })); }} />
          </Field>)}
          <Field label="任务说明" wide><textarea rows={2} value={draft.detail || ''} onChange={e => update('detail', e.target.value)} /></Field>
        </div>
        {!task && <section className="test-task-case-drafts" aria-label="具体测试用例">
          <div className="section-heading"><h3>具体测试用例</h3><span>{cases.length} 条 · 数量自动汇总</span></div>
          {cases.map((row, index) => <fieldset key={row.localId}><legend>用例 {index + 1}</legend>
            <div className="form-grid">
              <Field label="用例名称" required><input required value={row.content} onChange={e => updateCase(row.localId, { content: e.target.value })} /></Field>
              <Field label="用例分类" required><input required list="case-task-categories" value={row.category} onChange={e => updateCase(row.localId, { category: e.target.value })} /></Field>
              <Field label="用例负责人"><select value={row.owner_id} onChange={e => updateCase(row.localId, { owner_id: e.target.value })}>
                <option value="">沿用任务负责人</option>{members.map(member => <option key={member.member_id} value={member.member_id}>{member.name}</option>)}
              </select></Field>
            </div>
            <StepEditor strict defaultStepType="接口调用" steps={row.uat_steps} onChange={uat_steps => updateCase(row.localId, { uat_steps })}/>
            <div className="actions"><Btn small type="button" disabled={cases.length === 1} onClick={() => setCases(previous => previous.filter(item => item.localId !== row.localId))}>移除此用例</Btn></div>
          </fieldset>)}
          <datalist id="case-task-categories">{projectChoices(data, 'testKinds').map(value => <option key={value} value={value} />)}</datalist>
          <Btn type="button" onClick={() => setCases(previous => [...previous, newCase()])}>添加另一条用例</Btn>
          <p className="muted">接口步骤在此填写 URL、请求报文和预期结果；执行时逐步记录实际返回结果。</p>
        </section>}
        {task && <Notice>当前共 {data.tests.filter(row => row.task_id === task.task_id && row.active === '是').length} 条有效用例。请在用例列表增补或维护具体测试内容。</Notice>}
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer><Btn type="button" onClick={onClose}>取消</Btn><Btn primary type="submit" disabled={role !== '项目经理'}>{task ? '保存计划' : `生成测试任务（${cases.length} 条用例）`}</Btn></footer>
    </form>
  </Modal>;
}

export function TestCaseDefinitionForm({ task, row, onClose }) {
  const { data, commit, role } = useApp();
  const [draft, setDraft] = useState(row || { ...newCase(), planned_date: '', owner_id: task.owner_id || '', owner_name: task.owner_name || '' });
  const [error, setError] = useState('');
  const members = activeExecutionMembers(data), readOnly = role === '项目总监';
  const update = (key, value) => setDraft(previous => ({ ...previous, [key]: value }));
  return <Modal wide title={row ? '测试用例详情' : '添加具体测试用例'} subtitle={`${task.wbs} ${task.name}`} onClose={onClose}>
    <form onSubmit={event => { event.preventDefault(); try { commit(next => saveCaseDefinition(next, task.task_id, draft), row ? '更新测试用例' : '添加测试用例'); onClose(); } catch (failure) { setError(failure.message); } }}>
      <div className="form-body">
        {row?.source_sheet && <p className="section-footnote">来源：{row.source_sheet} · 原编号 {row.source_issue_no || '未填写'} · Excel 第 {row.source_row} 行</p>}
        {row && !caseDefinitionReady(draft) && <Notice>此用例的步骤、预期结果或接口信息尚未完整。可先保存待完善，补齐后再执行测试。</Notice>}
        <fieldset className="test-case-edit-fields" disabled={readOnly}>
          <div className="form-grid">
            <Field label="用例名称" wide required><textarea required rows={2} value={draft.content} onChange={e => update('content', e.target.value)} /></Field>
            <Field label="用例分类" required><input required list="case-definition-categories" value={draft.category} onChange={e => update('category', e.target.value)} />
              <datalist id="case-definition-categories">{projectChoices(data, 'testKinds').map(value => <option key={value} value={value} />)}</datalist></Field>
            <Field label="用例负责人"><select value={draft.owner_id || ''} onChange={e => { const member = members.find(item => item.member_id === e.target.value); setDraft(previous => ({ ...previous, owner_id: member?.member_id || '', owner_name: member?.name || '' })); }}>
              <option value="">{draft.owner_name && !draft.owner_id ? `${draft.owner_name}（原记录）` : '待分配'}</option>
              {draft.owner_id && !members.some(item => item.member_id === draft.owner_id) && <option value={draft.owner_id}>{draft.owner_name}（原记录）</option>}
              {members.map(member => <option key={member.member_id} value={member.member_id}>{member.name}</option>)}
            </select></Field>
            <Field label="计划测试日期"><input type="date" value={draft.planned_date || ''} max={task.planned_finish} onChange={e => update('planned_date', e.target.value)} /></Field>
            <Field label="是否有效"><select value={draft.active} onChange={e => update('active', e.target.value)}><option>是</option><option>否</option></select></Field>
            <Field label="补充说明" wide><textarea rows={3} value={draft.notes || ''} onChange={e => update('notes', e.target.value)} /></Field>
          </div>
          <StepEditor strict={!row} defaultStepType="接口调用" steps={draft.uat_steps || []} onChange={value => update('uat_steps', value)} />
        </fieldset>
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer><Btn type="button" onClick={onClose}>{readOnly ? '关闭' : '取消'}</Btn>{!readOnly && <Btn primary type="submit">保存用例</Btn>}</footer>
    </form>
  </Modal>;
}
