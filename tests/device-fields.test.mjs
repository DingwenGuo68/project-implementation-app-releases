import test from 'node:test';
import assert from 'node:assert/strict';
import {saveDevice, isRobotDevice, deviceModelLabel, deviceScopes, scopeDevices} from '../src/hardware.mjs';
import {importDevices} from '../src/project-config.mjs';

const fixture = () => ({devices:[], scopes:[
  {scope_id:'G-ROBOT',name:'一期机器人',kind:'设备范围',hardware_category:'机器人'},
  {scope_id:'G-FIXED',name:'客户现场设备',kind:'设备范围',hardware_category:'外部设备'},
  {scope_id:'G-RACK',name:'A区货架',kind:'施工范围',hardware_category:'货架施工'},
], links:[], tasks:[{task_id:'TASK',status:'已完成',actual_finish:'2026-09-28',scope_id:'G-FIXED'}], quantities:[{record_id:'DONE',task_id:'TASK',quantity:1}], tests:[], upgrades:[]});

test('non-robot equipment saves without a model and does not create groups, tasks or progress', () => {
  const d=fixture();
  const before=structuredClone({scopes:d.scopes,tasks:d.tasks,quantities:d.quantities});
  const device=saveDevice(d,{kind:'充电桩',equipment_no:'CHG-01',mobility:'固定设备',_scopeIds:[]});
  assert.equal(device.nameplate,undefined);
  assert.equal(deviceModelLabel(device,d),'设备型号（选填）');
  assert.deepEqual(deviceScopes(d,device),[]);
  assert.equal(d.links.length,0);
  assert.deepEqual({scopes:d.scopes,tasks:d.tasks,quantities:d.quantities},before);
  assert.equal('_scopeIds' in device,false);
});

test('robot nameplate follows actual type, not organizational group membership', () => {
  const d=fixture();
  assert.equal(isRobotDevice({kind:'AGV'},d),true);
  assert.equal(isRobotDevice({kind:'客户输送线'},d),false);
  assert.throws(()=>saveDevice(d,{kind:'AGV',vehicle_no:'0001',mobility:'移动设备',_scopeIds:[]}),/机器人请填写铭牌型号/);
  assert.throws(()=>saveDevice(d,{kind:'新车型机器人',equipment_no:'R-01',mobility:'移动设备',_scopeIds:['G-ROBOT']}),/机器人请填写铭牌型号/);
  const charger=saveDevice(d,{kind:'充电桩',equipment_no:'CHG-ROBOT-GROUP',mobility:'固定设备',_scopeIds:['G-ROBOT']});
  assert.equal(deviceModelLabel(charger,d),'设备型号（选填）');
  const device=saveDevice(d,{kind:'新车型机器人',nameplate:'Q3-CUSTOM',equipment_no:'R-01',mobility:'移动设备',installed_location:'错误固定位置',_scopeIds:['G-ROBOT']});
  assert.equal(deviceModelLabel(device,d),'铭牌型号');
  assert.equal(device.installed_location,'');
});

test('a device joins multiple named hardware groups through shared relations without assigning a primary ID', () => {
  const d=fixture();
  d.scopes.push({scope_id:'G-BATCH',name:'二期到货',kind:'设备范围',hardware_category:'实施批次'});
  const before=structuredClone({tasks:d.tasks,quantities:d.quantities});
  const device=saveDevice(d,{kind:'输送线',equipment_no:'CONV-01',mobility:'固定设备',_scopeIds:['G-FIXED','G-BATCH','G-FIXED']});
  assert.equal(device.scope_id,undefined);
  assert.equal(d.links.length,2);
  assert.deepEqual(deviceScopes(d,device).map(s=>s.name),['客户现场设备','二期到货']);
  assert.equal(scopeDevices(d,'G-BATCH')[0].device_id,device.device_id);
  saveDevice(d,{...device,_scopeIds:['G-FIXED','G-BATCH']});
  assert.equal(d.links.length,2);
  assert.deepEqual({tasks:d.tasks,quantities:d.quantities},before);
});

test('legacy primary group is displayed and can be removed while membership and execution history remain traceable', () => {
  const d=fixture();
  d.devices.push({device_id:'OLD',kind:'输送线',equipment_no:'CONV-OLD',mobility:'固定设备',scope_id:'G-FIXED',notes:'保留历史资料'});
  assert.deepEqual(deviceScopes(d,d.devices[0]).map(s=>s.scope_id),['G-FIXED']);
  saveDevice(d,{...d.devices[0],_scopeIds:['G-FIXED']});
  assert.equal(d.devices[0].scope_id,'G-FIXED');
  const originalFacts=structuredClone({tasks:d.tasks,quantities:d.quantities});
  saveDevice(d,{...d.devices[0],_scopeIds:[]});
  assert.equal(d.devices[0].scope_id,null);
  assert.deepEqual(deviceScopes(d,d.devices[0]),[]);
  assert.equal(d.links[0].status,'已解除');
  assert.ok(d.links[0].release_basis);
  assert.equal(d.devices[0].notes,'保留历史资料');
  assert.deepEqual({tasks:d.tasks,quantities:d.quantities},originalFacts);
});

