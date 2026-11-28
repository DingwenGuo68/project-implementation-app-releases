import { schema, uid } from './data.mjs';
import { repairDocumentLink } from './document-link.mjs';
import { normalizeNodeType } from './node-type.mjs';
import { projectBusinessDay } from './project-time.mjs';
import { validatePlan, validateTree, validateExecutions, activeTask, isDirectRoot, isExecutablePlanTask, validDate } from '../data-model/engineering/rules.mjs';
import { assertCompletionReady, progressHolds } from './progress-impact.mjs';
import { buildReferencePlan } from './plan-template.mjs';
import { applyPlanSchedule, acceptPlanTasks, planCalendar, planDateChanges, preparePlanSchedule } from './plan-schedule.mjs';
import { assertOverallDeploymentResult } from './work-content.mjs';

// These are selectable capabilities and template names, never project instances.
export const MODULE_TEMPLATES = [
  ['overview','项目总览'],['project','项目资料与团队'],['plan','计划与甘特'],
  ['devices','硬件实施'],['materials','物料与到货'],['tests','部署与联调测试'],
  ['issues','问题与风险'],['documents','资料与交接'],['daily','项目日报'],
];
export const activeModules = d => (d.modules || []).filter(m => m.active).sort((a,b)=>a.order-b.order);
export const comparePlanWbs = (a, b) =>
  String(a.wbs ?? '').localeCompare(String(b.wbs ?? ''), 'en', { numeric: true });
export const planRoots = d => d.tasks.filter(t=>!t.parent_id && activeTask(t)).sort(comparePlanWbs);
export function rootOf(d,t) {
  const seen = new Set();
  while(t?.parent_id && !seen.has(t.task_id)) { seen.add(t.task_id); t = d.tasks.find(p=>p.task_id===t.parent_id); }
  return t;
}
export const rootName = (d,t) => rootOf(d,t)?.name || '未归属';
export function migrateProject(d) {
  if (!Array.isArray(d.modules)) d.modules = MODULE_TEMPLATES.map(([capability,name],i)=>({module_id:uid('MODULE'),capability,name,active:true,order:i,task_ids:[],scope_ids:[]}));
  d.issue_updates ??= [];
  d.releases ??= [];
  for (const row of d.documents || []) repairDocumentLink(row);
  // Summary nodes follow their children's dates; only applied when the fitted plan passes every check.
  if (Array.isArray(d.tasks)) try { acceptPlanTasks(d, preparePlanSchedule(d).tasks); } catch { /* left for the operator */ }
  d.config_version = 1;
  return d;
}
export function blankProject(name='新项目') {
  const d = { version:1, config_version:1, workspace_kind:'project', modules:[],
    project:{project_id:uid('PROJECT'),name,timezone:'Europe/Amsterdam',p1_days:5,p2_days:5,p3_days:5,current_plan_version:1,calendar_version:1},
    baseline:[],journal:[],issue_updates:[],releases:[] };
  for(const table of schema.tables) if(table.key!=='project') d[table.key]=[];
  return d;
}
export function saveModule(d,input) {
  if(!input.name?.trim()) throw Error('请填写模块名称');
  if(![...MODULE_TEMPLATES.map(m=>m[0]),'custom'].includes(input.capability)) throw Error('请选择模块能力');
  if(input.capability!=='custom' && d.modules.some(m=>m.module_id!==input.module_id && m.active && m.capability===input.capability)) throw Error('此能力已有启用模块，请修改现有模块或恢复它');
  if(d.modules.some(m=>m.module_id!==input.module_id && m.active && m.name===input.name.trim())) throw Error('已有同名模块');
  const old=d.modules.find(m=>m.module_id===input.module_id);
  if(old && old.capability!==input.capability) throw Error('已有模块请保留能力类型；其他能力可新建模块');
  const row={...old,...input,module_id:old?.module_id || uid('MODULE'),name:input.name.trim(),active:input.active!==false,order:old?.order??d.modules.length,task_ids:input.task_ids||old?.task_ids||[],scope_ids:input.scope_ids||old?.scope_ids||[]};
  if(old) Object.assign(old,row); else d.modules.push(row);
  return row;
}
export function setModuleActive(d,id,active) {
  const m=d.modules.find(m=>m.module_id===id); if(!m) throw Error('模块不存在');
  if(active && m.capability!=='custom' && activeModules(d).some(x=>x.module_id!==id && x.capability===m.capability)) throw Error('此能力已有启用模块');
  m.active=active; // Preserve every business row and history.
}
export function reorderModule(d,id,direction) {
  const rows=activeModules(d),index=rows.findIndex(m=>m.module_id===id),other=index+direction;
  if(index<0||other<0||other>=rows.length)return;
  [rows[index],rows[other]]=[rows[other],rows[index]]; rows.forEach((m,i)=>m.order=i);
}
export function descendants(d,id) {
  const ids=new Set([id]); let size;
  do { size=ids.size; for(const t of d.tasks) if(ids.has(t.parent_id)) ids.add(t.task_id); } while(size!==ids.size);
  return ids;
}
export function reindexPlan(d) {
  validateTree(d.tasks);
  const walk=(parent,prefix,major)=>{
    const children=d.tasks.filter(t=>(t.parent_id||null)===(parent||null)).sort((a,b)=>(a.sort_order??Infinity)-(b.sort_order??Infinity)||String(a.wbs||'').localeCompare(String(b.wbs||''),'en',{numeric:true}));
    children.forEach((t,i)=>{ t.sort_order=i; t.display_order=i+1; t.parent_name=d.tasks.find(p=>p.task_id===parent)?.name||''; t.wbs=prefix?`${prefix}.${i+1}`:String(i+1); t.major_no=major??t.major_no; walk(t.task_id,t.wbs,t.major_no); });
  }; walk(null,'',null);
}
function executionHistory(d, task) {
  const id = task.task_id;
  const records = ['quantities', 'tests', 'daily_records', 'systems'].reduce(
    (count, key) => count + (d[key] || []).filter(row => row.task_id === id).length, 0);
  const fields = (d.custom_fields || []).filter(row => row.entity_type === 'tasks' && row.entity_id === id).length;
  const links = d.links.filter(link =>
    (link.source_type === 'tasks' && link.source_id === id) ||
    (link.target_type === 'tasks' && link.target_id === id)).length;
  return { records: records + fields, links, hasFacts: !!(task.actual_start || task.actual_finish ||
    (task.status && task.status !== '未开始') || task.category === '硬件实施' ||
    task.category === '设备部署' || task.measure === '数量') };
}

