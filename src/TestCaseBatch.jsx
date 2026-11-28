import React, { useState } from 'react';
import { useApp } from './store.jsx';
import { projectChoices } from './project-options.mjs';
import { Btn, Field, Modal, Notice, Table, Tag } from './ui.jsx';
import { applyTestCaseBatch, previewTestCaseBatch } from './test-case-batch.mjs';

export function TestCaseBatch({ task, onClose }) {
  const { data, commit, role } = useApp();
  const [input, setInput] = useState({ text: '', category: '', plannedDate: '' });
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  function update(field, value) {
    setInput(previous => ({ ...previous, [field]: value }));
    setReport(null);
    setError('');
  }
  function preview() {
    try {
      setReport(previewTestCaseBatch(data, task.task_id, input));
      setError('');
    } catch (failure) { setError(failure.message); }
  }
  function save() {
    try {
      commit(draft => {
        const result = applyTestCaseBatch(draft, task.task_id, input);
        if (!result.ready) throw Error('本批用例已存在，请重新预览');
      }, `已批量添加用例 · ${task.name}`);
      onClose();
    } catch (failure) { setError(failure.message); setReport(null); }
  }
  return <Modal wide title="批量添加测试用例" subtitle={`${task.wbs} ${task.name}`} onClose={onClose}>
    <div className="form-body">
      <div className="form-grid">
        <Field label="用例清单" wide required hint="可粘贴 Excel 中的一列测试内容，每行生成一项；步骤与预期可在用例详情中补充。">
          <textarea rows={6} value={input.text} onChange={e => update('text', e.target.value)} />
        </Field>
        <Field label="本批用例分类" required>
          <input list="batch-test-categories" value={input.category} onChange={e => update('category', e.target.value)} placeholder="例如入库接口" />
          <datalist id="batch-test-categories">{projectChoices(data,"testKinds").map(value=><option key={value} value={value}/>)}</datalist>
        </Field>
        <Field label="计划日期（选填）">
          <input type="date" value={input.plannedDate} max={task.planned_finish} onChange={e => update('plannedDate', e.target.value)} />
        </Field>
      </div>
      {error && <Notice tone="red">{error}</Notice>}
      {report && <section aria-label="用例预览">
        <p role="status">将新增 {report.ready} 项，跳过 {report.skipped} 项。保存后本任务共 {report.target} 项有效用例。新增条目尚未执行，需完善步骤和预期。</p>
        <Table rows={report.rows} columns={[
          { label: '测试内容', render: item => item.row.content },
          { label: '处理', render: item => item.reason || <Tag tone="teal">新增</Tag> },
        ]} />
      </section>}
    </div>
    <footer>
      <Btn onClick={onClose}>取消</Btn>
      <Btn onClick={preview} disabled={!input.text.trim() || !input.category.trim()}>检查并预览</Btn>
      <Btn primary onClick={save} disabled={!report?.ready || role === '项目总监'}>确认添加 {report?.ready || 0} 项用例</Btn>
    </footer>
  </Modal>;
}
