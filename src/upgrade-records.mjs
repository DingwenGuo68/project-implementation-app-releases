import { createUpgrade, finishUpgrade, upgradeObjectVersion, versionField } from './linked-work.mjs';
import { projectDateTimeInput, projectDateTimeValue, projectBusinessDay } from './project-time.mjs';
import { matchDevicesByText } from './device-match.mjs';

const SYSTEM_KINDS = new Set(['系统软件', '服务组件']);
const HARDWARE_KINDS = new Set(['设备软件', '嵌入式程序']);
export const UPGRADE_ENVIRONMENTS = ['测试环境', '生产环境'];

export function upgradeScope(row) {
  if (row.device_id) return 'hardware';
  if (row.system_id) return 'system';
  if (SYSTEM_KINDS.has(row.kind)) return 'system';
  if (HARDWARE_KINDS.has(row.kind)) return 'hardware';
  return 'legacy';
}

function timestamp(value, data, label) {
  const stored = projectDateTimeValue(value, data);
  const local = projectDateTimeInput(stored, data);
  if (!local) throw Error(`请选择${label}，精确到分钟`);
  const date = local.slice(0, 10);
  if (date > projectBusinessDay(data)) throw Error(`${label}不能在未来`);
  return { stored, date };
}

function metadata(input) {
  return Object.fromEntries(['sequence', 'department', 'publisher', 'package', 'content', 'reason', 'notes']
    .map(key => [key, String(input[key] ?? '').trim()]));
}

export function createDetailedUpgrade(data, input) {
  const system = SYSTEM_KINDS.has(input.kind), hardware = HARDWARE_KINDS.has(input.kind);
  if (!system && !hardware) throw Error('请选择有效的硬件或系统升级类别');
  if (system && !UPGRADE_ENVIRONMENTS.includes(input.environment)) throw Error('系统升级请选择测试环境或生产环境');
  if (hardware && input.release_id) throw Error('硬件升级不区分环境，请单独登记硬件升级');
  const expected = system ? 'systems:' : 'devices:';
  if (!input.targets?.length || input.targets.some(key => !String(key).startsWith(expected)))
    throw Error(system ? '系统升级请选择系统对象' : '硬件升级请选择设备对象');
  const time = timestamp(input.registered_at, data, '登记时间');
  const fields = metadata(input);
  const staged = structuredClone(data);
  const rows = createUpgrade(staged, { ...input, ...fields, date: time.date,
    environment: system ? input.environment : undefined });
  const next = Math.max(0, ...data.upgrades.map(row => /^\d+$/.test(String(row.sequence || '')) ? Number(row.sequence) : 0)) + 1;
  rows.forEach((row, index) => {
    Object.assign(row, fields, { package: row.release_id ? row.package : fields.package,
      sequence: fields.sequence || String(next + index), registered_at: time.stored });
    if (system) {
      row.environment = input.environment;
      const object = staged.systems.find(item => item.record_id === row.system_id);
      row.before_version = upgradeObjectVersion(object, versionField('systems', row.kind), row.environment);
    } else delete row.environment;
  });
  // Existing linking and version rules run on a draft first, so one invalid
  // target or issue cannot leave a partially created batch behind.
  data.upgrades.push(...rows);
  data.links = staged.links;
  return rows;
}

export function finishDetailedUpgrade(data, id, input) {
  const time = timestamp(input.completed_at, data, '实际升级时间');
  const staged = structuredClone(data);
  const changed = finishUpgrade(staged, id, { ...input, date: time.date });
  changed.completed_at = time.stored;
  const row = data.upgrades.find(item => item.record_id === id);
  Object.assign(row, changed);
  const table = row.device_id ? 'devices' : 'systems';
  const key = row.device_id ? 'device_id' : 'record_id';
  const target = row.device_id || row.system_id;
  Object.assign(data[table].find(item => item[key] === target), staged[table].find(item => item[key] === target));
  return row;
}

export const BATCH_RESULTS = ['成功', '失败', '已回退', '本次未执行'];
export const pendingBatchRows = (data, batchId) =>
  batchId ? data.upgrades.filter(row => row.batch_id === batchId && (!row.result || row.result === '待执行')) : [];

