import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import readExcelFile from 'read-excel-file/node';
import { DEVICE_IMPORT_FIELDS, blankProject, previewDeviceImport, importDevices } from '../src/project-config.mjs';
import { deviceTemplateBytes, mapDeviceImportHeaders, isDeviceTemplateInstructions, DEVICE_TEMPLATE_FILENAME } from '../src/device-import-template.mjs';
import { FILLED_DEVICE_TEMPLATE_BASE64 } from './fixtures/device-template-filled.mjs';

const read = input => readExcelFile(input, { trim: false, parseNumber: value => value });
const filled = () => read(Buffer.from(FILLED_DEVICE_TEMPLATE_BASE64, 'base64'));

test('downloaded template uses real workbook headers and contains no importable devices', async () => {
  const sheets = await read(Buffer.from(deviceTemplateBytes()));
  assert.deepEqual(sheets.map(sheet => sheet.sheet), ['设备清单', '填写说明']);
  assert.deepEqual(sheets[0].data, [DEVICE_IMPORT_FIELDS.map(([, label]) => label)]);
  const mapping = mapDeviceImportHeaders(sheets[0].data);
  assert.deepEqual(Object.values(mapping), DEVICE_IMPORT_FIELDS.map((_, index) => String(index)));
  const project = blankProject();
  assert.throws(() => previewDeviceImport(project, sheets[0].data, mapping), /没有数据行|没有可导入的设备/);
  assert.deepEqual(project.devices, []);
});

test('standalone offline payload is byte-identical to the downloadable template file', async () => {
  const file = await fs.readFile(new URL(`../templates/${DEVICE_TEMPLATE_FILENAME}`, import.meta.url));
  assert.deepEqual(Buffer.from(deviceTemplateBytes()), file);
});

test('instruction sheet is identifiable and cannot be treated as a device list', async () => {
  const sheets = await read(Buffer.from(deviceTemplateBytes()));
  assert.equal(isDeviceTemplateInstructions(sheets[1].data), true);
  assert.equal(isDeviceTemplateInstructions(sheets[0].data), false);
  assert.throws(() => previewDeviceImport(blankProject(), sheets[1].data, mapDeviceImportHeaders(sheets[1].data)), /至少映射/);
});

test('typed XLSX reaches the actual device import preserving leading zeros, long IDs and numeric-looking text', async () => {
  const sheets = await filled(), rows = sheets[0].data, mapping = mapDeviceImportHeaders(rows);
  const project = blankProject();
  const preview = previewDeviceImport(project, rows, mapping);
  assert.equal(preview.length, 3);
  assert.equal(project.devices.length, 0, 'preview must not mutate the project');
  importDevices(project, rows, mapping);
  const [robot, conveyor, custom] = project.devices;
  assert.equal(robot.vehicle_no, '0001');
  assert.equal(robot.sn, '12345678901234567890');
  assert.equal(robot.material_code, '000000002');
  assert.equal(robot.factory_version, '0.8');
  assert.equal(robot.firmware_version, '1.0');
  assert.equal(robot.current_version, '2.0');
  assert.equal(conveyor.equipment_no, '0003');
  assert.equal(conveyor.sn, '007');
  assert.equal(conveyor.material_code, '1E3');
  assert.equal(conveyor.nameplate, undefined);
  assert.equal(conveyor.kind, '客户输送线');
  assert.equal(custom.sn, '000000007');
  assert.equal(custom.kind, '定制机器人');
  for (const key of ['scopes', 'tasks', 'quantities', 'links']) assert.deepEqual(project[key], [], 'device import must not create work or completion facts');
});

test('reimporting the real workbook requires update consent and preserves identity and user completion records', async () => {
  const rows = (await filled())[0].data, mapping = mapDeviceImportHeaders(rows), project = blankProject();
  importDevices(project, rows, mapping);
  const identity = project.devices[0].device_id;
  project.devices[0].notes = '用户既有备注';
  project.quantities.push({ execution_id: 'FACT-1', device_id: identity, confirmed: 1 });
  const updated = structuredClone(rows);
  updated[1][Number(mapping.notes)] = null;
  updated[1][Number(mapping.current_version)] = '2.1';
  const before = structuredClone(project);
  assert.throws(() => importDevices(project, updated, mapping), /允许更新/);
  assert.deepEqual(project, before);
  importDevices(project, updated, mapping, true);
  assert.equal(project.devices.length, 3);
  assert.equal(project.devices[0].device_id, identity);
  assert.equal(project.devices[0].notes, '用户既有备注');
  assert.equal(project.devices[0].current_version, '2.1');
  assert.deepEqual(project.quantities, before.quantities);
});

test('legacy original headings retain mapping compatibility alongside exact template headings', () => {
  const mapping = mapDeviceImportHeaders([['机器人编号', '设备编号', '类型', '铭牌型号', 'SN', 'MAC', '出厂嵌入式版本', '移动或固定设备', '批次']]);
  assert.equal(mapping.vehicle_no, '0');
  assert.equal(mapping.nameplate, '3');
  assert.equal(mapping.sn, '4');
  assert.equal(mapping.factory_version, '6');
  assert.equal(mapping.firmware_version, '');
  assert.equal(mapping.mobility, '7');
  assert.equal(mapping.implementation_batch, '8');
});

test('legacy embedded version header still maps to current firmware without overriding factory version', () => {
  const rows = [['设备编号', '出厂嵌入式版本', '嵌入式版本号'], ['QA-01', '0.8', '1.0']];
  const project = blankProject();
  importDevices(project, rows, mapDeviceImportHeaders(rows));
  assert.equal(project.devices[0].factory_version, '0.8');
  assert.equal(project.devices[0].firmware_version, '1.0');
});
