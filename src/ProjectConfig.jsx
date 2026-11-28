import React,{useState} from 'react';
import {useApp} from './store.jsx';
import {MODULE_TEMPLATES,activeModules,saveModule,setModuleActive,reorderModule} from './project-config.mjs';
import {Btn,Field,Modal,Notice,Table,Tag,Empty} from './ui.jsx';
import {Choices} from './RelationFields.jsx';
import {TaskDetail} from './Plan.jsx';
import {CreateProjectModal} from './PlanInitialization.jsx';

export function ProjectConfiguration() {
  const {data,commit,role,workspaces,storageKey,switchWorkspace}=useApp();
  const [draft,setDraft]=useState(null),[error,setError]=useState(''),[name,setName]=useState(''),[confirm,setConfirm]=useState(null),[creating,setCreating]=useState(false);
  const perform=(fn,label)=>{try{if(role!=='项目经理')throw Error('项目配置由 PM 维护');commit(fn,label);setError('');}catch(e){setError(e.message);}};
  const moduleRows = activeModules(data);
  function moveModule(index, direction) {
    const module = moduleRows[index];
    if (!module || !moduleRows[index + direction]) return;
    perform(d => reorderModule(d, module.module_id, direction), '调整模块顺序');
  }
  return <section className="project-configuration">
    <div className="section-heading"><div><h2>本项目的模块与入口</h2><p className="muted">按项目选用或新建模块；模块不自动生成设备、计划或完成记录。</p></div><Btn primary onClick={()=>setDraft({name:'',capability:'custom',active:true})}>添加模块</Btn></div>
    <Table rows={moduleRows} columns={[
      { key: 'name', label: '模块名称' },
      { label: '能力', render: m => MODULE_TEMPLATES.find(t => t[0] === m.capability)?.[1] || '通用任务与对象' },
      { label: '操作', render: m => {
        const index = moduleRows.indexOf(m);
        return <div className="actions">
          <Btn small onClick={() => setDraft({ ...m })}>设置</Btn>
          <Btn small disabled={index === 0} onClick={() => moveModule(index, -1)}>上移</Btn>
          <Btn small disabled={index === moduleRows.length - 1} onClick={() => moveModule(index, 1)}>下移</Btn>
          <Btn small onClick={() => setConfirm(m)}>移除</Btn>
        </div>;
      } },
    ]}/>
    <div className="module-options">{MODULE_TEMPLATES.filter(([cap])=>!data.modules.some(m=>m.active&&m.capability===cap)).map(([capability,label])=><Btn small key={capability} onClick={()=>perform(d=>{const old=d.modules.find(m=>m.capability===capability&&!m.active);old?setModuleActive(d,old.module_id,true):saveModule(d,{name:label,capability});},'选用模块：'+label)}>＋ {label}</Btn>)}</div>
    {data.modules.filter(m=>!m.active).length>0&&<details><summary>已移除模块（可恢复，业务记录仍保留）</summary>{data.modules.filter(m=>!m.active).map(m=><div className="actions" key={m.module_id}><span>{m.name}</span><Btn small onClick={()=>perform(d=>setModuleActive(d,m.module_id,true),'恢复模块')}>恢复</Btn></div>)}</details>}
    <hr/><h3>本地项目空间</h3><div className="form-grid"><Field label="新项目名称"><input value={name} onChange={e=>setName(e.target.value)} placeholder="输入本项目名称"/></Field><Field label="切换已保存项目"><select value={workspaces.some(w=>w.key===storageKey)?storageKey:''} onChange={e=>{try{switchWorkspace(e.target.value);}catch(e){setError(e.message);}}}><option value="">当前：{data.project.name}</option>{workspaces.map(w=><option key={w.key} value={w.key}>{w.name}</option>)}</select></Field></div><Btn onClick={()=>setCreating(true)}>新建项目（可从云文档创建）</Btn>
    {creating&&<CreateProjectModal initialName={name} onClose={()=>setCreating(false)}/>}
    {error&&<Notice tone="red">{error}</Notice>}
    {draft&&<Modal title={draft.module_id?'设置模块':'添加模块'} onClose={()=>setDraft(null)}><form onSubmit={e=>{e.preventDefault();try{if(role!=='项目经理')throw Error('模块由 PM 配置');commit(d=>saveModule(d,draft),'保存模块配置');setDraft(null);setError('');}catch(e){setError(e.message);}}}><div className="form-body form-grid"><Field label="模块名称" required><input required value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></Field><Field label="复用能力"><select value={draft.capability} disabled={!!draft.module_id} onChange={e=>setDraft({...draft,capability:e.target.value})}><option value="custom">通用任务与对象（自定义模块）</option>{MODULE_TEMPLATES.map(([cap,n])=><option key={cap} value={cap}>{n}</option>)}</select></Field>{error&&<Notice tone="red">{error}</Notice>}</div><footer><Btn type="button" onClick={()=>setDraft(null)}>取消</Btn><Btn primary type="submit">保存模块</Btn></footer></form></Modal>}
    {confirm&&<Modal title={`移除“${confirm.name}”入口？`} onClose={()=>setConfirm(null)}><div className="form-body">业务数据、执行记录、问题和已归档日报保留，可在项目设置中恢复此模块。</div><footer><Btn onClick={()=>setConfirm(null)}>取消</Btn><Btn primary onClick={()=>{perform(d=>setModuleActive(d,confirm.module_id,false),'移除模块入口');setConfirm(null);}}>移除入口</Btn></footer></Modal>}
  </section>;
}
export function CustomModule({module}) {
  const {data,commit,navigate,role}=useApp();
  const [editing,setEditing]=useState(false),[tasks,setTasks]=useState(module.task_ids||[]),[scopes,setScopes]=useState(module.scope_ids||[]),[detail,setDetail]=useState(null),[error,setError]=useState('');
  return <><div className="page-heading"><div><h1>{module.name}</h1><p>按本项目组织任务和工作对象，使用共用业务记录。</p></div><Btn primary onClick={()=>setEditing(true)}>选择工作内容</Btn></div><Table rows={data.tasks.filter(t=>module.task_ids?.includes(t.task_id)&&t.applicability==='适用')} onRow={t=>setDetail(t.task_id)} columns={[{key:'wbs',label:'节点'},{key:'name',label:'任务'},{key:'owner_name',label:'负责人'},{key:'planned_finish',label:'计划完成'},{label:'状态',render:t=><Tag>{t.status}</Tag>}]}/><h2>关联范围</h2><Table rows={data.scopes.filter(s=>module.scope_ids?.includes(s.scope_id))} columns={[{key:'name',label:'设备分组 / 施工范围'},{key:'kind',label:'对象类型'},{key:'planned_quantity',label:'计划数量'}]}/><div className="actions"><Btn onClick={()=>navigate('plan')}>维护主计划</Btn><Btn onClick={()=>navigate('devices')}>硬件实施与设备清单</Btn><Btn onClick={()=>navigate('issues')}>问题清单</Btn></div>
    {editing&&<Modal title={`配置“${module.name}”的工作内容`} onClose={()=>setEditing(false)} wide><div className="form-body"><Choices label="引用已有项目节点或动作" items={data.tasks.filter(t=>t.applicability==='适用').map(t=>({id:t.task_id,label:t.wbs+' '+t.name}))} selected={tasks} onChange={setTasks} bulk/><Choices label="引用已有设备分组或施工范围" items={data.scopes.filter(s=>s.active!==false).map(s=>({id:s.scope_id,label:s.name}))} selected={scopes} onChange={setScopes} bulk/>{error&&<Notice tone="red">{error}</Notice>}</div><footer><Btn onClick={()=>setEditing(false)}>取消</Btn><Btn primary onClick={()=>{try{if(role!=='项目经理')throw Error('模块工作内容由 PM 配置');commit(d=>saveModule(d,{...module,task_ids:tasks,scope_ids:scopes}),'设置模块工作内容');setEditing(false);}catch(e){setError(e.message);}}}>保存关联</Btn></footer></Modal>}
    {detail&&<TaskDetail id={detail} onClose={()=>setDetail(null)} onEdit={()=>{setDetail(null);navigate('plan',{taskId:detail});}}/>}
  </>;
}
export {PlanStructure} from './PlanStructure.jsx';