test('editing a device does not remove archived group history and invalid grouping fails before mutation', () => {
  const d=fixture();
  d.scopes.push({scope_id:'G-OLD',name:'停用分组',kind:'设备范围',hardware_category:'外部设备',active:false});
  d.devices.push({device_id:'OLD',kind:'输送线',equipment_no:'OLD-CONV',mobility:'固定设备',scope_id:'G-OLD'});
  saveDevice(d,{...d.devices[0],notes:'更新备注',_scopeIds:[]});
  assert.equal(d.devices[0].scope_id,'G-OLD');
  const before=structuredClone(d);
  assert.throws(()=>saveDevice(d,{kind:'输送线',equipment_no:'NEW',mobility:'固定设备',_scopeIds:['G-RACK']}),/施工范围不进入设备台账/);
  assert.deepEqual(d,before);
});

test('equipment import accepts missing optional model without inventing task or group memberships', () => {
  const d=fixture();
  importDevices(d,[['设备编号','类型','移动或固定'],['CHG-01','充电桩','固定设备']],{equipment_no:0,kind:1,mobility:2});
  assert.equal(d.devices.length,1);
  assert.equal(d.devices[0].nameplate,undefined);
  assert.equal(d.links.length,0);
  assert.equal(d.tasks.length,1);
});

test('manual device entry rejects duplicate text identities before changing devices or groups', () => {
  for (const key of ['vehicle_no', 'equipment_no', 'sn']) {
    const d=fixture();
    saveDevice(d,{kind:'输送线',[key]:' 0001 ',mobility:'固定设备',_scopeIds:['G-FIXED']});
    assert.equal(d.devices[0][key],'0001');
    const before=structuredClone(d);
    assert.throws(()=>saveDevice(d,{kind:'充电桩',[key]:'0001 ',mobility:'固定设备',_scopeIds:['G-ROBOT']}),/重复/);
    assert.deepEqual(d,before);
  }
});

test('device identity comparison ignores blank values and keeps text identities and namespaces distinct', () => {
  const d=fixture();
  saveDevice(d,{kind:'输送线',equipment_no:'0001',sn:' ',mobility:'固定设备',_scopeIds:[]});
  saveDevice(d,{kind:'输送线',equipment_no:'1',sn:'',mobility:'固定设备',_scopeIds:[]});
  saveDevice(d,{kind:'输送线',equipment_no:'1E3',sn:'12345678901234567890',mobility:'固定设备',_scopeIds:[]});
  saveDevice(d,{kind:'输送线',vehicle_no:'0001',mobility:'固定设备',_scopeIds:[]});
  assert.deepEqual(d.devices.map(v=>v.equipment_no),['0001','1','1E3',undefined]);
  assert.equal(d.devices[2].sn,'12345678901234567890');
  assert.equal(d.devices[0].sn,'');
  const before=structuredClone(d);
  assert.throws(()=>saveDevice(d,{kind:'输送线',equipment_no:' ',vehicle_no:'\t',sn:' ',mobility:'固定设备',_scopeIds:[]}),/至少提供/);
  assert.deepEqual(d,before);
});

test('editing retains device ID and own identities, but cannot take another device identity', () => {
  const d=fixture();
  const first=saveDevice(d,{kind:'输送线',equipment_no:'CONV-01',sn:'000003',mobility:'固定设备',_scopeIds:['G-FIXED']});
  saveDevice(d,{kind:'充电桩',equipment_no:'CHG-01',sn:'000004',mobility:'固定设备',_scopeIds:[]});
  const updated=saveDevice(d,{...first,equipment_no:' CONV-01 ',notes:'更新设备资料',_scopeIds:['G-FIXED','G-ROBOT']});
  assert.equal(updated.device_id,first.device_id);
  assert.equal(updated.equipment_no,'CONV-01');
  assert.equal(d.devices.length,2);
  const before=structuredClone(d);
  assert.throws(()=>saveDevice(d,{...updated,sn:' 000004 ',_scopeIds:[]}),/SN序列号重复/);
  assert.deepEqual(d,before);
  assert.equal(d.devices[0].notes,'更新设备资料');
});
