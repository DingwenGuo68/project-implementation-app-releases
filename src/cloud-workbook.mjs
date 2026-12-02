// Mapping between the app's project data and the cloud Excel workbook.
// Pure functions: no file I/O. A writer turns `projectToWorkbook` into .xlsx; a reader feeds
// cell values back through `workbookToProject`. Round-trips are lossless:
// - columns come from schema.json plus the fields the app added since v0.6.0;
// - any other field of a record goes into the row's `extra_json` column;
// - text longer than an Excel cell allows is split into the 99长文本分片 sheet;
// - top-level settings that are not record lists go into the SYS sheet.
import { schema } from './data.mjs';

export const WORKBOOK_VERSION = 'cloud-workbook.v1';
export const APP_VERSION = '0.4.84';
export const CELL_TEXT_LIMIT = 30000; // Excel allows 32,767 characters per cell; keep a margin.
export const HEADER_ROWS = 3; // 1 中文名称, 2 字段键, 3 填写说明; data starts on row 4.
export const EXTRA = 'extra_json';
export const CHUNK_SHEET = '99长文本分片';
export const SYS_SHEET = 'SYS系统设置';
export const GUIDE_SHEET = '00说明';
// Local state that never goes into the cloud file (connection link, last-sync fingerprints).
export const LOCAL_ONLY_KEYS = new Set(['cloud']);
const CHUNK_PREFIX = '@chunk:';
const JSON_PREFIX = '@json:'; // an object or list found in a column not declared as JSON

// Fields the app writes that schema.json (v0.6.0 physical structure) does not list.
const ADDED_FIELDS = {
  tasks: [['sort_order', '同级排序', 'number'], ['hierarchy_group', '模板层级分组', 'text']],
  quantities: [['environment', '执行环境', 'text']],
  tests: [['environment', '测试环境', 'text']],
  issues: [['source_file', '来源文件', 'text'], ['source_reference', '来源位置', 'text']],
  deliveries: [['receiver_id', '收货人ID', 'text']],
  daily_records: [['notes', '备注（旧字段）', 'text']],
};

// Collections the app keeps that have no sheet in the v0.6.0 structure.
const NEW_TABLES = [
  { key: 'modules', sheet: '31项目模块', id_key: 'module_id', fields: [
    ['module_id', '模块ID', 'text'], ['capability', '能力', 'text'], ['name', '模块名称', 'text'], ['active', '是否启用', 'boolean'],
    ['order', '排序', 'number'], ['task_ids', '关联任务ID', 'json'], ['scope_ids', '关联范围ID', 'json']] },
  { key: 'network_profiles', sheet: '32网段配置', id_key: 'id', fields: [
    ['id', '网段ID', 'text'], ['name', '网段名称', 'text'], ['start_ip', '起始IP', 'text'], ['end_ip', '结束IP', 'text'],
    ['subnet', '子网掩码', 'text'], ['gateway', '网关', 'text']] },
  { key: 'releases', sheet: '33发布记录', id_key: 'id', fields: [
    ['id', '发布ID', 'text'], ['name', '发布名称', 'text'], ['package', '发布包编号或链接', 'text'], ['date', '发布日期', 'date']] },
  { key: 'issue_updates', sheet: '34问题处理记录', id_key: 'id', fields: [
    ['id', '处理记录ID', 'text'], ['issue_id', '问题ID', 'text'], ['date', '处理日期', 'date'], ['member_id', '登记人ID', 'text'],
    ['author', '登记人', 'text'], ['note', '处理结果', 'text'], ['next_action', '下一动作', 'text'], ['owner_id', '行动负责人ID', 'text'],
    ['owner', '行动负责人', 'text'], ['follow_up', '跟进日期', 'date'], ['evidence', '处理依据', 'text'], ['status_after', '登记后状态', 'text']] },
  { key: 'baseline', sheet: '35当前比较基线', id_key: 'task_id', fields: [
    ['task_id', '任务ID', 'text'], ['planned_start', '基线开始', 'date'], ['planned_finish', '基线完成', 'date']] },
  { key: 'custom_definitions', sheet: '36扩展字段定义', id_key: 'key', fields: [
    ['key', '字段键', 'text'], ['label', '字段名称', 'text'], ['entity_type', '适用对象', 'text'], ['value_type', '值类型', 'text'],
    ['unit', '单位', 'text'], ['enabled', '启用', 'boolean'], ['required', '必填', 'boolean'], ['definition_version', '定义版本', 'number'],
    ['work_kind', '工作类型', 'text']] },
];