export function recordDirectRootProgress(d, id, start, today = projectBusinessDay(d)) {
  const task = d.tasks.find(row => row.task_id === id);
  if (!isDirectRoot(task) || !isExecutablePlanTask(task, d.tasks)) throw Error('请选择有效的直接执行节点');
  if (task.status === '已完成' || progressHolds(d, id).length) throw Error('已完成或待复核的任务请处理原进度记录');
  if (!validDate(start) || start > today) throw Error('实际开始日期须有效且不能晚于项目业务日');
  task.actual_start = start;
  task.status = '进行中';
}

export function previewDirectRootSplit(d, id, name, stageId = uid('TASK')) {
  const task = d.tasks.find(row => row.task_id === id);
  if (!isDirectRoot(task) || !isExecutablePlanTask(task, d.tasks)) throw Error('请选择有效的直接执行大节点');
  if (!name?.trim() || name.trim() === task.name.trim()) throw Error('请为汇总阶段填写与原动作不同的名称');
  const stage = {
    task_id: stageId, name: name.trim(), parent_id: null,
    node_type: '大节点', execution_role: '汇总阶段',
    major_no: task.major_no, sort_order: task.sort_order, wbs: task.wbs,
    planned_start: task.planned_start, planned_finish: task.planned_finish,
    applicability: '适用', status: '未开始', measure: '完成确认',
  };
  const draft = { ...d, tasks: structuredClone(d.tasks) };
  Object.assign(draft.tasks.find(row => row.task_id === id), {
    parent_id: stageId, node_type: '实施动作', execution_role: undefined,
  });
  draft.tasks.push(stage);
  reindexPlan(draft);
  const { tasks } = preparePlanSchedule(d, draft.tasks);
  return {
    previous: task, history: executionHistory(d, task), tasks,
    stage: tasks.find(row => row.task_id === stageId),
    action: tasks.find(row => row.task_id === id),
  };
}

