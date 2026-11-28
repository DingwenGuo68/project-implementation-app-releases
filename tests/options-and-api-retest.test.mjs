import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo, schema } from '../src/data.mjs';
import { optionTypes, optionGroups, projectChoices, bindings, changeChoice } from '../src/project-options.mjs';
import { referenceInputs, runSnapshot, validateRunSteps } from '../src/uat-evidence.mjs';

test('every managed project option has a directory and a usable field or template',()=>{
  assert.deepEqual(Object.values(optionGroups).flat().sort(),Object.keys(optionTypes).sort());
  for(const key of Object.keys(optionTypes)){
    const d=makeDemo();
    for(const [table,field] of bindings(key)){
      assert(schema.tables.find(t=>t.key===table).fields.some(f=>f.key===field),key);
    }
    changeChoice(d,key,'add','','项目样例');
    assert(projectChoices(d,key).includes('项目样例'));
    changeChoice(d,key,'disable','项目样例');
    assert(!projectChoices(d,key).includes('项目样例'));
    assert(projectChoices(d,key,'项目样例').includes('项目样例'));
    assert(!projectChoices(makeDemo(),key).includes('项目样例'));
  }
});
test('scope and device type rename together and measured units stay historical',()=>{
  const d=makeDemo(); d.scopes.push({device_kind:'新输送机'}); d.devices.push({kind:'新输送机'});
  changeChoice(d,'deviceKinds','rename','新输送机','输送机A');
  assert.equal(d.devices.at(-1).kind,d.scopes.at(-1).device_kind);
  d.materials.push({unit:'箱'});assert.throws(()=>changeChoice(d,'materialUnits','rename','箱','件数'),/已有物料数量/);
});
test('round input reuse never transfers observed results and only fills blanks',()=>{
  const s={id:'1',activity:'调用补车接口',stepType:'接口调用',endpoint:'/test',sample:'模板'};
  const failed={...s,actualEndpoint:'/uat',request:'请求',response:'失败',observed:'没有到站'};
  const draft=referenceInputs(s,failed,{request:'已编辑'});
  assert.deepEqual(draft,{actualEndpoint:'/uat',request:'已编辑'});
  assert.throws(()=>validateRunSteps([s]),/实际接口地址/);
  assert.throws(()=>validateRunSteps([{...s,...draft}]),/响应报文/);
  assert.throws(()=>validateRunSteps([{...s,...draft,noResponse:true}]),/现场观察/);
  validateRunSteps([{...s,...draft,noResponse:true,observed:'等待超时'}]);
  validateRunSteps([{...s,actualEndpoint:'/uat',noRequest:true,response:'[]'}]);
  validateRunSteps([{activity:'核对货架'}]);
  const saved=runSnapshot({uat_steps:[s]},{'1':{...draft,response:'通过'}});
  assert.equal(failed.response,'失败'); assert.equal(saved[0].response,'通过');
  assert.equal(referenceInputs(s,{...s,request:'旧请求'}).actualEndpoint,'');
});