// The app keeps its own shapes in these two collections, different from the v0.6.0 design of
// 23日报快照 and 28保存与变更记录. They get their own sheets so neither meaning is overwritten.
const APP_SHAPED = [
  { key: 'journal', sheet: '37操作动态', id_key: 'id', fields: [
    ['id', '动态ID', 'text'], ['time', '时间', 'text'], ['text', '内容', 'text'], ['user', '操作者', 'text'],
    ['task_id', '任务ID', 'text'], ['issue_id', '问题ID', 'text']] },
  { key: 'reports', sheet: '38归档日报', id_key: 'id', fields: [
    ['id', '日报ID', 'text'], ['date', '业务日期', 'date'], ['revision', '修订版本', 'number'], ['reason', '归档说明', 'text'],
    ['size', '快照大小', 'number'], ['payload', '数字快照', 'json'], ['confirmedTasks', '当日确认完成', 'json'],
    ['taskLabels', '任务名称快照', 'json'], ['dailyPlanComparison', '日计划对比', 'json'], ['dailyNextWork', '后续安排', 'json'],
    ['dailyIssues', '问题快照', 'json']] },
];
const APP_SHAPED_KEYS = new Set(APP_SHAPED.map(t => t.key));
const field = ([key, label, type]) => ({ key, label, type, added: true });

export function workbookTables() {
  const base = schema.tables.filter(t => !APP_SHAPED_KEYS.has(t.key)).map(t => ({
    key: t.key, sheet: t.sheet, id_key: t.id_key,
    fields: [...t.fields.map(f => ({ key: f.key, label: f.label, type: f.type, required: !!f.required, options: f.options || null, note: f.note || '' })),
      ...(ADDED_FIELDS[t.key] || []).filter(([k]) => !t.fields.some(f => f.key === k)).map(field)],
  }));
  const extra = [...NEW_TABLES, ...APP_SHAPED].map(t => ({ ...t, fields: t.fields.map(field), added: true }));
  return [...base, ...extra].map(t => ({ ...t, fields: [...t.fields, { key: EXTRA, label: '其他字段（JSON）', type: 'json', system: true }] }));
}

const isList = v => Array.isArray(v) && v.every(r => r && typeof r === 'object' && !Array.isArray(r));
const blank = v => v === undefined || v === null || v === '';

function encode(value, type) {
  if (blank(value)) return null;
  if (type === 'json') return JSON.stringify(value);
  if (typeof value === 'object') return JSON_PREFIX + JSON.stringify(value);
  return value;
}

// Splits long cell text into chunk rows; returns the cell value to store.
function chunked(value, ref, chunks) {
  if (typeof value !== 'string' || value.length <= CELL_TEXT_LIMIT) return value;
  const parts = Math.ceil(value.length / CELL_TEXT_LIMIT);
  for (let i = 0; i < parts; i++) chunks.push([ref, i + 1, parts, value.slice(i * CELL_TEXT_LIMIT, (i + 1) * CELL_TEXT_LIMIT)]);
  return CHUNK_PREFIX + ref;
}

function headerNote(f) {
  if (f.system) return '自动：其余字段，勿手改';
  const bits = [];
  if (f.required) bits.push('必填');
  if (f.type === 'json') bits.push('JSON');
  if (f.type === 'date') bits.push('日期 YYYY-MM-DD');
  if (f.type === 'boolean') bits.push('TRUE/FALSE');
  if (f.options?.length) bits.push('可选：' + f.options.join(' / '));
  if (f.added) bits.push('v0.4.69 新增');
  return bits.join('；');
}

