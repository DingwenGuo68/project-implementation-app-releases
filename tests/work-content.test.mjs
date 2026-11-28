import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject } from '../src/project-config.mjs';
import { saveWorkRecord, linkWorkRecord, workRecords, workRecordDevices, WORK_CONTENT_OPTIONS } from '../src/work-content.mjs';
import { validateLinks, validateCustom } from '../data-model/engineering/rules.mjs';
import { initialWorkKind, quickNetworkEntry, quickWorkRecord } from '../src/work-entry.mjs';
const fixture = () => { const d = blankProject(); d.tasks = [{task_id:'A',name:'参数调试',applicability:'适用',status:'已完成',actual_finish:'2026-09-27'}, {task_id:'B',name:'参数复核',applicability:'适用',status:'未开始'}]; d.devices = [{device_id:'D1',equipment_no:'001'},{device_id:'D2',equipment_no:'002'}]; d.quantities = [{record_id:'E1',task_id:'A',record_kind:'实际执行',business_date:'2026-09-27',completed_quantity:1}]; return d; };
const draft = {_taskId:'A',_deviceId:'D1',work_kind:'检查与质量记录',label:'最大速度',value:'1.2',value_type:'数值',unit:'m/s'};
test('work content offers network, quality and custom choices; parameter records are retired', () => assert.deepEqual(WORK_CONTENT_OPTIONS,['无','网络信息','检查与质量记录','自定义工作记录']));
test('parameter record uses existing custom fields and shared links without changing completion facts', () => {
  const d = fixture(), before = JSON.stringify([d.tasks,d.quantities,d.tests,d.scopes]);
  const r = saveWorkRecord(d,draft);
  assert.equal(r.entity_type,'tasks'); assert.equal(r.entity_id,'A');
  assert.equal(workRecords(d,'A','检查与质量记录','D1')[0].custom_value_id,r.custom_value_id);
  assert.equal(d.custom_definitions[0].key,r.field_key);
  assert.equal(d.custom_definitions[0].label,r.label);
  assert.equal(d.custom_definitions[0].value_type,r.value_type);
  assert.equal(d.custom_definitions[0].unit,r.unit);
  validateCustom(d.custom_definitions[0],r,d.tasks[0]);
  assert.equal(JSON.stringify([d.tasks,d.quantities,d.tests,d.scopes]),before);
});
test('same work record linked to another task is edited once and read consistently', () => {
  const d = fixture(), r = saveWorkRecord(d,draft);
  linkWorkRecord(d,'B',r.custom_value_id); linkWorkRecord(d,'B',r.custom_value_id);
  saveWorkRecord(d,{...r,_taskId:'B',_deviceId:'D1',value:'1.5'});
  assert.equal(d.custom_fields.length,1);
  assert.equal(d.custom_definitions.length,1);
  assert.equal(workRecords(d,'A')[0].value,'1.5'); assert.equal(workRecords(d,'B')[0].value,'1.5');
  assert.equal(d.links.filter(l=>l.source_type==='tasks'&&l.source_id==='B'&&l.status==='有效').length,1);
});
test('quality record can belong to whole construction task without devices or scope', () => {
  const d = fixture(), r = saveWorkRecord(d,{_taskId:'B',work_kind:'检查与质量记录',label:'货架垂直度',value:'待整改',notes:'重新测量'});
  assert.equal(d.scopes.length,0); assert.equal(workRecordDevices(d,r).length,0); assert.equal(d.tasks[1].status,'未开始');
});
test('invalid work record leaves data unchanged and does not overwrite legacy custom fields', () => {
  const d = fixture(); d.custom_fields.push({custom_value_id:'OLD',entity_type:'devices',entity_id:'D1',field_key:'legacy',value:'原数据'});
  const before = JSON.stringify(d);
  for (const input of [{...draft,value:'abc'},{...draft,_deviceId:'gone'},{...draft,custom_value_id:'OLD'},{...draft,label:''}]) assert.throws(()=>saveWorkRecord(d,input));
  assert.equal(JSON.stringify(d),before);
});
test('changing record device retires old association and retains unrelated links', () => {
  const d = fixture(), r = saveWorkRecord(d,draft); d.links.push({link_id:'L0',source_type:'custom_fields',source_id:r.custom_value_id,target_type:'devices',target_id:'D1',relation:'影响',status:'有效'});
  saveWorkRecord(d,{...r,_taskId:'A',_deviceId:'D2',value:'2'});
  // Work association changes only; an unrelated impact relation remains traceable.
  assert.equal(d.links.find(l=>l.link_id==='L0').status,'有效');
  assert.equal(d.links.filter(l=>l.relation==='工作内容'&&l.source_type==='custom_fields'&&l.target_id==='D1'&&l.status==='有效').length,0);
  assert.equal(d.links.filter(l=>l.relation==='工作内容'&&l.source_type==='custom_fields'&&l.target_id==='D2'&&l.status==='有效').length,1);
  assert.deepEqual(workRecordDevices(d,r).map(v=>v.device_id),['D2']);
  assert.equal(validateLinks(d.links,{tasks:new Set(['A','B']),devices:new Set(['D1','D2']),custom_fields:new Set([r.custom_value_id])}),true);
});

test('quick network editing reuses a unique device endpoint and leaves ambiguous scope for the operator', () => {
  const d = fixture();
  d.tasks[0].work_content = '网络信息';
  const target = device => ({ source_type:'tasks',source_id:'A',target_type:'devices',target_id:device,relation:'任务对象',status:'有效' });
  d.links.push(target('D1'));
  const record = { record_id:'NET-1',device_id:'D1',record_kind:'设备网络',ip:'192.0.2.10',subnet:'255.255.255.0',gateway:'192.0.2.1' };
  d.systems.push(record);
  assert.equal(initialWorkKind(d,d.tasks[0]),'网络信息');
  assert.deepEqual(quickNetworkEntry(d,'A').draft,record);
  d.links.push(target('D2'));
  assert.equal(quickNetworkEntry(d,'A').draft,null);
  assert.deepEqual(quickNetworkEntry(d,'A','D1').draft,record);
  d.systems.push({...record,record_id:'NET-2',ip:'192.0.2.11'});
  assert.equal(quickNetworkEntry(d,'A','D1').draft,null);
  d.devices[1].network_policy = '入网由客户负责，可不记录';
  assert.equal(quickNetworkEntry(d,'A','D2').draft,null);
});

test('quick work draft preserves facts, and an edit to a shared record can retain its devices', () => {
  const d = fixture();
  const record = saveWorkRecord(d,draft);
  assert.equal(initialWorkKind(d,d.tasks[0]),'检查与质量记录');
  assert.deepEqual(quickWorkRecord(d,'A','检查与质量记录','D1'),{...record,_deviceId:'D1'});
  d.links.push({link_id:'SHARED',source_type:'custom_fields',source_id:record.custom_value_id,target_type:'devices',target_id:'D2',relation:'工作内容',status:'有效'});
  const facts = structuredClone({tasks:d.tasks,quantities:d.quantities});
  saveWorkRecord(d,{...record,_taskId:'A',_deviceId:'D1',_keepDeviceLinks:true,value:'1.5'});
  assert.deepEqual(workRecordDevices(d,record).map(row => row.device_id),['D1','D2']);
  assert.deepEqual({tasks:d.tasks,quantities:d.quantities},facts);
  saveWorkRecord(d,{...draft,label:'避障距离'});
  assert.equal(quickWorkRecord(d,'A','检查与质量记录','D1'),null);
});
