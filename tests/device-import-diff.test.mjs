import test from 'node:test';
import assert from 'node:assert/strict';
import {blankProject,importDevices,previewDeviceImport} from '../src/project-config.mjs';

const headings=['车号','出厂嵌入式版本','当前运行版本','当前嵌入式版本','备注'];
const mapping={vehicle_no:0,factory_version:1,current_version:2,firmware_version:3,notes:4};
function fixture() {
  const d=blankProject('设备导入差异');
  d.devices.push(
    {device_id:'D1',vehicle_no:'0001',kind:'AGV',nameplate:'Q1P',factory_version:'FW-0',current_version:'APP-2',firmware_version:'FW-2',notes:'既有备注'},
    {device_id:'D2',vehicle_no:'0002',kind:'AGV',nameplate:'Q1P',factory_version:'',notes:'第二台'},
  );
  d.quantities.push({record_id:'EXEC-1',device_id:'D1',quantity:1});
  return d;
}

test('preview shows the exact text fields to write, keeps blank cells untouched, and distinguishes unchanged rows',()=>{
  const d=fixture(), rows=[headings,['0001','','APP-3','FW-2',''],['0002','','','','第二台'],['0003','FW-1','','','新设备']];
  const preview=previewDeviceImport(d,rows,mapping);
  assert.deepEqual(preview.map(p=>p.operation),['更新','无变化','新增']);
  assert.equal(preview[0].existing_identity,'0001');
  assert.equal(preview[0].kind,'AGV');
  assert.deepEqual(preview[0].changes,[{key:'current_version',label:'当前运行版本',before:'APP-2',after:'APP-3',policy:null}]);
  assert.ok(preview[2].changes.some(c=>c.key==='factory_version'&&c.before===''&&c.after==='FW-1'&&c.policy===null));
  const before=structuredClone(d);
  importDevices(d,rows,mapping,{allowUpdates:true,expectedPreview:preview});
  assert.deepEqual(d.devices[0],{...before.devices[0],current_version:'APP-3'});
  assert.deepEqual(d.devices[1],before.devices[1]);
  assert.equal(d.devices[2].vehicle_no,'0003');
  assert.deepEqual(d.quantities,before.quantities);
});

test('replacing a non-empty factory version requires both confirmations; filling an empty version does not',()=>{
  const d=fixture(), rows=[headings,['0003','FW-new'],['0002','FW-first'],['0001','FW-corrected']];
  const preview=previewDeviceImport(d,rows,mapping), before=structuredClone(d);
  assert.equal(preview[1].changes[0].policy,null);
  assert.deepEqual(preview[2].changes,[{key:'factory_version',label:'出厂嵌入式版本',before:'FW-0',after:'FW-corrected',policy:'factory-correction'}]);
  assert.throws(()=>importDevices(d,rows,mapping,{allowFactoryCorrection:true,expectedPreview:preview}),/允许更新/);
  assert.deepEqual(d,before);
  assert.throws(()=>importDevices(d,rows,mapping,true),/单独确认更正/);
  assert.deepEqual(d,before);
  importDevices(d,rows,mapping,{allowUpdates:true,allowFactoryCorrection:true,expectedPreview:preview});
  assert.deepEqual(d.devices.map(r=>r.factory_version),['FW-corrected','FW-first','FW-new']);
  assert.equal(d.devices[0].device_id,'D1');
  assert.equal(d.devices[0].firmware_version,'FW-2');
});

test('blank backfill requires only ordinary update consent and exact no-ops need no confirmation',()=>{
  const d=fixture(), rows=[headings,['0002','FW-first']];
  importDevices(d,rows,mapping,true);
  assert.equal(d.devices[1].factory_version,'FW-first');
  const unchanged=structuredClone(d);
  assert.equal(importDevices(d,rows,mapping)[0].operation,'无变化');
  assert.deepEqual(d,unchanged);
});

test('upgrade-protected changes are visible before confirmation and block the entire mixed batch',()=>{
  const d=fixture(), rows=[headings,['0003','FW-new'],['0002','FW-first'],['0001','FW-corrected','APP-1','FW-1']];
  d.upgrades.push({device_id:'D1',record_id:'UP-1',result:'成功',after_version:'FW-2'});
  const preview=previewDeviceImport(d,rows,mapping), before=structuredClone(d);
  assert.deepEqual(preview[2].changes.filter(c=>c.policy==='upgrade-protected').map(c=>[c.key,c.before,c.after]),[
    ['firmware_version','FW-2','FW-1'],['current_version','APP-2','APP-1'],
  ]);
  assert.throws(()=>importDevices(d,rows,mapping,{allowUpdates:true,allowFactoryCorrection:true,expectedPreview:preview}),/升级流程维护/);
  assert.deepEqual(d,before);
  importDevices(d,[headings,['0001','FW-corrected','APP-2','FW-2']],mapping,{allowUpdates:true,allowFactoryCorrection:true});
  assert.deepEqual(d.upgrades,before.upgrades);
  assert.equal(d.devices[0].current_version,'APP-2');
});

test('a changed device value or upgrade guard invalidates the accepted preview before any batch write',()=>{
  const d=fixture(), rows=[headings,['0003','FW-new'],['0001','FW-corrected','APP-3']];
  const preview=previewDeviceImport(d,rows,mapping);
  d.devices[0].factory_version='FW-intervening';
  const before=structuredClone(d);
  const auth={allowUpdates:true,allowFactoryCorrection:true,expectedPreview:preview};
  assert.throws(()=>importDevices(d,rows,mapping,auth),{code:'DEVICE_IMPORT_PREVIEW_CHANGED'});
  assert.deepEqual(d,before);
  auth.expectedPreview=previewDeviceImport(d,rows,mapping);
  d.upgrades.push({device_id:'D1',result:'成功',after_version:'APP-2'});
  const guarded=structuredClone(d);
  assert.throws(()=>importDevices(d,rows,mapping,auth),{code:'DEVICE_IMPORT_PREVIEW_CHANGED'});
  assert.deepEqual(d,guarded);
});