// Returns { version, sheets: [{ name, kind, header: [labels, keys, notes], rows: [[...]] }] }.
export function projectToWorkbook(data, { generatedAt = '' } = {}) {
  const tables = workbookTables();
  const chunks = [];
  const sheets = [];
  const used = new Set();
  for (const t of tables) {
    const known = new Set(t.fields.map(f => f.key));
    const source = t.key === 'project' ? (data.project ? [data.project] : []) : (data[t.key] || []);
    used.add(t.key);
    const rows = source.map((record, index) => {
      const extras = Object.fromEntries(Object.entries(record).filter(([k, v]) => !known.has(k) && v !== undefined));
      return t.fields.map(f => {
        const raw = f.key === EXTRA ? (Object.keys(extras).length ? extras : null) : record[f.key];
        const id = record[t.id_key] ?? `row${index + 1}`;
        return chunked(encode(raw, f.type), `${t.key}/${id}/${f.key}`, chunks);
      });
    });
    sheets.push({ name: t.sheet, kind: 'table', table: t.key, id_key: t.id_key,
      header: [t.fields.map(f => f.label), t.fields.map(f => f.key), t.fields.map(headerNote)], types: t.fields.map(f => f.type), rows });
  }
  const sys = [['workbook_version', WORKBOOK_VERSION, 'text'], ['app_version', APP_VERSION, 'text'], ['generated_at', generatedAt, 'text']];
  for (const [key, value] of Object.entries(data)) {
    if (used.has(key) || LOCAL_ONLY_KEYS.has(key) || value === undefined) continue;
    if (isList(value) && value.length) throw Error(`集合 ${key} 没有对应工作表，请先在 cloud-workbook.mjs 中定义`);
    const type = typeof value === 'object' && value !== null ? 'json' : typeof value;
    sys.push([key, chunked(encode(value, type), `SYS/${key}`, chunks), type]);
  }
  sheets.push({ name: SYS_SHEET, kind: 'sys', header: [['设置键', '值', '值类型'], ['key', 'value', 'type'], ['', '', 'json / string / number / boolean']], rows: sys });
  sheets.push({ name: CHUNK_SHEET, kind: 'chunks', header: [['引用', '序号', '总片数', '内容'], ['ref', 'seq', 'parts', 'text'], ['表/记录ID/字段', '', '', '超过单元格上限的长文本按顺序拼接']], rows: chunks });
  return { version: WORKBOOK_VERSION, sheets };
}

// Cells typed directly into the cloud Excel (measured in the editor, 2026-12-01):
//  - in a text-formatted cell a value comes back exactly as typed: 2026/12/3, 2026年12月3日, " P2 ";
//  - in a General cell (rows below the area the App formatted) a date comes back as a serial day
//    number (2026/12/3 → 46359, with a fraction for a time) and digits as a number.
// Values are brought to the App's own form here, so they compare, validate and display like
// values entered in the App: dates YYYY-MM-DD, times YYYY-MM-DD HH:mm, text trimmed.
const pad = n => String(n).padStart(2, '0');
const DATE_TEXT = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const FULL_WIDTH = /[０-９．－]/g;
const halfWidth = text => text.replace(FULL_WIDTH, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
// Excel day 25569 is 1970-01-01; the time of day is local wall-clock time.
const serialParts = n => {
  const day = new Date((Math.floor(n) - 25569) * 86400000);
  const minutes = Math.round((n - Math.floor(n)) * 1440);
  return [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), Math.floor(minutes / 60), minutes % 60, 0];
};
function dateValue(value, withTime) {
  let parts = null;
  if (typeof value === 'number' && value > 20000 && value < 80000) parts = serialParts(value);
  else if (typeof value === 'string') {
    const m = halfWidth(value.trim()).match(DATE_TEXT);
    if (m) parts = [+m[1], +m[2], +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0, m[6] ? +m[6] : 0];
  }
  if (!parts) return typeof value === 'string' ? value.trim() : value;
  const [y, mo, d, h, mi, s] = parts;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return value;
  const date = `${y}-${pad(mo)}-${pad(d)}`;
  return withTime ? `${date} ${pad(h)}:${pad(mi)}` : date;
}