export function splitDirectRoot(d, id, name) {
  const preview = previewDirectRootSplit(d, id, name);
  acceptPlanTasks(d, preview.tasks);
  d.project.current_plan_version++;
  return { stage: preview.stage, action: preview.action };
}

export function savePlanNode(d,input) {
  const draft={...d,tasks:structuredClone(d.tasks),project:{...d.project}};
  const saved=savePlanNodeDraft(draft,input);
  const checked=preparePlanSchedule(d,draft.tasks);
  acceptPlanTasks(d,checked.tasks);
  d.project.current_plan_version=draft.project.current_plan_version;
  return d.tasks.find(t=>t.task_id===saved.task_id);
}
function savePlanNodeDraft(d,input) {
  const prior=d.tasks.find(t=>t.task_id===input.task_id);
  if(input.status==='已完成'&&(prior?.status!=='已完成'||prior?.actual_finish!==input.actual_finish)){
    if(input.applicability==='不适用')throw Error('任务已移除或取消，仅可查看历史');
    assertCompletionReady(d,input.task_id);
    assertOverallDeploymentResult(d,input.task_id);
  }
  if(prior&&progressHolds(d,input.task_id).length&&(['status','actual_finish'].some(k=>input[k]!==undefined&&input[k]!==prior[k])))throw Error('进度待复核期间保留原完成记录，请先复核恢复');
  const old=d.tasks.find(t=>t.task_id===input.task_id), parent=d.tasks.find(t=>t.task_id===input.parent_id);
  if(old?.parent_id && input.parent_id===undefined)return savePlanNodeDraft(d,{...old,...input,parent_id:old.parent_id});
  if(!input.name?.trim()) throw Error('请填写节点名称');
  if(old && input.node_type==='实施动作' && d.tasks.some(t=>t.parent_id===old.task_id)) throw Error('此节点已有下级，请保留为工作节点；任务不能包含下级');
  if(input.parent_id && (!parent||!activeTask(parent))) throw Error('请选择有效父节点');
  if(old && input.parent_id && descendants(d,old.task_id).has(input.parent_id)) throw Error('不能移到自身或下级节点，避免循环');
  const executionRole = !input.parent_id ? input.execution_role || old?.execution_role || '汇总阶段' : undefined;
  if (executionRole && !['汇总阶段', '直接执行'].includes(executionRole)) throw Error('请选择大节点用途');
  if (isDirectRoot(old) && executionRole === '汇总阶段') {
    const history = executionHistory(d, old);
    if (history.hasFacts || history.records || history.links) throw Error('此节点已有执行记录或关联，请使用「拆分为汇总阶段」保留原动作');
  }
  if(old?.parent_id && !input.parent_id && executionRole!=='直接执行' && !d.tasks.some(t=>t.parent_id===old.task_id) && (old.actual_start||old.actual_finish||old.measure==='数量'||d.quantities.some(e=>e.task_id===old.task_id)))throw Error('已执行动作不能直接改为汇总大节点；请保留原动作，另建大节点后调整归属');
  if(isDirectRoot(parent)) throw Error('直接执行的大节点请先拆分为汇总阶段，再添加下级');
  if(parent?.node_type==='实施动作'||parent?.measure==='数量') throw Error('任务不能作为父节点，请选择工作节点');
  if(parent && !d.tasks.some(t=>t.parent_id===parent.task_id) && (parent.actual_start||parent.actual_finish||d.quantities.some(e=>e.task_id===parent.task_id))) throw Error('父节点已有执行事实，请保留原动作并另建工作节点');
  const row={...old,...input,task_id:old?.task_id||uid('TASK'),name:input.name.trim(),parent_id:input.parent_id||null,
    execution_role:executionRole,
    node_type:input.parent_id?(input.node_type==='实施动作'?'实施动作':'小节点'):'大节点',
    major_no:parent?.major_no??(!old?.parent_id?old?.major_no:null)??Math.max(0,...d.tasks.map(t=>t.major_no||0))+1,
    applicability:input.applicability||old?.applicability||'适用',status:input.status||old?.status||'未开始',measure:input.measure||old?.measure||'完成确认',
    sort_order:old?.parent_id===input.parent_id?old?.sort_order:d.tasks.filter(t=>(t.parent_id||null)===(input.parent_id||null)).length};
  if (old?.test_completion_policy === '通过后完成') {
    if (['measure', 'quantity_source', 'unit', 'test_completion_policy'].some(key => row[key] !== old[key]))
      throw Error('本任务由具体用例推进，不能改成手工数量或其他完成口径');
    const count = d.tests.filter(test => test.task_id === row.task_id && test.active === '是').length;
    if (row.planned_quantity !== count) throw Error('测试目标数量由有效用例自动汇总，请在测试用例中调整');
    if (row.status === '已完成') {
      validateExecutions(d.tasks.map(task => task.task_id === row.task_id ? row : task), d.quantities, d.tests);
      if (row.actual_finish !== old.actual_finish) throw Error('测试完成日期由用例结果自动汇总，请在用例执行记录中核对');
    }
  }
  if(old) Object.assign(old,row); else d.tasks.push(row);
  // Reparenting changes all descendants' root classification without changing identities.
  const branch=descendants(d,row.task_id);
  for(const t of d.tasks) if(branch.has(t.task_id)) t.major_no=row.major_no;
  reindexPlan(d); applyPlanSchedule(d);
  d.project.current_plan_version++; return d.tasks.find(t=>t.task_id===row.task_id);
}
export function reorderPlanNode(d,id,direction) {
  const node=d.tasks.find(t=>t.task_id===id);
  if(!node)throw Error('节点不存在');
  if(!activeTask(node))throw Error('已移除或取消的节点请先恢复后调整顺序');
  const rows=d.tasks.filter(t=>(t.parent_id||null)===(node.parent_id||null)&&activeTask(t)).sort((a,b)=>(a.sort_order??Infinity)-(b.sort_order??Infinity)||String(a.wbs).localeCompare(String(b.wbs),'en',{numeric:true}));
  const index=rows.indexOf(node),other=index+direction;
  if(other<0||other>=rows.length)return;
  // Swap display order only; stable task identities and execution links stay intact.
  const a=rows[index].sort_order??index,b=rows[other].sort_order??other;
  rows[index].sort_order=b;rows[other].sort_order=a;
  reindexPlan(d);validatePlan(d.tasks,d.links,d.milestones,planCalendar(d));d.project.current_plan_version++;
}
export function previewPlanImport(d,rows) {
  const header=rows[0]||[],required=['任务名称','父节点WBS','计划开始','计划完成','负责人'];
  if(required.some(h=>!header.includes(h)))throw Error('请保留任务名称、父节点WBS、计划开始、计划完成、负责人列');
  const draft=structuredClone(d),proposals=[];
  const value=(r,key)=>String(r[header.indexOf(key)]??'').trim();
  for(const r of rows.slice(1).filter(r=>r.some(Boolean))) {
    const parentWbs=value(r,'父节点WBS'),parent=draft.tasks.find(t=>t.wbs===parentWbs);
    if(parentWbs&&!parent)throw Error('父节点不存在：'+parentWbs+'；请先导入上级节点');
    const type=parentWbs?(normalizeNodeType(value(r,'节点类型'))||'实施动作'):'大节点';
    if(parentWbs&&!['小节点','实施动作'].includes(type))throw Error('子项节点类型请选择小节点或任务');
    const task=savePlanNode(draft,{name:value(r,'任务名称'),parent_id:parent?.task_id||null,node_type:type,planned_start:value(r,'计划开始'),planned_finish:value(r,'计划完成'),owner_name:value(r,'负责人')});
    proposals.push(structuredClone(task));
  }
  if(!proposals.length)throw Error('没有可导入的节点');
  // One reviewed import is one plan revision; later rows may extend earlier parents.
  draft.project.current_plan_version=d.project.current_plan_version+1;
  return {draft,proposals:proposals.map(t=>structuredClone(draft.tasks.find(x=>x.task_id===t.task_id))),dateChanges:planDateChanges(d.tasks,draft.tasks)};
}
export function setPlanBranchActive(d,id,active) {
  const draft={...d,tasks:structuredClone(d.tasks),project:{...d.project}};
  const ids=descendants(draft,id), node=draft.tasks.find(t=>t.task_id===id);
  if(!node)throw Error('节点不存在');
  if(active && node.parent_id && !activeTask(draft.tasks.find(t=>t.task_id===node.parent_id))) throw Error('请先恢复父节点');
  for(const t of draft.tasks) if(ids.has(t.task_id)) t.applicability=active?'适用':'不适用';
  applyPlanSchedule(draft);
  const checked=preparePlanSchedule(d,draft.tasks);
  acceptPlanTasks(d,checked.tasks); d.project.current_plan_version++;
}
export function applyPlanTemplate(d,start,finish,mode='full') {
  if(d.tasks.length)throw Error('本项目已有计划，请保留现有记录，通过添加或导入维护');
  const rows=buildReferencePlan(start,finish,mode);
  if(!rows.length)return;
  d.tasks=rows; d.project.planned_start=start; d.project.planned_finish=finish;
  d.project.current_plan_version++;
  const planModule=d.modules.find(m=>m.capability==='plan');
  if(planModule)planModule.active=true;else saveModule(d,{name:'计划与甘特',capability:'plan'});
}
export function createProject(name,{plan_mode='blank',start,finish}={}) {
  if(!name?.trim())throw Error('请填写项目名称');
  const next=blankProject(name.trim());
  applyPlanTemplate(next,start,finish,plan_mode);
  return next;
}
export const DEVICE_IMPORT_FIELDS = [
  ['vehicle_no','车号'],['equipment_no','设备编号'],['kind','设备类型'],['nameplate','型号（机器人铭牌型号）'],
  ['sn','SN序列号'],['mac','MAC地址'],['material_code','物料代码'],['software_identifier','软件标识符'],
  ['firmware_version','当前嵌入式版本'],['current_version','当前运行版本'],['mobility','移动或固定'],['implementation_batch','实施批次'],['notes','备注'],
  ['factory_version','出厂嵌入式版本'],
];
const DEVICE_IDENTITIES = ['vehicle_no','equipment_no','sn'];
const UPGRADE_VERSION_FIELDS = ['current_version','firmware_version'];
const deviceImportIdentity = row => DEVICE_IDENTITIES.map(key=>row?.[key]).find(Boolean) || '';
export function previewDeviceImport(d,rows,mapping) {
  if(rows.length<2)throw Error('清单没有数据行');
  if(!DEVICE_IDENTITIES.some(k=>mapping[k]!==''&&mapping[k]!=null))throw Error('至少映射车号、设备编号或SN之一');
  const proposed=[], seen=new Map(), matchedIds=new Set();
  const upgradedIds=new Set(d.upgrades.filter(u=>u.result&&u.result!=='待执行').map(u=>u.device_id));
  for(let i=1;i<rows.length;i++) {
    if(!rows[i].some(v=>v!=null&&v!==''))continue;
    const record={};
    for(const [key] of DEVICE_IMPORT_FIELDS) {
      const col=mapping[key]; if(col==null||col==='')continue;
      const value=rows[i][Number(col)]; if(value!=null&&String(value).trim()) record[key]=String(value).trim();
    }
    if(!record.vehicle_no&&!record.equipment_no&&!record.sn)throw Error(`第${i+1}行缺少设备身份`);
    if(record.mobility && !['移动设备','固定设备'].includes(record.mobility))throw Error(`第${i+1}行移动或固定需为“移动设备”或“固定设备”`);
    const matches=d.devices.filter(v=>DEVICE_IDENTITIES.some(k=>record[k]&&record[k]===v[k]));
    if(matches.length>1)throw Error(`第${i+1}行身份指向多个现有设备，请核对车号、编号与SN`);
    for(const k of DEVICE_IDENTITIES) if(record[k]) {
      const signature=`${k}:${record[k]}`;
      if(seen.has(signature))throw Error(`第${i+1}行与第${seen.get(signature)}行设备身份重复`);
      seen.set(signature,i+1);
    }
    const old=matches[0];
    if(record.kind && record.kind!==old?.kind && d.projectOptions?.inactive?.deviceKinds?.includes(record.kind)) throw Error(`第${i+1}行的设备类型已停用，请先核对清单或重新启用`);
    if(old && matchedIds.has(old.device_id))throw Error('多行映射到同一现有设备，请合并清单');
    if(old)matchedIds.add(old.device_id);
    // Omitted values never clear existing version, identity, scope, or user notes.
    const changes=DEVICE_IMPORT_FIELDS.flatMap(([key,label])=>{
      const before=String(old?.[key]??''),after=record[key];
      if(after==null||after===before)return [];
      const policy=old&&upgradedIds.has(old.device_id)&&UPGRADE_VERSION_FIELDS.includes(key)
        ? 'upgrade-protected'
        : key==='factory_version'&&before.trim() ? 'factory-correction' : null;
      return [{key,label,before,after,policy}];
    });
    proposed.push({
      source_row:i+1,record,old_id:old?.device_id,operation:old?(changes.length?'更新':'无变化'):'新增',changes,
      identity:deviceImportIdentity({...old,...record}),existing_identity:deviceImportIdentity(old),
      kind:record.kind??old?.kind,model:record.nameplate??old?.nameplate,
    });
  }
  if(!proposed.length)throw Error('没有可导入的设备');
  return proposed;
}
export function importDevices(d,rows,mapping,authorization=false) {
  const {allowUpdates=false,allowFactoryCorrection=false,expectedPreview}=typeof authorization==='boolean'
    ? {allowUpdates:authorization} : authorization;
  const proposals=previewDeviceImport(d,rows,mapping);
  if(expectedPreview&&JSON.stringify(expectedPreview)!==JSON.stringify(proposals)) {
    const error=Error('设备台账或升级记录已变化，请重新检查并预览后确认');
    error.code='DEVICE_IMPORT_PREVIEW_CHANGED';
    throw error;
  }
  const protectedChange=proposals.flatMap(p=>p.changes).find(c=>c.policy==='upgrade-protected');
  if(protectedChange)throw Error('已有升级记录的'+protectedChange.label+'请通过升级流程维护；本批次未导入');
  if(proposals.some(p=>p.operation==='更新')&&!allowUpdates)throw Error('含已有设备更新，请明确勾选允许更新');
  if(proposals.some(p=>p.changes.some(c=>c.policy==='factory-correction'))&&!allowFactoryCorrection)
    throw Error('含已有出厂嵌入式版本覆盖，请单独确认更正；本批次未导入');
  // Validate the entire batch and prepare every new identity before changing the project.
  const existingById=new Map(d.devices.map(v=>[v.device_id,v]));
  const writes=proposals.filter(p=>p.operation!=='无变化').map(p=>p.old_id
    ? {old:existingById.get(p.old_id),patch:Object.fromEntries(p.changes.map(c=>[c.key,c.after]))}
    : {newDevice:{...p.record,device_id:uid('DEVICE')}});
  for(const write of writes) {
    if(write.old)Object.assign(write.old,write.patch);
    else d.devices.push(write.newDevice);
  }
  return proposals;
}
export const toggleSelection = (selected,ids,mode,locked=[]) => {
  const set=new Set(selected);
  if(mode==='add')ids.forEach(id=>set.add(id)); else ids.forEach(id=>{if(!locked.includes(id))set.delete(id);});
  locked.forEach(id=>set.add(id)); return [...set];
};
