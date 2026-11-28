import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject,migrateProject,saveModule,setModuleActive,reorderModule,activeModules,savePlanNode,reorderPlanNode,setPlanBranchActive,applyPlanTemplate,previewPlanImport,previewDeviceImport,importDevices,toggleSelection } from '../src/project-config.mjs';
import { makeDemo,TODAY } from '../src/data.mjs';
import { seedDeploymentDemo,configureDeployment,deploymentProgress } from '../src/deployment.mjs';
import { saveHardwareScope,scopeDevices,deviceScopes,hardwareCategories } from '../src/hardware.mjs';
import { saveIssue,related,taskDevices } from '../src/linked-work.mjs';
import { metrics,leafTasks,snapshot,taskState } from '../src/domain.mjs';
const demo=()=>migrateProject(seedDeploymentDemo(makeDemo(),TODAY));
const root=(d,name='现场实施')=>savePlanNode(d,{name,node_type:'大节点',planned_start:'2026-09-28',planned_finish:'2026-10-10'});
const child=(d,p,name='机器人部署',type='小节点')=>savePlanNode(d,{name,node_type:type,parent_id:p.task_id,planned_start:'2026-09-28',planned_finish:'2026-10-02'});
const headers=['车号','设备类型','铭牌型号','SN序列号','当前运行版本'];
const mapping={vehicle_no:0,kind:1,nameplate:2,sn:3,current_version:4};