// IDs and pick-list values are compared exactly, so spaces typed around them are dropped; free
// text keeps its spaces.
const TRIMMED = /(^|_)id$|^key$|^(severity|status|issue_type|kind|active|mobility|role|measure|node_type|quantity_source|applicability|record_kind|execution_kind|test_result|priority|phase|unit)$/;
function decode(value, type, key = '') {
  if (blank(value)) return undefined;
  if (type === 'date') return dateValue(value, false);
  // Times the App wrote (2026-12-01T12:11:00.000Z, 2026-12-01 13:11) are kept as they are;
  // anything else typed is read as a local date and time, written the App's way: 2026-12-03 14:30.
  if (type === 'datetime') return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}([ T]|$)/.test(value.trim()) ? value.trim() : dateValue(value, true);
  if (type === 'text' && typeof value === 'string' && key && TRIMMED.test(key)) return value.trim() || undefined;
  if (['number', 'integer'].includes(type) && typeof value === 'string') value = halfWidth(value).trim();
  if (type === 'json') { try { return JSON.parse(value); } catch { throw Error(`云文档中的 JSON 内容无法解析：${String(value).slice(0, 40)}`); } }
  if (typeof value === 'string' && value.startsWith(JSON_PREFIX)) return JSON.parse(value.slice(JSON_PREFIX.length));
  if (['number', 'integer'].includes(type) && typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))) return Number(value);
  // The cloud editor returns booleans in a block read as "1" / "0"; files hold TRUE / FALSE.
  if (type === 'boolean' && typeof value === 'string') return ['TRUE', '1', '是'].includes(value.trim().toUpperCase());
  if (type === 'boolean' && typeof value === 'number') return value !== 0;
  return value;
}

// `sheets` is { [sheetName]: { keys: [...row-2 keys], rows: [[cell values]] } } as read from the file.
export function workbookToProject(sheets) {
  const chunkRows = sheets[CHUNK_SHEET]?.rows || [];
  const pieces = new Map();
  for (const [ref, seq, parts, text] of chunkRows) {
    if (blank(ref)) continue;
    if (!pieces.has(ref)) pieces.set(ref, { parts: Number(parts), list: [] });
    pieces.get(ref).list[Number(seq) - 1] = text ?? '';
  }
  const unchunk = value => {
    if (typeof value !== 'string' || !value.startsWith(CHUNK_PREFIX)) return value;
    const entry = pieces.get(value.slice(CHUNK_PREFIX.length));
    if (!entry || entry.list.filter(v => v !== undefined).length !== entry.parts) throw Error('长文本分片不完整：' + value);
    return entry.list.join('');
  };
  const sys = sheets[SYS_SHEET];
  const settings = Object.fromEntries((sys?.rows || []).filter(r => !blank(r[0])).map(([k, v, type]) => [k, { v: unchunk(v), type }]));
  if (settings.workbook_version?.v !== WORKBOOK_VERSION)
    throw Error(`工作簿结构版本不符：需要 ${WORKBOOK_VERSION}，实际为 ${settings.workbook_version?.v || '未标注'}`);
  const data = {};
  for (const t of workbookTables()) {
    const sheet = sheets[t.sheet];
    if (!sheet) throw Error('缺少工作表：' + t.sheet);
    const types = new Map(t.fields.map(f => [f.key, f.type]));
    const missing = t.fields.map(f => f.key).filter(k => !sheet.keys.includes(k));
    if (missing.length) throw Error(`${t.sheet} 缺少列：${missing.join('、')}`);
    const records = sheet.rows.filter(r => r.some(v => !blank(v))).map(r => {
      const record = {};
      sheet.keys.forEach((key, i) => {
        if (!types.has(key)) return; // unknown columns are left for the adapter to report
        const value = decode(unchunk(r[i]), types.get(key), key);
        if (value === undefined) return;
        if (key === EXTRA) Object.assign(record, value); else record[key] = value;
      });
      return record;
    });
    if (t.key === 'project') data.project = records[0] || {};
    else data[t.key] = records;
  }
  for (const [key, { v, type }] of Object.entries(settings)) {
    if (['workbook_version', 'app_version', 'generated_at'].includes(key)) continue;
    data[key] = decode(v, type === 'json' ? 'json' : type);
  }
  return data;
}
