import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { DEVICE_IMPORT_FIELDS } from '../src/project-config.mjs';

// Authoring only: the artifact runtime is provided by Codex, never shipped to the App.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtimeDirectory = path.join(root, 'tmp/device-template-runtime');
const artifactModules = process.env.CODEX_ARTIFACT_NODE_MODULES || path.join(process.env.USERPROFILE, '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
await fs.mkdir(runtimeDirectory, { recursive: true });
try { await fs.access(path.join(runtimeDirectory, 'node_modules')); }
catch { await fs.symlink(artifactModules, path.join(runtimeDirectory, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir'); }
const requireArtifact = createRequire(pathToFileURL(path.join(runtimeDirectory, 'entry.mjs')));
const { Workbook, SpreadsheetFile } = await import(pathToFileURL(requireArtifact.resolve('@oai/artifact-tool')));
const workbook = Workbook.create();
const devices = workbook.worksheets.add('设备清单');
const instructions = workbook.worksheets.add('填写说明');
devices.showGridLines = false;
instructions.showGridLines = false;
devices.tabColor = '#F16C61';
instructions.tabColor = '#A9B5C5';

devices.getRange('A1:N1').values = [DEVICE_IMPORT_FIELDS.map(([, label]) => label)];
devices.getRange('A1:N1001').format.font = { name: 'Arial', size: 11, color: '#203451' };
devices.getRange('A1:N1').format = {
  fill: '#203451', font: { name: 'Arial', size: 11, bold: true, color: '#FFFFFF' },
  rowHeight: 36, horizontalAlignment: 'center', verticalAlignment: 'center', wrapText: true,
  borders: { insideVertical: { style: 'thin', color: '#FFFFFF' } },
};
devices.getRange('A2:N1001').format.numberFormat = '@';
devices.getRange('A2:N1001').format.rowHeight = 24;
devices.getRange('A2:N21').format.fill = '#FFF7E8';
for (const [i, width] of [19, 22, 20, 31, 28, 24, 22, 25, 24, 25, 20, 22, 38, 24].entries()) {
  devices.getRangeByIndexes(0, i, 1001, 1).format.columnWidth = width;
}
devices.getRange('K2:K1001').dataValidation = { rule: { type: 'list', values: ['移动设备', '固定设备'] } };
devices.freezePanes.freezeRows(1);
devices.freezePanes.freezeColumns(2);
devices.tables.add('A1:N2', true, 'DeviceImportList');

const descriptions = {
  vehicle_no: '机器人车号。车号、设备编号、SN 序列号至少填写一项。按文本保存，保留前导零。',
  equipment_no: '其他设备的唯一编号。至少填写车号、设备编号或 SN 序列号之一。按文本保存。',
  kind: '填写项目中的实际设备类型，可以自定义，例如 AGV、输送线、充电桩。',
  nameplate: '机器人填写铭牌型号，其他设备型号选填。导入不完整清单后，也可在设备资料中补全。',
  sn: '设备序列号。按文本保存，避免长编号被舍入。至少填写车号、设备编号或 SN 之一。',
  mac: '选填。沿用设备台账 MAC 地址；网络用途、IP、掩码、网关在网络配置中维护。',
  material_code: '选填。沿用原设备清单物料代码，按文本保存。',
  software_identifier: '选填。机器人软件标识符，其他设备可留空。',
  firmware_version: '选填。设备实际使用的嵌入式版本。有升级历史时，通过升级流程维护。',
  current_version: '选填。实际当前运行版本。有升级历史的设备应通过升级流程维护版本。',
  mobility: '选填。仅填写“移动设备”或“固定设备”，可从下拉列表选择。',
  implementation_batch: '选填。填写项目实际实施批次。导入不会自动创建硬件分组或任务。',
  notes: '选填。补充设备信息。',
  factory_version: '选填。设备出厂时的嵌入式版本。',
};
const guide = [
  ['填写说明（非设备清单，不可导入）', ''],
  ['填写位置', '请只在第一张“设备清单”中填写实际设备，从第 2 行开始。不要将此说明页作为数据导入。'],
  ['空白模板', '设备清单没有演示设备或占位身份。请先填写实际设备，再导入 App。'],
  ['身份与文本格式', '车号、设备编号、SN 序列号至少一项。数据区预设文本格式，请勿改为数字格式。'],
  ['更新已有设备', '按车号、设备编号或 SN 匹配。先检查预览，再勾选允许更新。空白字段不会清除旧值。'],
  ['录入方式', '批量填写模板后导入，或在 App 中“手动添加一台设备”。网络入网要求与计划任务另行关联。'],
  ['编号示例说明', '“0001”“12345678901234567890”仅用于说明文本编号，不是实际设备数据。'],
  ['', ''],
  ['字段说明', '填写要求'],
  ...DEVICE_IMPORT_FIELDS.map(([key, label]) => [label, descriptions[key]]),
];
instructions.getRange(`A1:B${guide.length}`).values = guide;
instructions.getRange(`A1:B${guide.length}`).format = {
  font: { name: 'Arial', size: 11, color: '#203451' },
  verticalAlignment: 'center', rowHeight: 42, wrapText: true,
};
instructions.getRange('A1').format.font = { name: 'Arial', size: 15, bold: true, color: '#203451' };
instructions.getRange(`A1:A${guide.length}`).format.columnWidth = 35;
instructions.getRange(`B1:B${guide.length}`).format.columnWidth = 90;
instructions.getRange('A9:B9').format = { fill: '#203451', font: { name: 'Arial', size: 11, bold: true, color: '#FFFFFF' }, rowHeight: 30 };
instructions.getRange('A2:A7').format.font.bold = true;
workbook.recalculate();

console.log((await workbook.inspect({ kind: 'table', range: '设备清单!A1:N3', include: 'values,formulas', tableMaxRows: 3, tableMaxCols: 14, maxChars: 2500 })).ndjson);
console.log((await workbook.inspect({ kind: 'match', searchTerm: '#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!', options: { useRegex: true, maxResults: 10 }, maxChars: 1200 })).ndjson);

const previewDir = path.join(root, 'tmp/device-template-preview');
const templateDir = path.join(root, 'templates');
await fs.mkdir(previewDir, { recursive: true });
await fs.mkdir(templateDir, { recursive: true });
for (const [sheetName, range, name] of [['设备清单', 'A1:N8', '设备清单.png'], ['填写说明', `A1:B${guide.length}`, '填写说明.png']]) {
  const preview = await workbook.render({ sheetName, range, scale: 1.5, format: 'png' });
  await fs.writeFile(path.join(previewDir, name), new Uint8Array(await preview.arrayBuffer()));
}
const bytes = await SpreadsheetFile.exportXlsx(workbook);
const filename = '设备清单导入模板.xlsx';
await bytes.save(path.join(templateDir, filename));
await fs.rm(path.join(templateDir, `${filename}.inspect.ndjson`), { force: true });
const base64 = (await fs.readFile(path.join(templateDir, filename))).toString('base64');
// A generated local payload makes the standalone file:// build work without fetching assets.
await fs.writeFile(path.join(root, 'src/device-import-template-payload.mjs'), `// Generated from templates/${filename}.\nexport const DEVICE_TEMPLATE_BASE64 = '${base64}';\n`, 'utf8');
// A disposable, genuinely typed XLSX fixture exercises the real reader and import path.
// It is never offered for download and never seeds a project.
devices.getRange('A2:N4').values = [
  ['0001', '', 'AGV', 'Q1P', '12345678901234567890', '00:01:02:03:04:05', '000000002', '001', '1.0', '2.0', '移动设备', '一期', '测试机器人', '0.8'],
  ['', '0003', '客户输送线', '', '007', '', '1E3', '', '', '', '固定设备', '二期', '无型号固定设备', ''],
  ['', '', '定制机器人', '新车型-X', '000000007', '', '', '', '', '', '移动设备', '', '仅 SN 作为身份', ''],
];
workbook.recalculate();
const fixture = await SpreadsheetFile.exportXlsx(workbook);
const fixturePath = path.join(previewDir, 'fixture.xlsx');
await fixture.save(fixturePath);
const fixtureBase64 = (await fs.readFile(fixturePath)).toString('base64');
await fs.mkdir(path.join(root, 'tests/fixtures'), { recursive: true });
await fs.writeFile(path.join(root, 'tests/fixtures/device-template-filled.mjs'), `// Disposable XLSX fixture authored with @oai/artifact-tool. Never an App seed.\nexport const FILLED_DEVICE_TEMPLATE_BASE64 = '${fixtureBase64}';\n`, 'utf8');
console.log(JSON.stringify({ author: '@oai/artifact-tool', file: path.join(templateDir, filename), bytes: Buffer.from(base64, 'base64').length, previews: previewDir }));