test('new project is blank; capabilities, device recommendations and ten-node plan are opt-in',()=>{
 const d=blankProject('测试项目');
 for(const k of ['modules','tasks','scopes','devices','members','tests','quantities','issues'])assert.deepEqual(d[k],[]);
 assert.deepEqual(hardwareCategories(d),[]);
 saveModule(d,{name:'硬件实施',capability:'devices'});
 assert.equal(d.modules.length,1);assert.equal(d.devices.length,0);assert.equal(d.tasks.length,0);
 applyPlanTemplate(d,'2026-09-28','2026-10-10');assert.equal(d.tasks.filter(t=>!t.parent_id).length,10);
 assert.equal(d.devices.length,0);assert.ok(d.tasks.every(t=>!t.actual_finish&&t.status==='未开始'));
 assert.throws(()=>applyPlanTemplate(d,'2026-09-28','2026-10-10'),/已有计划/);
});
test('legacy migration and module remove/restore preserve user records and confirmations',()=>{
 const d=seedDeploymentDemo(makeDemo(),TODAY),before=structuredClone(d);migrateProject(d);
 for(const k of ['devices','tasks','scopes','quantities','issues'])assert.deepEqual(d[k],before[k]);
 const original=structuredClone(d.tasks),facts=structuredClone(d.quantities),m=d.modules.find(m=>m.capability==='devices');
 saveModule(d,{...m,name:'机器人与现场实施'});reorderModule(d,m.module_id,-1);
 setModuleActive(d,m.module_id,false);assert.ok(!activeModules(d).some(x=>x.module_id===m.module_id));
 setModuleActive(d,m.module_id,true);assert.equal(m.name,'机器人与现场实施');
 assert.deepEqual(d.tasks,original);assert.deepEqual(d.quantities,facts);
 assert.throws(()=>saveModule(d,{name:'第二个硬件',capability:'devices'}),/已有启用/);
});
test('plan root count and labels are flexible; reordering and reparenting preserve stable IDs and execution links',()=>{
 const d=blankProject();for(let i=0;i<12;i++)root(d,'自定义节点'+i);
 const group=child(d,d.tasks[0]),act=child(d,group,'开箱检查','实施动作'),id=act.task_id;
 act.status='已完成';act.actual_finish='2026-09-28';act.actual_start='2026-09-28';
 const before=metrics(d),oldWbs=d.tasks[0].wbs;reorderPlanNode(d,d.tasks[0].task_id,1);
 assert.notEqual(d.tasks.find(t=>t.name==='自定义节点0').wbs,oldWbs);assert.deepEqual(metrics(d),before);
 const moved=savePlanNode(d,{...group,parent_id:d.tasks.find(t=>t.name==='自定义节点2').task_id});
 assert.equal(d.tasks.find(t=>t.task_id===id).major_no,moved.major_no);
 assert.equal(d.tasks.find(t=>t.task_id===id).actual_finish,'2026-09-28');assert.equal(metrics(d).completed,1);
 assert.throws(()=>savePlanNode(d,{...moved,parent_id:id}),/循环/);
 const rootCount=d.tasks.filter(t=>!t.parent_id).length;savePlanNode(d,{...moved,parent_id:null,node_type:'大节点'});
 assert.equal(d.tasks.filter(t=>!t.parent_id).length,rootCount+1);
 assert.equal(new Set(d.tasks.filter(t=>!t.parent_id).map(t=>t.major_no)).size,rootCount+1);
});
test('removing final child does not turn a former summary into a completed leaf; archived numbers remain frozen',()=>{
 const d=blankProject(),r=root(d),g=child(d,r),a=child(d,g,'开箱','实施动作');
 a.status='已完成';a.actual_start=a.actual_finish=TODAY;g.status='已完成';g.actual_finish=TODAY;
 const archived=snapshot(d),frozen=JSON.stringify(archived);
 assert.equal(metrics(d).completed,1);setPlanBranchActive(d,a.task_id,false);
 assert.equal(leafTasks(d).length,0);assert.equal(taskState(g,d).status,'未开始');assert.equal(JSON.stringify(archived),frozen);
 setPlanBranchActive(d,a.task_id,true);assert.equal(metrics(d).completed,1);assert.equal(a.actual_finish,TODAY);
});
test('plan import supports a complete custom hierarchy and rejects missing parents before commit',()=>{
 const d=blankProject(),before=structuredClone(d),csv=[['任务名称','父节点WBS','计划开始','计划完成','负责人','节点类型'],['现场实施','','2026-09-28','2026-10-10','','大节点'],['机器人部署','1','2026-09-28','2026-10-02','','小节点'],['入网检查','1.1','2026-09-28','2026-10-02','','实施动作']];
 const result=previewPlanImport(d,csv);assert.equal(result.proposals.length,3);assert.equal(result.draft.tasks[2].parent_id,result.draft.tasks[1].task_id);assert.deepEqual(d,before);
 assert.throws(()=>previewPlanImport(d,[csv[0],['孤立动作','88','2026-09-28','2026-10-02','','实施动作']]),/父节点/);
});
test('device import preserves text identities, matches IDs and never generates groups or plan actions',()=>{
 const d=blankProject(),rows=[headers,['0001','AGV','新车型','12345678901234567890','1.0'],['1E3','外设','自定义','000003','']];
 importDevices(d,rows,mapping);assert.equal(d.devices[0].vehicle_no,'0001');assert.equal(d.devices[1].vehicle_no,'1E3');assert.equal(d.devices[0].sn,'12345678901234567890');
 assert.equal(d.tasks.length,0);assert.equal(d.scopes.length,0);assert.equal(d.quantities.length,0);
 const id=d.devices[0].device_id;d.devices[0].notes='用户说明';
 const updated=[headers,['0001','AGV','新型号','','']];
 assert.throws(()=>importDevices(d,updated,mapping),/允许更新/);
 importDevices(d,updated,mapping,true);assert.equal(d.devices.length,2);assert.equal(d.devices[0].device_id,id);assert.equal(d.devices[0].notes,'用户说明');assert.equal(d.devices[0].current_version,'1.0');
 assert.throws(()=>previewDeviceImport(d,[headers,['0001','','','',''],['0001','','','','']],mapping),/重复/);
 assert.throws(()=>previewDeviceImport(d,[headers,['0001','','','000003','']],mapping),/多个现有/);
});
test('PM hardware groups reuse imported devices across groups; explicit target selection does not change membership or fabricate completion',()=>{
 const d=demo(),before=structuredClone(d.quantities),deviceCount=d.devices.length;
 const s=saveHardwareScope(d,{name:'自定义混合组',kind:'设备范围',hardware_category:'新设备类型',unit:'台',_deviceIds:['D1','D2'],_taskIds:['TPL-7.6']});
 assert.equal(scopeDevices(d,s.scope_id).length,2);assert.equal(deviceScopes(d,d.devices[0]).length,2);assert.equal(d.devices.length,deviceCount);
 saveHardwareScope(d,{...s,_deviceIds:['D2'],_taskIds:[]});assert.deepEqual(scopeDevices(d,s.scope_id).map(v=>v.device_id),['D2']);assert.ok(!d.links.some(l=>l.source_id===s.scope_id&&l.relation==='主计划关联'&&l.status==='有效'));
 const t=configureDeployment(d,{name:'跨组检查',parent_id:'TPL-7.6',scope_id:s.scope_id,owner_id:'U2',planned_start:TODAY,planned_finish:'2026-10-02',mode:'devices',unit:'台',device_ids:['D1','D2']});
 assert.equal(deploymentProgress(d,t).planned,2);assert.equal(deploymentProgress(d,t).completed,0);assert.deepEqual(d.quantities,before);assert.equal(d.devices.length,deviceCount);assert.deepEqual(taskDevices(d,t.task_id).map(v=>v.device_id),['D1','D2']);
});
test('100-device batch problem is one issue with explicit links, no automatic block or duplicated task progress',()=>{
 const d=demo(),before=metrics(d),confirmations=structuredClone(d.quantities),ids=taskDevices(d,'A2').map(v=>v.device_id);
 assert.equal(ids.length,100);
 const issue=saveIssue(d,{title:'批量通信异常',description:'合成验收数据',proposer_name:'李工',owner_name:'李工',severity:'P2',status:'待处理',occurred_at:TODAY,issue_type:'机器人',_originTaskId:'A2',_taskIds:['A2'],_deviceIds:ids});
 assert.equal(related(d,'issues',issue.issue_id,'devices').length,100);assert.equal(d.issues.filter(i=>i.issue_id===issue.issue_id).length,1);
 assert.ok(!d.links.some(l=>l.source_id===issue.issue_id&&l.relation==='阻隔'));assert.equal(metrics(d).completed,before.completed);assert.deepEqual(d.quantities,confirmations);
 const links=d.links.length;saveIssue(d,{...issue,_taskIds:['A2'],_deviceIds:ids});assert.equal(d.links.length,links);
 d.devices.push({device_id:'LATER',vehicle_no:'AGV-101'});assert.equal(related(d,'issues',issue.issue_id,'devices').length,100);
 const individual=saveIssue(d,{...issue,issue_id:null,title:'单台异常',_taskIds:['A2'],_deviceIds:['D1']});assert.equal(related(d,'issues',individual.issue_id,'devices').length,1);
});
test('filtered select-all keeps hidden and locked selections; adding a device later does not alter selected snapshot',()=>{
 const selected=toggleSelection(['D1'],['D2','D3'],'add');assert.deepEqual(selected,['D1','D2','D3']);
 assert.deepEqual(toggleSelection(selected,['D2','D3'],'remove',['D2']),['D1','D2']);
 assert.deepEqual(toggleSelection(selected,['D4'],'add'),['D1','D2','D3','D4']);assert.deepEqual(selected,['D1','D2','D3']);
});
test('overall hardware task uses explicit group members for issue selection without creating device confirmation facts',()=>{
 const d=demo(),s=saveHardwareScope(d,{name:'共享地图组',kind:'设备范围',hardware_category:'机器人',unit:'台',_deviceIds:['D1','D2']});
 const t=configureDeployment(d,{name:'共享地图检查',parent_id:'TPL-7.6',scope_id:s.scope_id,owner_id:'U2',planned_start:TODAY,planned_finish:'2026-10-02',mode:'overall'});
 assert.deepEqual(taskDevices(d,t.task_id).map(v=>v.device_id),['D1','D2']);assert.equal(d.tests.filter(c=>c.task_id===t.task_id).length,0);assert.equal(t.measure,'完成确认');
});
test('completed leaf cannot be converted into a root summary and silently disappear from progress',()=>{
 const d=blankProject(),r=root(d),a=child(d,r,'确认动作','实施动作');a.status='已完成';a.actual_start=a.actual_finish=TODAY;
 assert.throws(()=>savePlanNode(d,{...a,parent_id:null,node_type:'大节点'}),/已执行动作/);assert.equal(metrics(d).completed,1);
});
test('plan import accepts 任务 as the displayed name of the action node type',()=>{
 const d=blankProject(),csv=[['任务名称','父节点WBS','计划开始','计划完成','负责人','节点类型'],['现场实施','','2026-09-28','2026-10-10','','大节点'],['入网检查','1','2026-09-28','2026-10-02','','任务']];
 const result=previewPlanImport(d,csv);assert.equal(result.draft.tasks.find(t=>t.name==='入网检查').node_type,'实施动作');
});