// 按批次一次登记结果：未标例外的对象记为成功，版本默认等于目标版本；
// 例外逐台标出。“本次未执行”保留待执行。全部校验通过才写入。
export function finishUpgradeBatch(data, batchId, input) {
  const rows = pendingBatchRows(data, batchId);
  if (!rows.length) throw Error('本批次没有待登记结果的对象');
  const exceptions = input.exceptions || {};
  // 只复制会被修改的表，千台批次也只复制一次。
  const staged = { ...data, upgrades: structuredClone(data.upgrades), devices: structuredClone(data.devices), systems: structuredClone(data.systems) };
  const time = timestamp(input.completed_at, data, '实际升级时间');
  const counts = { 成功: 0, 失败: 0, 已回退: 0, 本次未执行: 0 };
  for (const row of rows) {
    const exception = exceptions[row.record_id] || {};
    const result = exception.result || '成功';
    if (!BATCH_RESULTS.includes(result)) throw Error(`${row.device_name}：请选择有效结果`);
    counts[result]++;
    if (result === '本次未执行') continue;
    const after_version = result === '失败' ? row.before_version || ''
      : result === '已回退' ? String(exception.after_version ?? row.before_version ?? '').trim()
      : String(exception.after_version || input.after_version || row.target_version || '').trim();
    try {
      const changed = finishUpgrade(staged, row.record_id, {
        result, after_version, date: time.date, performer: input.performer,
        notes: [input.notes, exception.notes].map(v => String(v || '').trim()).filter(Boolean).join('；'),
      });
      changed.completed_at = time.stored;
    } catch (error) {
      throw Error(`${row.device_name}：${error.message}`);
    }
  }
  if (counts.本次未执行 === rows.length) throw Error('请至少登记一个对象的实际结果');
  for (const table of ['upgrades', 'devices', 'systems']) data[table] = staged[table];
  return counts;
}

// 粘贴车号/设备编号/SN（逗号、顿号、空格或换行分隔），匹配本批次待登记对象。
export function matchBatchRows(rows, devices, text) {
  const inBatch = new Set(rows.map(row => row.device_id));
  const { ids, unknown } = matchDevicesByText(devices.filter(device => inBatch.has(device.device_id)), text);
  const hit = new Set(ids);
  return { ids: rows.filter(row => hit.has(row.device_id)).map(row => row.record_id), unknown };
}

export function saveUpgradeMetadata(data, id, input) {
  const row = data.upgrades.find(item => item.record_id === id);
  if (!row) throw Error('升级记录不存在');
  const fields = metadata(input);
  // A release owns its package identity. Editing this record cannot silently
  // change the shared package or the deployment/verification history.
  if (row.release_id) fields.package = row.package;
  Object.assign(row, fields);
  return row;
}

export function upgradeGroupKey(row) {
  if (upgradeScope(row) !== 'system' || !row.system_id || !row.package?.trim()) return `record:${row.record_id}`;
  return JSON.stringify(['system', row.system_id, row.release_id || '', row.kind || '', row.package, row.target_version || '']);
}

function latest(rows) {
  return rows.reduce((chosen, row) => {
    const a = Date.parse(chosen?.completed_at || chosen?.registered_at || chosen?.date || '') || 0;
    const b = Date.parse(row.completed_at || row.registered_at || row.date || '') || 0;
    return !chosen || b >= a ? row : chosen;
  }, null);
}

export function upgradeGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = upgradeGroupKey(row);
    if (!groups.has(key)) groups.set(key, { id: key, scope: upgradeScope(row), rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()].map(group => ({ ...group, row: latest(group.rows),
    environments: Object.fromEntries(UPGRADE_ENVIRONMENTS.map(environment => [environment,
      latest(group.rows.filter(row => row.environment === environment))])),
    unknownEnvironment: group.scope === 'system' && group.rows.some(row => !UPGRADE_ENVIRONMENTS.includes(row.environment)),
  }));
}

// 硬件升级列表按批次汇总一行；无批次的旧记录仍单独一行。
export function hardwareBatchGroups(groups) {
  const merged = new Map();
  for (const group of groups) {
    const key = group.scope === 'hardware' && group.row.batch_id ? 'batch:' + group.row.batch_id : group.id;
    if (!merged.has(key)) merged.set(key, { ...group, id: key, rows: [] });
    merged.get(key).rows.push(...group.rows);
  }
  return [...merged.values()].map(group => {
    const counts = {};
    for (const row of group.rows) counts[row.result || '待核对'] = (counts[row.result || '待核对'] || 0) + 1;
    return { ...group, row: latest(group.rows), counts,
      versions: [...new Set(group.rows.filter(row => row.result === '成功').map(row => row.after_version))] };
  });
}

export { matchDevicesByText };

export function upgradeHistory(data, row) {
  const key = upgradeGroupKey(row);
  return data.upgrades.filter(item => upgradeGroupKey(item) === key);
}

export function upgradeEnvironmentState(row) {
  if (!row) return { label: '未登记', time: '', result: '', updated: false };
  const labels = { 成功: '更新成功', 失败: '升级失败', 已回退: '已回退', 待执行: '待执行' };
  const terminal = ['成功', '失败', '已回退'].includes(row.result);
  return { label: labels[row.result] || '历史结果待核对', result: row.result || '', updated: row.result === '成功',
    time: terminal ? row.completed_at || row.date || '' : '' };
}
