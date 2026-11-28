// Reusable local domain rules. This module has no WebOffice adapter or authority to write a cloud file.
export const PRESENT=v=>v!==undefined&&v!==null&&v!=='';
const fail=m=>{throw new Error(m);};
const assert=(v,m)=>{if(!v)fail(m);};
const num=(v,name)=>{assert(typeof v==='number'&&Number.isFinite(v),`${name}:须为数值`);return v;};
export function predicate(p,r){if(typeof p==='boolean')return p;if(!p)return false;if(p.eq)return r[p.eq[0]]===p.eq[1];if(p.in)return p.in[1].includes(r[p.in[0]]);if(p.not_in)return !p.not_in[1].includes(r[p.not_in[0]]);if(p.all)return p.all.every(x=>predicate(x,r));if(p.any)return p.any.some(x=>predicate(x,r));fail('未知条件');}
export function validateFields(schema,key,r,{previous=null,options={}}={}){
 const t=schema.tables.find(t=>t.key===key);assert(t,'未知表');
 for(const f of t.fields){const v=r[f.key];if(f.required||predicate(f.required_when,r))assert(PRESENT(v),`${key}.${f.key}:必填`);
   if(!PRESENT(v))continue;
   if(['integer','number'].includes(f.type)){num(v,f.key);if(f.type==='integer')assert(Number.isInteger(v),f.key+':须为整数');}
   if(f.type==='date')assert(validDate(v),f.key+':无效日期');
   const defaults=f.options?.map(value=>({value,active:true}));
   const set=schema.option_extensible.includes(key+'.'+f.key)?options[key+'.'+f.key]??defaults:defaults??options[key+'.'+f.key];
   if(set){const item=set.find(x=>x.value===v);assert(item&&(item.active||previous?.[f.key]===v),f.key+':不是有效项目选项');}
 }
 return true;
}
export function validDate(s){return typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&!Number.isNaN(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;}
const addDays=(s,n)=>{const d=new Date(s+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
export function workdays(start,end,exceptions={},week=[1,2,3,4,5]){
 assert(validDate(start)&&validDate(end),'工作日日期无效');if(end<start)return 0;let count=0;
 for(let d=start;d<=end;d=addDays(d,1)){const dow=new Date(d+'T00:00:00Z').getUTCDay();if(exceptions[d]??week.includes(dow))count++;}return count;
}
export function localBusinessDate(value,timezone){if(validDate(value))return value;assert(typeof value==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(value)&&Number.isFinite(Date.parse(value)),'时间戳须带时区');const p=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value));const get=t=>p.find(x=>x.type===t).value;return `${get('year')}-${get('month')}-${get('day')}`;}
export function isOverdue(issue,cutoff,threshold=5,exceptions={},week=[1,2,3,4,5],timezone='UTC'){
 assert(Number.isInteger(threshold)&&threshold>0,'阈值须为正工作日');if(['已解决','已关闭','已作废'].includes(issue.status))return false;
 return workdays(localBusinessDate(issue.occurred_at,timezone),cutoff,exceptions,week)>threshold;
}
export const activeTask=t=>t.applicability==='适用'&&t.status!=='已取消';
export const isDirectRoot = task => task?.node_type === '大节点' && task.execution_role === '直接执行';
export const isPlanSummary = (task, tasks) =>
  (task.node_type === '大节点' && !isDirectRoot(task)) || tasks.some(child => child.parent_id === task.task_id);
export const isExecutablePlanTask = (task, tasks) => !!task && activeTask(task) && !isPlanSummary(task, tasks);
// 可作为现场执行动作的计划项：实施动作、直接执行的大节点，以及从未拆分下级的小节点。
// 曾有下级（含已移除的历史下级）的小节点保持汇总，避免汇总时写入的完成状态被当作执行事实。
export const isPlanActionNode = (task, tasks) => !!task &&
  (task.node_type === '实施动作' || isDirectRoot(task) ||
    (task.node_type === '小节点' && !tasks.some(child => child.parent_id === task.task_id)));

export const PERCENT_PROGRESS_MODES = ['percent_overall', 'percent_regions'];
export function readPercentProgress(event) {
  const validPercent = value => Number.isFinite(value) && value >= 0 && value <= 100;
  let value;
  try { value = JSON.parse(event.progress_payload); }
  catch { fail('百分比记录内容无效'); }
  if (event.progress_mode === 'percent_overall') {
    assert(validPercent(value?.percent), '整体进度请填写 0 到 100 的百分比');
    return value;
  }
  assert(event.progress_mode === 'percent_regions' && Array.isArray(value?.regions) && value.regions.length, '请添加至少一个区域');
  const ids = new Set(), names = new Set();
  for (const region of value.regions) {
    const name = region?.name?.trim();
    assert(region?.id && !ids.has(region.id) && name, '每个区域须有有效名称');
    const key = name.normalize('NFKC').toLowerCase();
    assert(!names.has(key), '区域名称不能重复');
    assert(validPercent(region.percent), '每个区域请填写 0 到 100 的百分比');
    ids.add(region.id);
    names.add(key);
  }
  return value;
}
export function validateTree(tasks,{enforceTen=false}={}){
 const ids=new Map();for(const t of tasks){assert(t.task_id&&!ids.has(t.task_id),'任务ID缺失或重复');ids.set(t.task_id,t);}
 const roots=tasks.filter(t=>!t.parent_id);assert(new Set(roots.map(t=>t.major_no)).size===roots.length,'根节点内部编号重复');if(enforceTen)assert(roots.length===10&&new Set(roots.map(t=>t.major_no)).size===10,'须保留十大根节点');
 for(const t of tasks){
   if(isDirectRoot(t))assert(!tasks.some(child=>child.parent_id===t.task_id),'直接执行的大节点不能包含下级，请先拆分为汇总阶段');
   if(!t.parent_id)assert(t.node_type==='大节点'&&Number.isInteger(t.major_no)&&t.major_no>=1&&(!enforceTen||t.major_no<=10),'根节点类型或编号无效，仅大节点可无父级');
   else{assert(t.node_type!=='大节点'&&ids.has(t.parent_id),'父节点不存在或大节点层级错误');assert(!PRESENT(t.major_no)||t.major_no===ids.get(t.parent_id).major_no,'子节点主归属与父级不一致');const seen=new Set([t.task_id]);let p=t.parent_id;while(p){assert(!seen.has(p),'任务父子循环');seen.add(p);p=ids.get(p)?.parent_id;}}
 }return true;
}
export function validatePlan(tasks,links=[],milestones=[],calendar={}){
 validateTree(tasks);const map=new Map(tasks.map(t=>[t.task_id,t]));
 for(const t of tasks.filter(activeTask)){
   if(t.progress_mode)assert(PERCENT_PROGRESS_MODES.includes(t.progress_mode) && t.measure==='完成确认' && !isPlanSummary(t,tasks),'百分比登记适用于执行任务');
   if(!tasks.some(c=>c.parent_id===t.task_id&&activeTask(c))&&(t.node_type!=='大节点'||isDirectRoot(t)))assert(['完成确认','数量'].includes(t.measure),'执行叶子须选择计量方式');
   assert(validDate(t.planned_finish),'正式任务须有计划完成日期');if(t.planned_start)assert(validDate(t.planned_start)&&t.planned_start<=t.planned_finish,'计划起止日期倒置');
   if(t.parent_id){const p=map.get(t.parent_id);assert(activeTask(p),'有效任务的父节点须启用');if(p.planned_finish)assert(t.planned_finish<=p.planned_finish,'子任务晚于上级期限');if(p.planned_start&&t.planned_start)assert(t.planned_start>=p.planned_start,'子任务早于上级计划');}
 }
 for(const l of links.filter(l=>l.status==='有效'&&l.constraint==='硬约束')){
   if(l.relation==='前置'){
     const a=map.get(l.source_id),b=map.get(l.target_id);assert(a&&b&&l.dependency_type==='FS'&&Number.isInteger(l.lag_workdays),'前置依赖参数无效');
     if(activeTask(a)&&activeTask(b)){assert(validDate(a.planned_finish)&&validDate(b.planned_start),'前置约束须有完整日期');let d=a.planned_finish,n=Math.abs(l.lag_workdays)+1;const direction=l.lag_workdays<0?-1:1;
       if(l.lag_workdays<0)n=Math.abs(l.lag_workdays)-1;
       while(n>0){d=addDays(d,direction);if(calendar.exceptions?.[d]??(calendar.week??[1,2,3,4,5]).includes(new Date(d+'T00:00:00Z').getUTCDay()))n--;}
       assert(b.planned_start>=d,'前置任务尚未完成或工作日间隔不足');}
   }
   if(l.source_type==='tasks'&&l.target_type==='milestones'){const t=map.get(l.source_id),m=milestones.find(x=>x.milestone_id===l.target_id);assert(t&&m,'里程碑约束引用缺失');if(activeTask(t)&&m.status!=='已取消')assert(t.planned_finish<=m.planned_date,'任务晚于里程碑期限');}
 }return true;
}
export function quantityState(task,events,cases=[]){
 const own=events.filter(e=>e.task_id===task.task_id&&e.record_kind==='实际执行');
 const ids=new Set();for(const e of own){assert(e.record_id&&!ids.has(e.record_id),'执行记录ID重复');ids.add(e.record_id);}
 const plan=task.planned_quantity;assert(Number.isFinite(plan)&&plan>0,'数量目标必须大于0');
 const precision=task.quantity_precision??0;assert(Number.isInteger(precision)&&precision>=0&&precision<=6,'数量精度无效');const scale=10**precision;assert(Math.abs(plan*scale-Math.round(plan*scale))<1e-7,'计划目标超过数量精度');
 let completed;
 if(task.quantity_source==='手工数量'){
   completed=own.filter(e=>['数量确认','数量更正'].includes(e.execution_kind)).reduce((n,e)=>n+Math.round(e.quantity*scale),0)/scale;
 }else{assert(task.quantity_source==='逐项用例','数量来源缺失');const caseIds=new Set(cases.filter(c=>c.task_id===task.task_id&&c.active==='是').map(c=>c.record_id));assert(plan===caseIds.size,'逐项模式总量须等于有效用例数');
   const revoked=new Set(own.filter(e=>e.execution_kind==='撤销确认').map(e=>e.reverses_id));
   const latestRuns=new Map();
   if(task.test_completion_policy==='通过后完成')for(const e of own.filter(e=>e.execution_kind==='用例执行')){
     if(!latestRuns.has(e.test_case_id)||(e.attempt||0)>(latestRuns.get(e.test_case_id).attempt||0))latestRuns.set(e.test_case_id,e);
   }
   const definitions=new Map(cases.map(c=>[c.record_id,c.definition_revision||0]));
   completed=new Set(own.filter(e=>e.execution_kind==='完成确认'&&!revoked.has(e.record_id)&&caseIds.has(e.test_case_id)&&
     (task.test_completion_policy!=='通过后完成'||latestRuns.get(e.test_case_id)?.test_result==='通过'&&latestRuns.get(e.test_case_id)?.record_id===e.confirms_run_id&&
       (latestRuns.get(e.test_case_id)?.case_definition_revision||0)===definitions.get(e.test_case_id))).map(e=>e.test_case_id)).size;
 }assert(completed>=0,'累计完成量不能为负');return {planned:plan,completed,ratio:completed/plan,overTarget:completed>plan};
}
export function validateExecutions(tasks,events,cases,{newRecordIds=[]}={}){
 const tmap=new Map(tasks.map(t=>[t.task_id,t])),cmap=new Map(cases.map(c=>[c.record_id,c]));const rows=new Map();
 assert(cmap.size===cases.length,'测试用例ID重复');for(const c of cases.filter(c=>c.active==='是')){const t=tmap.get(c.task_id);assert(t&&t.quantity_source==='逐项用例','用例只能挂在逐项测试任务下');if(c.planned_date)assert(validDate(c.planned_date)&&c.planned_date<=t.planned_finish,'用例计划晚于所属任务期限');}
 const dayPlans=new Set(),attempts=new Set(),reversed=new Map();
 for(const e of events){assert(e.record_id&&!rows.has(e.record_id),'执行/日计划ID重复');rows.set(e.record_id,e);}
 for(const e of events){const t=tmap.get(e.task_id);assert(t&&(!newRecordIds.includes(e.record_id)||activeTask(t)),'新增执行引用未启用任务');assert(!tasks.some(c=>c.parent_id===t.task_id&&activeTask(c)),'汇总任务不能再报执行量');assert(validDate(e.business_date),'执行日期无效');
   if(e.record_kind==='日计划'){
     assert(t.measure==='数量','日计划数量仅适用于数量任务');
     const key=e.task_id+'|'+e.business_date;assert(!dayPlans.has(key),'同任务同日期日计划重复');dayPlans.add(key);assert(num(e.quantity,'日计划数量')>=0,'日计划不能为负');assert(!PRESENT(e.execution_kind)&&!PRESENT(e.test_case_id),'日计划不能混填实际执行');
   }else{
     assert(e.performed_by,'实际执行须选择执行人');
     assert(e.record_kind==='实际执行','不支持的执行记录类别');
     assert(['数量确认','数量更正','用例执行','完成确认','撤销确认','动作验证','发布验证','百分比进度'].includes(e.execution_kind),'执行记录类型缺失');
     if(['用例执行','完成确认','撤销确认'].includes(e.execution_kind)){
       const c=cmap.get(e.test_case_id);assert(t.quantity_source==='逐项用例'&&c&&c.task_id===e.task_id&&(!newRecordIds.includes(e.record_id)||c.active==='是'),'用例与任务/模式不匹配');assert(!PRESENT(e.quantity),'逐项用例不允许再手填数量');
       if(t.test_completion_policy==='通过后完成'&&e.execution_kind==='完成确认'){
         const run=rows.get(e.confirms_run_id);assert(run?.execution_kind==='用例执行'&&run.task_id===e.task_id&&run.test_case_id===e.test_case_id&&run.test_result==='通过'&&run.business_date<=e.business_date,'用例完成须关联本用例已通过的执行记录');
       }
       if(t.test_completion_policy==='通过后完成'&&e.execution_kind==='用例执行')assert(['通过','失败','受阻'].includes(e.test_result),'请选择实际测试结果');
     }else if(e.execution_kind==='发布验证'){
       const scopedSystem=e.verification_scope==='单次系统升级';
       assert((scopedSystem?!PRESENT(e.release_id):!PRESENT(e.verification_scope)&&e.release_id)&&e.upgrade_id&&e.actual_version&&['测试环境','生产环境'].includes(e.environment)&&['通过','失败','受阻'].includes(e.test_result)&&!PRESENT(e.quantity),'发布验证的范围或结果不合法');
       const c=cmap.get(e.verification_id);
       const matches=e.verification_type==='tasks' ? t.measure==='完成确认'&&e.verification_id===t.task_id&&!PRESENT(e.test_case_id) :
         e.verification_type==='tests'&&t.quantity_source==='逐项用例'&&c?.task_id===t.task_id&&c.record_id===e.test_case_id&&(!newRecordIds.includes(e.record_id)||c.active==='是');
       assert(matches,'发布验证对象与任务或用例不匹配');
     }else if(e.execution_kind==='百分比进度'){
       assert(t.measure==='完成确认'&&t.progress_mode===e.progress_mode&&!PRESENT(e.quantity)&&!PRESENT(e.test_case_id),'百分比登记方式与执行任务不符');
       readPercentProgress(e);
     }else if(e.execution_kind==='动作验证') assert(t.measure==='完成确认'&&!PRESENT(e.quantity)&&!PRESENT(e.test_case_id)&&['通过','失败','受阻'].includes(e.test_result),'动作验证模式或结果不合法');
     else assert(t.quantity_source==='手工数量'&&t.measure==='数量','手工数量模式不匹配');
     if(e.execution_kind==='数量确认')assert(num(e.quantity,'确认数量')>0,'确认数量须为正');
     if(e.execution_kind==='用例执行'){assert(Number.isInteger(e.attempt)&&e.attempt>0,'轮次须为正整数');const key=e.test_case_id+'|'+e.attempt;assert(!attempts.has(key),'同用例轮次重复');attempts.add(key);}
     if(['数量更正','撤销确认'].includes(e.execution_kind)){
       const original=rows.get(e.reverses_id);assert(original&&original.record_kind==='实际执行'&&original.task_id===e.task_id&&original.test_case_id===e.test_case_id,'更正引用跨任务或用例');assert(e.reason,'更正原因必填');assert(e.business_date>=original.business_date,'更正不能早于原业务日期');
       if(e.execution_kind==='数量更正'){assert(original.execution_kind==='数量确认'&&num(e.quantity,'更正数量')<0,'仅允许冲减原数量确认');const scale=10**(t.quantity_precision??0);const used=(reversed.get(e.reverses_id)??0)-Math.round(e.quantity*scale);assert(used<=Math.round(original.quantity*scale),'更正超出原确认数量');reversed.set(e.reverses_id,used);}
       else{assert(original.execution_kind==='完成确认'&&!reversed.has(e.reverses_id),'重复撤销或不是完成确认');reversed.set(e.reverses_id,1);}
     }
   }
   if(PRESENT(e.quantity)){assert(e.unit===t.unit,'数量单位不一致');const p=t.quantity_precision??0;assert(Number.isInteger(p)&&p>=0&&p<=6,'数量精度无效');assert(Math.abs(e.quantity*10**p-Math.round(e.quantity*10**p))<1e-7,'数量超过允许小数位');}
 }
 const validConfirmations=new Set();for(const e of events.filter(e=>e.execution_kind==='完成确认'&&!reversed.has(e.record_id))){assert(!validConfirmations.has(e.test_case_id),'同用例存在多个有效完成确认');validConfirmations.add(e.test_case_id);}
 for(const t of tasks.filter(t=>activeTask(t)&&t.measure==='数量'&&!tasks.some(c=>c.parent_id===t.task_id&&activeTask(c)))){const state=quantityState(t,events,cases);if(t.status==='已完成')assert(state.completed===state.planned&&validDate(t.actual_finish),'数量未达目标或超目标不能无说明标记完成');}
 return true;
}
export function validateTaskFacts(t){if(t.status==='已完成')assert(validDate(t.actual_finish),'完成任务缺实际完成日期');else assert(!PRESENT(t.actual_finish),'非完成任务不能保留当前完成日期');if(t.actual_start&&t.actual_finish)assert(t.actual_start<=t.actual_finish,'实际起止日期倒置');}
const instant=v=>validDate(v)?Date.parse(v+'T00:00:00Z'):(typeof v==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(v)?Date.parse(v):NaN);
function issueTimeNotBefore(value, previous, timezone) {
 const currentInstant = instant(value), previousInstant = instant(previous);
 if (!Number.isFinite(currentInstant) || !Number.isFinite(previousInstant)) return false;
 // A historical date has no known time of day. Compare at the precision both
 // records share, using the project's calendar day for zoned timestamps.
 if (validDate(value) || validDate(previous))
  return localBusinessDate(value, timezone) >= localBusinessDate(previous, timezone);
 return currentInstant >= previousInstant;
}
export function validateIssue(i, timezone = 'UTC') {
 assert(i.description && i.occurred_at, '问题描述/发生时间必填');
 assert(i.proposer_id || i.proposer_name, '提出人必填');
 assert(Number.isFinite(instant(i.occurred_at)), '发生时间无效');
 if (['已解决', '已关闭'].includes(i.status))
  assert(i.resolved_at && issueTimeNotBefore(i.resolved_at, i.occurred_at, timezone), '解决时间不合法');
 else assert(!i.resolved_at && !i.closed_at, '未解决/重开状态不能残留当前关闭日期');
 if (i.status === '已关闭')
  assert(i.closed_at && issueTimeNotBefore(i.closed_at, i.resolved_at, timezone), '关闭时间不合法');
 else assert(!i.closed_at, '非关闭状态不能有当前关闭时间');
 return true;
}
export function validateLinks(links,entities){
 const keys=new Set(),deps=new Map();for(const l of links){assert(entities[l.source_type]?.has(l.source_id)&&entities[l.target_type]?.has(l.target_id),'关联对象不存在');assert(l.source_type!==l.target_type||l.source_id!==l.target_id,'不能关联自身');
   const k=[l.relation,l.source_type,l.source_id,l.target_type,l.target_id].join('|');if(l.status==='有效'){assert(!keys.has(k),'重复有效关联');keys.add(k);}
   if(l.relation==='前置'){assert(l.source_type==='tasks'&&l.target_type==='tasks'&&l.dependency_type==='FS'&&Number.isInteger(l.lag_workdays),'前置仅支持任务FS及整数间隔');if(l.status==='有效'){const a=deps.get(l.source_id)??[];a.push(l.target_id);deps.set(l.source_id,a);}}
   if(l.relation==='阻隔')assert(['issues','deliveries','tasks','tests','risks'].includes(l.source_type)&&['tasks','milestones','tests'].includes(l.target_type),'阻隔关系方向不合法');
   if(l.status==='已解除')assert(l.released_date&&l.release_basis,'解除须有日期和依据');else assert(!l.released_date&&!l.release_basis,'未解除关系不能保留解除事实');
 }const visit=(id,path)=>{assert(!path.has(id),'任务依赖循环');const next=new Set(path).add(id);for(const child of deps.get(id)??[])visit(child,next);};for(const id of deps.keys())visit(id,new Set());return true;
}
export function blockedTargets(links,issues){const voids=new Set(issues.filter(i=>i.status==='已作废').map(i=>i.issue_id));return new Set(links.filter(l=>l.relation==='阻隔'&&l.status==='有效'&&!(l.source_type==='issues'&&voids.has(l.source_id))).map(l=>l.target_type+':'+l.target_id));}
export function validateBusinessRow(key,r){
 const nonnegative=(k)=>{if(PRESENT(r[k]))assert(num(r[k],k)>=0,k+':不能为负');};
 if(key==='members')assert(r.name&&r.role,'成员姓名/角色必填');
 if(key==='scopes'){assert(r.name&&r.kind,'范围名称/类型必填');if(r.kind==='设备范围'){assert(r.device_kind&&r.device_model&&r.unit,'设备范围须类型/型号/单位');assert(num(r.planned_quantity,'范围数量')>0,'范围数量须为正');}else for(const k of ['device_kind','device_model','planned_quantity','unit','navigation'])assert(!PRESENT(r[k]),'非设备范围不能填写设备专用项');}
 if(key==='devices'){assert(r.vehicle_no||r.equipment_no||r.sn,'设备至少提供车号/设备编号/SN之一');if(r.mobility==='移动设备')assert(!r.installed_location,'移动设备不填固定安装位置');}
 if(key==='deliveries'){for(const k of ['planned_quantity','received_quantity','usable_quantity'])nonnegative(k);if(PRESENT(r.usable_quantity))assert(PRESENT(r.received_quantity)&&r.usable_quantity<=r.received_quantity,'可用数量不能超过实收');if(PRESENT(r.received_quantity)&&r.received_quantity>0)assert(r.actual_date,'实收须填实际到货日期');}
 if(key==='systems'&&PRESENT(r.port))assert(Number.isInteger(r.port)&&r.port>=1&&r.port<=65535,'端口不合法');
 if(key==='site_records'&&r.record_kind==='机械测试分配')assert(r.station||r.stu||r.device_id,'机械测试分配须明确工作站/STU或设备');
 if(key==='materials'){const ks=r.record_kind==='合同物料'?['contract_quantity','ordered_quantity']:['supplement_quantity'];assert(ks.some(k=>PRESENT(r[k])),'物料数量至少一项');ks.forEach(nonnegative);}
 if(key==='attendance'){for(const k of ['planned','actual','tomorrow']){nonnegative(k);if(PRESENT(r[k]))assert(Number.isInteger(r[k]),'人数须整数');if(r.record_kind==='个人出勤'&&PRESENT(r[k]))assert(r[k]<=1,'个人出勤只能0或1');}}
 if(key==='daily_records')assert(r.work_note||r.today_plan||r.today_actual||r.next_plan||r.coordination,'日报工作/协调至少一项内容');
 if(key==='staffing'&&r.departure)assert(r.arrival<=r.departure,'离场不能早于进场');
 return true;
}
export function identityKey(info){assert(info?.errcode===0&&info.data&&PRESENT(info.data.accountId)&&info.data.uid,'登录身份响应无效');const id=info.data.accountId;assert(typeof id==='string'||typeof id==='number'&&Number.isSafeInteger(id),'平台ID精度或类型不可信');return 'hikvision-cloud-docs|'+String(id);}
export function bindMember(info,members){const key=identityKey(info);const found=members.filter(m=>m.identity_provider+'|'+String(m.platform_account_id)===key);assert(found.length<=1,'同平台账号重复绑定');return found[0]??null;}
export function validateCustom(def,row,entity){assert(def.enabled&&def.key===row.field_key&&def.entity_type===row.entity_type,'扩展定义无效');if(def.model)assert(def.model===entity.device_model,'扩展字段不适用设备型号');if(def.scope_id)assert(def.scope_id===entity.scope_id,'扩展字段不适用范围');if(def.required)assert(PRESENT(row.value),'扩展字段必填');}
export const CACHE_DEPENDENCIES={gantt:['tasks','quantities','tests','links','issues','milestones','calendar','baselines','scopes','members','deliveries','project'],daily:['tasks','quantities','tests','issues','links','milestones','calendar','baselines','reports','daily_records','deliveries','devices','scopes','project','journal'],deployment:['devices','tasks','quantities','tests','links','deliveries','systems','scopes','members','journal']};
export function cacheKey(context){assert(context.fileToken&&context.projectId&&context.identity&&context.schemaVersion,'缓存上下文缺失');return [context.fileToken,context.projectId,context.identity,context.schemaVersion].join('|');}
export function visibleRow(row,operation){if(!row.operation_id)return {state:'unverified',row:null};if(operation?.status==='已复核')return {state:'confirmed',row};if(operation?.beforeVerified&&operation.before!==undefined)return {state:'pending',row:operation.before};return {state:'pending_unknown',row:null};}
export function dailyIssueCounts(issues,events,date){const set=type=>new Set(events.filter(e=>e.type===type&&e.date===date).map(e=>e.issue_id)).size;return {new:set('创建'),closed:set('关闭'),reopened:set('重开'),open:issues.filter(i=>!['已解决','已关闭','已作废'].includes(i.status)).length};}
const METRIC_KEYS=['tasks_completed','early_completed','issues_new','issues_closed','issues_reopened','issues_open','issues_overdue','affected_tasks','affected_milestones','tests_confirmed','tests_failed'];
export function validateSnapshot(s){
 assert(s.timezone&&Number.isFinite(instant(s.cutoff)),'日报时区或截止时间缺失');localBusinessDate(s.cutoff,s.timezone);
 assert(s.version==='project.metrics.v2'&&validDate(s.date)&&Number.isInteger(s.revision)&&s.revision>=1&&s.cutoff&&s.planVersion&&s.calendarVersion&&s.ruleVersion,'日报口径不完整');
 assert(s.metrics&&Object.keys(s.metrics).sort().join('|')===METRIC_KEYS.slice().sort().join('|'),'日报指标结构不完整');
 for(const v of Object.values(s.metrics))assert(Number.isInteger(v)&&v>=0,'日报指标须非负整数');
 assert(Array.isArray(s.nodes),'日报节点分组无效');const ids=new Set();for(const n of s.nodes){assert(Number.isInteger(n.major_no)&&n.major_no>=1&&!ids.has(n.major_no),'节点分组重复或无效');ids.add(n.major_no);assert(Object.keys(n).every(k=>['major_no','planned','completed','blocked'].includes(k)),'日报不能混入明细');for(const k of ['planned','completed','blocked'])assert(Number.isInteger(n[k])&&n[k]>=0,'节点指标无效');}
 const allowed=['version','date','revision','cutoff','planVersion','calendarVersion','ruleVersion','comparisonBaseline','timezone','metrics','nodes','correction'];assert(Object.keys(s).every(k=>allowed.includes(k)),'日报不能混入逐项对象');assert(JSON.stringify(s).length<=8000,'日报快照超长');return true;
}
export function reviseSnapshot(old,delta,reason,sourceOperation){validateSnapshot(old);assert(reason&&sourceOperation,'修订须说明与已核对来源');const s=structuredClone(old);s.revision++;for(const [k,v]of Object.entries(delta)){assert(METRIC_KEYS.includes(k)&&Number.isInteger(v),'修订指标或增量无效');s.metrics[k]+=v;}s.correction={reason,sourceOperation,fromRevision:old.revision};validateSnapshot(s);return s;}
