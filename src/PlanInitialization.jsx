import React, { useState } from 'react';
import { parseCloudLink } from './cloud-connection.mjs';
import { useApp } from './store.jsx';
import { PLAN_TEMPLATE_MODES, planTemplateContent, planTemplateSummary } from './plan-template.mjs';
import { Btn, Field, Modal, Notice } from './ui.jsx';

export function PlanTemplateOptions({ mode, onMode, start, onStart, finish, onFinish, allowBlank = true }) {
  const content = planTemplateContent(mode), summary = planTemplateSummary(mode);
  return <div className="plan-initialization">
    <div className="plan-start-options" role="group" aria-label="计划初始化方式">
      {PLAN_TEMPLATE_MODES.filter(m => allowBlank || m.key !== 'blank').map(m => <label key={m.key} className={mode === m.key ? 'selected' : ''}>
        <input type="radio" name="plan-start-mode" value={m.key} checked={mode === m.key} onChange={() => onMode(m.key)} />
        <span><strong>{m.name}{m.key === 'full' ? '（默认）' : ''}</strong><small>{m.description}</small></span>
      </label>)}
    </div>
    {mode !== 'blank' && <>
      <div className="plan-template-summary"><strong>{summary.roots} 个大节点</strong><span>{summary.minors} 个小节点{summary.proposed ? `（含 ${summary.proposed} 个新增建议）` : ''}</span><span>{summary.actions} 项参考动作</span><b>共 {summary.total} 项</b></div>
      <div className="form-grid">
        <Field label="项目计划开始" required><input type="date" required value={start} onInput={e => onStart(e.currentTarget.value)} onChange={e => onStart(e.target.value)} /></Field>
        <Field label="项目计划完成" required><input type="date" required value={finish} onInput={e => onFinish(e.currentTarget.value)} onChange={e => onFinish(e.target.value)} /></Field>
      </div>
      <Notice>初始化日期统一使用上述项目窗口，尚未逐项排期。PM 需裁剪不适用项、分配负责人，并调整动作日期和工作数量。</Notice>
      <details className="plan-template-preview"><summary>查看将带入的节点与动作</summary>
        {content.nodes.filter(n => !n.parent).map(root => <TemplateBranch key={root.key} node={root} content={content} />)}
      </details>
      <p className="muted">节点来自原主计划，动作来自已整理的脑图和已确认需求。所有层级均可增删调整；设备清单与测试用例按项目另行维护。</p>
    </>}
  </div>;
}

function TemplateBranch({ node, content }) {
  const children = content.nodes.filter(n => n.parent === node.key), actions = content.actions.filter(a => a.parent === node.key);
  return <details>
    <summary>{node.key} {node.name}{node.proposed ? ' · 细化建议' : ''}<small>{actions.length ? `${actions.length} 项直接动作` : ''}</small></summary>
    {children.map(child => <TemplateBranch key={child.key} node={child} content={content} />)}
    {actions.length ? <ul>{actions.map(a => <li key={a.key}>{a.name}</li>)}</ul> : !children.length && <p className="muted">现有资料未继续细化，PM 可在该节点下添加任务。</p>}
  </details>;
}

export function CreateProjectModal({ initialName = '', onClose }) {
  const { today, createWorkspace } = useApp();
  const [source, setSource] = useState('cloud'), [link, setLink] = useState('');
  const [name, setName] = useState(initialName), [mode, setMode] = useState('full'),
    [start, setStart] = useState(today), [finish, setFinish] = useState(''), [error, setError] = useState('');
  const fromCloud = source === 'cloud';
  return <Modal title="新建项目" subtitle={fromCloud ? '项目资料按模板放在云文档：粘贴链接后自动读取项目信息。' : '采用完整参考计划后，由 PM 按实际项目增删调整。'} onClose={onClose} wide>
    <form onSubmit={e => {
      e.preventDefault();
      try {
        if (fromCloud) { parseCloudLink(link); createWorkspace(name.trim() || '云文档项目（读取中）', { plan_mode: 'blank', cloudLink: link }); }
        else createWorkspace(name, { plan_mode: mode, start, finish });
        onClose();
      } catch (err) { setError(err.message); }
    }}>
      <div className="form-body">
        <div className="segmented" role="radiogroup" aria-label="项目来源">
          <label><input type="radio" name="project-source" checked={fromCloud} onChange={() => setSource('cloud')} /> 从云文档创建</label>
          <label><input type="radio" name="project-source" checked={!fromCloud} onChange={() => setSource('manual')} /> 手动新建</label>
        </div>
        {fromCloud ? <>
          <Field label="云文档文件链接" required><input id="new-project-cloud-link" required value={link} onChange={e => setLink(e.target.value)} placeholder="https://docs.hikvision.com/#/file/…" /></Field>
          <p className="muted">项目名称、计划、设备等以云文档为准。云文档还是空模板时，在 App 中填写后提交即可写入。需要已安装桥接脚本（桌面版已内置）。</p>
        </> : <>
          <Field label="项目名称" required><input required value={name} onChange={e => setName(e.target.value)} placeholder="输入本项目名称" /></Field>
          <PlanTemplateOptions mode={mode} onMode={setMode} start={start} onStart={setStart} finish={finish} onFinish={setFinish} />
        </>}
        {error && <Notice tone="red">{error}</Notice>}
      </div>
      <footer><Btn type="button" onClick={onClose}>取消</Btn><Btn primary type="submit">{fromCloud ? '创建并读取云文档' : mode === 'blank' ? '创建空白项目' : '创建项目并采用参考计划'}</Btn></footer>
    </form>
  </Modal>;
}
