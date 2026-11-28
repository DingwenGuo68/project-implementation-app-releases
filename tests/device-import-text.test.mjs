import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDevicePaste } from '../src/device-import-text.mjs';
import { blankProject, importDevices } from '../src/project-config.mjs';

test('Excel cells pasted with tabs preserve equipment identifiers and quoted notes', () => {
  const rows = parseDevicePaste('\uFEFF设备编号\t设备类型\tSN序列号\t备注\r\n0003\t充电桩\t12345678901234567890\t"第一行,保留逗号\n第二行\t保留制表符"\r\n');
  assert.deepEqual(rows[0], ['设备编号','设备类型','SN序列号','备注']);
  const d = blankProject();
  importDevices(d, rows, { equipment_no:'0',kind:'1',sn:'2',notes:'3' });
  assert.equal(d.devices.length, 1);
  assert.equal(d.devices[0].equipment_no, '0003');
  assert.equal(d.devices[0].sn, '12345678901234567890');
  assert.equal(d.devices[0].notes, '第一行,保留逗号\n第二行\t保留制表符');
});

test('a tab in a CSV note cannot change the selected separator', () => {
  const rows = parseDevicePaste('设备编号,设备类型,备注\r\n1E3,输送线,"客户\t我方,一起测试"');
  assert.deepEqual(rows[1], ['1E3','输送线','客户\t我方,一起测试']);
  assert.throws(()=>parseDevicePaste('设备编号\t备注\n0001\t"未结束'), /引号不闭合/);
});
