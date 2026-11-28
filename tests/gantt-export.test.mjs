import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject } from '../src/project-config.mjs';
import { TODAY } from '../src/data.mjs';
import { buildGanttExport, activeExportTasks, selectExportBranch } from '../src/gantt-export.mjs';
import { exportText, exportMessage, exportStatus, exportUnit } from '../src/gantt-export-locale.mjs';

function fixture() {
  const d = blankProject('客户项目');
  d.project.current_plan_version = 7;
  const row = (task_id, name, parent_id, wbs, order, extra = {}) => ({
    task_id, name, parent_id, wbs, sort_order: order, major_no: parent_id === 'S' || task_id === 'S' ? 2 : 1,
    node_type: parent_id ? '实施动作' : '大节点', applicability: '适用', status: '未开始',
    planned_start: '2026-09-20', planned_finish: '2026-10-15', measure: '完成确认',
    owner_name: '内部实施姓名', notes: '内部说明不导出', ip: '10.9.8.7', token: 'INTERNAL-TOKEN', ...extra,
  });
  d.tasks = [
    row('B', '机器人入网', 'G', '0001', 1, { measure: '数量', quantity_source: '手工数量', planned_quantity: 10, quantity_precision: 0, unit: '台', status: '进行中', actual_start: '2026-09-23' }),
    row('R', '实施阶段', null, '88', 0),
    row('S', '上线阶段', null, '4', 1),
    row('D', '已停用任务', 'G', '20', 3, { applicability: '不适用', planned_start: 'bad', planned_finish: 'bad' }),
    row('C', '流程联调', 'G', '900', 2, { status: '进行中', actual_start: '2026-09-26' }),
    row('G', '机器人部署', 'R', '2', 0, { node_type: '小节点' }),
    row('A', '开箱检查', 'G', '999', 0, { status: '已完成', actual_start: '2026-09-20', actual_finish: '2026-09-22' }),
    row('E', '上线检查', 'S', '4.1', 0),
  ];
  d.quantities = [{ record_id: 'Q1', task_id: 'B', record_kind: '实际执行', execution_kind: '数量确认', quantity: 3, business_date: '2026-09-23', performed_by: 'U1' }];
  d.baseline = structuredClone(d.tasks);
  d.baseline.find(t => t.task_id === 'B').planned_finish = '2026-10-01';
  return d;
}
const item = (model, id) => model.rows.find(row => row.id === id);

test('export exposes active blockers alongside status and the original execution quantity', () => {
  const d = fixture();
  d.issues.push({ issue_id: 'I', status: '已解决', description: '内部处理说明' });
  d.links.push({ source_type: 'issues', source_id: 'I', target_type: 'tasks', target_id: 'B', relation: '阻隔', status: '有效' });
  const model = buildGanttExport(d, { selectedIds: ['B'] });
  assert.equal(item(model, 'B').status, '进行中 · 受阻');
  assert.equal(item(model, 'B').progressLabel, '3/10 台');
  assert.ok(!JSON.stringify(model).includes('内部处理说明'));
  const english = buildGanttExport(d, { selectedIds: ['B'], language: 'en' });
  assert.match(item(english, 'B').status, /Blocked/);
  d.links[0].status = '已解除';
  assert.equal(item(buildGanttExport(d, { selectedIds: ['B'] }), 'B').status, '进行中');
});

test('active tasks use actual parent identities and stable sibling order, independent of WBS depth or source array order', () => {
  const d = fixture(), before = structuredClone(d);
  assert.deepEqual(activeExportTasks(d).map(t => t.task_id), ['R', 'G', 'A', 'B', 'C', 'S', 'E']);
  d.tasks.reverse();
  assert.deepEqual(activeExportTasks(d).map(t => t.task_id), ['R', 'G', 'A', 'B', 'C', 'S', 'E']);
  d.tasks.reverse();
  assert.deepEqual(d, before);
  const model = buildGanttExport(d, { selectedIds: ['B'] });
  assert.equal(item(model, 'B').depth, 2);
  assert.equal(item(model, 'B').wbs, '0001');
});

test('selecting one leaf adds only name context and never silently includes siblings or ancestor business data', () => {
  const d = fixture();
  const model = buildGanttExport(d, { selectedIds: ['B'], includeOwner: true, includeBaseline: true });
  assert.deepEqual(model.rows.map(t => t.id), ['R', 'G', 'B']);
  assert.equal(model.selectedCount, 1); assert.equal(model.contextCount, 2);
  for (const id of ['R', 'G']) {
    const row = item(model, id);
    assert.equal(row.contextOnly, true);
    for (const key of ['plannedStart', 'plannedFinish', 'actualStart', 'actualFinish', 'baselineStart', 'baselineFinish', 'progress']) assert.equal(row[key], null);
    for (const key of ['owner', 'status', 'progressLabel']) assert.equal(row[key], '');
  }
  assert.ok(model.notes.some(t => t.includes('仅用于保留名称层级')));
});

test('explicitly selected parents keep original whole-project progress rather than recalculating only exported children', () => {
  const d = fixture();
  const model = buildGanttExport(d, { selectedIds: ['G', 'B'] });
  assert.equal(item(model, 'G').contextOnly, false);
  assert.equal(item(model, 'G').progress, 1 / 3);
  assert.equal(item(model, 'G').progressLabel, '1/3 项动作');
  assert.equal(item(model, 'B').progress, 0.3);
  assert.equal(item(model, 'B').progressLabel, '3/10 台');
  assert.ok(model.notes.some(t => t.includes('不按导出子集重算')));
});

test('a parent alone is a summary selection, not an implicit request for all descendants', () => {
  const model = buildGanttExport(fixture(), { selectedIds: ['G'], includeAncestors: false });
  assert.equal(model.rows.length, 1);
  assert.equal(model.rows[0].id, 'G');
  assert.equal(model.rows[0].progress, 1 / 3);
});

test('branch selection explicitly adds or removes enabled descendants and retains other selections', () => {
  const d = fixture();
  assert.deepEqual(selectExportBranch(d, ['E'], 'G', true), ['G', 'A', 'B', 'C', 'E']);
  assert.deepEqual(selectExportBranch(d, ['G', 'A', 'B', 'C', 'E'], 'G', false), ['E']);
  assert.deepEqual(selectExportBranch(d, [], 'R', true), ['R', 'G', 'A', 'B', 'C']);
  assert.throws(() => selectExportBranch(d, [], 'D', true), /停用/);
  assert.throws(() => selectExportBranch(d, ['missing'], 'G', true), /不存在/);
});

test('selection duplicates are removed, while empty, unknown and disabled IDs are explicit errors', () => {
  const d = fixture();
  const model = buildGanttExport(d, { selectedIds: ['A', 'A', 'B', 'B'] });
  assert.equal(model.selectedCount, 2);
  assert.deepEqual(model.rows.map(t => t.id), ['R', 'G', 'A', 'B']);
  for (const selectedIds of [[], ['missing'], ['D'], ['B', 'missing']]) assert.throws(() => buildGanttExport(d, { selectedIds }), /选择|不存在|停用/);
});

test('export is read-only and its row whitelist excludes internal notes, connection fields and credentials', () => {
  const d = fixture(), before = structuredClone(d);
  const model = buildGanttExport(d, { selectedIds: ['B'] });
  assert.deepEqual(d, before);
  assert.equal(model.planVersion, 7);
  assert.match(model.asOf, /^\d{4}-\d\d-\d\d$/);
  assert.match(model.generatedAt, /^\d{4}-\d\d-\d\dT/);
  const text = JSON.stringify(model);
  for (const secret of ['10.9.8.7', 'INTERNAL-TOKEN', '内部说明不导出', '内部实施姓名']) assert.ok(!text.includes(secret));
  model.rows[0].name = '文件内修改';
  assert.deepEqual(d, before);
});

test('pending review suppresses a false completed percentage while keeping recorded actual completion as history', () => {
  const d = fixture();
  d.links.push({ link_id: 'HOLD', relation: '进度待复核', source_type: 'issues', source_id: 'ISSUE', target_type: 'tasks', target_id: 'A', status: '有效', effective_date: TODAY });
  const model = buildGanttExport(d, { selectedIds: ['G', 'A'] });
  assert.equal(item(model, 'A').status, '待复核');
  assert.equal(item(model, 'A').progress, null);
  assert.equal(item(model, 'A').progressLabel, '待复核');
  assert.equal(item(model, 'A').actualFinish, '2026-09-22');
  assert.equal(item(model, 'G').progress, 0);
  assert.equal(item(model, 'G').progressLabel, '0/3 项动作（含待复核）');
});

test('quantity actions under review do not expose their old confirmation ratio as current completion', () => {
  const d = fixture();
  d.links.push({ link_id: 'HOLD', relation: '进度待复核', source_type: 'issues', source_id: 'ISSUE', target_type: 'tasks', target_id: 'B', status: '有效' });
  const row = item(buildGanttExport(d, { selectedIds: ['B'] }), 'B');
  assert.equal(row.progress, null); assert.equal(row.progressLabel, '待复核');
});

test('an ordinary running action does not receive an invented percentage or actual completion date', () => {
  const row = item(buildGanttExport(fixture(), { selectedIds: ['C'] }), 'C');
  assert.equal(row.progress, null); assert.equal(row.progressLabel, '进行中');
  assert.equal(row.actualStart, '2026-09-26'); assert.equal(row.actualFinish, null);
});

test('missing planned start remains a deadline point and missing actual start is never invented', () => {
  const d = fixture(), a = d.tasks.find(t => t.task_id === 'A');
  delete a.planned_start; delete a.actual_start;
  const model = buildGanttExport(d, { selectedIds: ['A'], includeActual: false });
  assert.equal(item(model, 'A').plannedStart, null);
  assert.equal(model.range.start, a.planned_finish);
  const actual = item(buildGanttExport(d, { selectedIds: ['A'] }), 'A');
  assert.equal(actual.actualStart, null); assert.equal(actual.actualFinish, '2026-09-22');
});

test('baseline and optional columns are copied only when requested', () => {
  const d = fixture(), model = buildGanttExport(d, { selectedIds: ['B'], includeActual: false, includeBaseline: true, includeOwner: true, includeStatus: false, includeProgress: false });
  const row = item(model, 'B');
  assert.equal(row.actualStart, null); assert.equal(row.actualFinish, null);
  assert.equal(row.baselineFinish, '2026-10-01'); assert.equal(row.owner, '内部实施姓名');
  assert.equal(row.status, ''); assert.equal(row.progress, null); assert.equal(row.progressLabel, '');
  assert.deepEqual(model.columns, { includeOwner: true, includeStatus: false, includeProgress: false });
});

test('a clipped time window keeps every selected row and reports incomplete planned spans', () => {
  const model = buildGanttExport(fixture(), { selectedIds: ['A', 'E'], start: '2026-10-01', end: '2026-10-03' });
  assert.ok(item(model, 'A')); assert.ok(item(model, 'E'));
  assert.equal(model.selectedCount, 2);
  assert.equal(model.buckets.length, 3);
  assert.ok(model.notes.some(t => t.includes('2项') && t.includes('窗口交集')));
});

test('UTC daily buckets include leap day and do not drift across European DST', () => {
  const d = fixture();
  const leap = buildGanttExport(d, { selectedIds: ['A'], granularity: 'day', start: '2024-02-28', end: '2024-03-02' });
  assert.deepEqual(leap.buckets.map(t => t.start), ['2024-02-28', '2024-02-29', '2024-03-01', '2024-03-02']);
  const dst = buildGanttExport(d, { selectedIds: ['A'], granularity: 'day', start: '2026-03-28', end: '2026-03-31' });
  assert.deepEqual(dst.buckets.map(t => t.start), ['2026-03-28', '2026-03-29', '2026-03-30', '2026-03-31']);
});

test('week and month buckets cover continuous complete intervals and clip the last bucket', () => {
  const d = fixture();
  const week = buildGanttExport(d, { selectedIds: ['A'], granularity: 'week', start: '2024-02-27', end: '2024-03-13' });
  assert.deepEqual(week.buckets.map(({ start, end }) => [start, end]), [['2024-02-27', '2024-03-04'], ['2024-03-05', '2024-03-11'], ['2024-03-12', '2024-03-13']]);
  const month = buildGanttExport(d, { selectedIds: ['A'], granularity: 'month', start: '2026-12-15', end: '2027-02-10' });
  assert.deepEqual(month.buckets.map(({ start, end }) => [start, end]), [['2026-12-15', '2026-12-31'], ['2027-01-01', '2027-01-31'], ['2027-02-01', '2027-02-10']]);
});

test('automatic granularity limits short spans to days and longer spans to weeks or months', () => {
  const d = fixture(), exportRange = (start, end) => buildGanttExport(d, { selectedIds: ['A'], start, end }).granularity;
  assert.equal(exportRange('2026-01-01', '2026-02-14'), 'day');
  assert.equal(exportRange('2026-01-01', '2026-02-15'), 'week');
  assert.equal(exportRange('2026-01-01', '2028-01-01'), 'month');
});

test('invalid dates, reversed windows and excessive time columns fail explicitly', () => {
  const d = fixture();
  for (const options of [
    { start: '2026-02-30' }, { end: 'bad' }, { start: '2026-10-10', end: '2026-10-01' },
    { granularity: 'day', start: '2026-01-01', end: '2026-05-01' }, { granularity: 'hour' },
  ]) assert.throws(() => buildGanttExport(d, { selectedIds: ['A'], ...options }), /日期|范围|时间轴|120列/);
  d.tasks.find(t => t.task_id === 'A').planned_finish = '';
  assert.throws(() => buildGanttExport(d, { selectedIds: ['A'] }), /缺少计划完成/);
});

test('empty plans are selectable as empty lists but corrupt hierarchy cannot produce an orphaned or partial export', () => {
  assert.deepEqual(activeExportTasks(blankProject('空项目')), []);
  for (const corrupt of [
    d => { d.tasks.find(t => t.task_id === 'G').parent_id = 'B'; },
    d => { d.tasks.find(t => t.task_id === 'A').parent_id = 'missing'; },
    d => { d.tasks.push({ ...d.tasks[0] }); },
  ]) {
    const d = fixture(); corrupt(d);
    assert.throws(() => activeExportTasks(d), /循环|不存在|重复/);
  }
  const d = fixture(); d.tasks.find(t => t.task_id === 'G').applicability = '不适用';
  assert.ok(!activeExportTasks(d).some(t => t.task_id === 'B'));
  assert.throws(() => buildGanttExport(d, { selectedIds: ['B'] }), /停用/);
});

test('summaries with only removed historical children do not become completed execution leaves', () => {
  const d = fixture();
  for (const row of d.tasks.filter(t => t.parent_id === 'G')) row.applicability = '不适用';
  const row = item(buildGanttExport(d, { selectedIds: ['G'] }), 'G');
  assert.equal(row.group, true); assert.equal(row.progress, null); assert.equal(row.progressLabel, '暂无有效动作');
});

test('invalid quantity facts are reported instead of silently clipping an over-target percentage', () => {
  const d = fixture(); d.quantities[0].quantity = 12;
  assert.throws(() => buildGanttExport(d, { selectedIds: ['B'] }), /确认量超出/);
});

test('the shared export dictionaries expose the same fixed string keys, with English customer-facing labels', () => {
  const required = ['sheetName','ganttTitle','taskName','owner','plannedStart','plannedFinish','actualStart','actualFinish','baselineStart','baselineFinish','status','progress','progressBasis','track','planned','actual','baseline','hierarchy','asOf','planVersion','exportedAt','range','selected','context','snapshot','notStarted','inProgress','completed','pendingReview','noStart','unfinished','print','close','plannedDates','actualDates','day','week','month','editDatesNote','fileNote','footerNote'];
  const zh = exportText(), en = exportText('en');
  for (const key of required) {
    assert.equal(typeof zh[key], 'string', key);
    assert.equal(typeof en[key], 'string', key);
  }
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  assert.equal(zh.sheetName, '项目甘特图'); assert.equal(en.sheetName, 'Project Gantt');
  assert.ok(Object.isFrozen(zh)); assert.ok(Object.isFrozen(en));
  assert.ok(Object.values(en).every(value => typeof value === 'string' && !/[\u3400-\u9fff]/u.test(value)));
  assert.equal(exportMessage('en', 'previewTruncated', { shown: 12, total: 80 }), 'Preview shows the first 12 rows; the export includes all 80 rows.');
});

test('Chinese remains the default with unchanged task names, labels, quantities and notes', () => {
  const d = fixture(), implicit = buildGanttExport(d, { selectedIds: ['G', 'A', 'B', 'C'] });
  const explicit = buildGanttExport(d, { selectedIds: ['G', 'A', 'B', 'C'], language: 'zh' });
  assert.equal(implicit.language, 'zh');
  assert.equal(implicit.title, '客户项目 · 计划与甘特');
  assert.equal(item(implicit, 'A').status, '已完成');
  assert.equal(item(implicit, 'B').progressLabel, '3/10 台');
  assert.equal(item(implicit, 'C').progressLabel, '进行中');
  assert.equal(item(implicit, 'G').progressLabel, '1/3 项动作');
  assert.equal(implicit.notes[0], '本文件为项目计划快照；在导出文件中修改不会回写 App。');
  assert.ok(implicit.notes.includes('导出文件不执行App中的父子日期联动与依赖检查；正式调整请回App维护后重新导出。'));
  delete implicit.generatedAt; delete explicit.generatedAt;
  assert.deepEqual(implicit, explicit);
});

test('English localizes statuses, progress basis and every explanatory note while retaining real dates and source content', () => {
  const d = fixture(), before = structuredClone(d);
  const m = buildGanttExport(d, { selectedIds: ['G', 'A', 'B', 'C'], language: 'en', start: '2026-10-01', end: '2026-10-05' });
  assert.equal(m.language, 'en'); assert.equal(m.title, '客户项目 · Project plan & Gantt');
  assert.equal(m.projectName, '客户项目');
  assert.equal(item(m, 'A').name, '开箱检查');
  assert.equal(item(m, 'A').status, 'Completed');
  assert.equal(item(m, 'B').status, 'In progress'); assert.equal(item(m, 'B').progressLabel, '3/10 units');
  assert.equal(item(m, 'G').progressLabel, '1/3 actions');
  assert.equal(item(m, 'C').progressLabel, 'In progress');
  assert.equal(item(m, 'C').actualFinish, null);
  assert.equal(item(m, 'A').actualFinish, '2026-09-22');
  assert.ok(m.notes.every(note => !/[\u3400-\u9fff]/u.test(note)));
  assert.ok(m.notes.some(note => note.includes('additional parent rows')));
  assert.ok(m.notes.some(note => note.includes('not fully inside this time window')));
  assert.ok(m.notes.some(note => note.includes('does not run App parent-child scheduling')));
  assert.deepEqual(d, before);
});

test('English pending-review progress remains unavailable and summary counts are not relabeled as completed', () => {
  const d = fixture();
  d.links.push({ link_id: 'HOLD', relation: '进度待复核', source_type: 'issues', source_id: 'ISSUE', target_type: 'tasks', target_id: 'A', status: '有效' });
  const m = buildGanttExport(d, { selectedIds: ['G', 'A'], language: 'en' });
  assert.equal(item(m, 'A').status, 'Pending review'); assert.equal(item(m, 'A').progress, null);
  assert.equal(item(m, 'A').progressLabel, 'Pending review');
  assert.equal(item(m, 'G').progressLabel, '0/3 actions (includes pending review)');
  assert.ok(!/[\u3400-\u9fff]/u.test(item(m, 'G').progressLabel));
});

test('English maps only known quantity units and preserves a project-defined custom unit', () => {
  const d = fixture(), b = d.tasks.find(t => t.task_id === 'B');
  for (const [unit, expected] of [['台','units'], ['套','sets'], ['米','m'], ['项','actions'], ['箱','箱'], ['custom unit','custom unit']]) {
    b.unit = unit;
    assert.equal(item(buildGanttExport(d, { selectedIds: ['B'], language: 'en' }), 'B').progressLabel, `3/10 ${expected}`);
    assert.equal(exportUnit('zh', unit), unit);
  }
  assert.equal(exportStatus('en', '未开始'), 'Not started');
  assert.equal(exportStatus('en', '已取消'), 'Cancelled');
  assert.equal(exportStatus('en', '受阻'), 'Blocked');
  assert.equal(exportStatus('en', '项目自定义状态'), '项目自定义状态');
});

test('export-only names are trimmed for selected and context rows, without mutating the plan or including unrelated overrides', () => {
  const d = fixture(), before = structuredClone(d);
  const names = { R: '  Site implementation  ', G: 'Robot deployment', B: '  Robot networking\n ', A: 'DO NOT INCLUDE THIS UNSELECTED TASK' };
  const m = buildGanttExport(d, { selectedIds: ['B'], language: 'en', nameOverrides: names });
  assert.equal(item(m, 'R').name, 'Site implementation'); assert.equal(item(m, 'R').contextOnly, true);
  assert.equal(item(m, 'G').name, 'Robot deployment'); assert.equal(item(m, 'B').name, 'Robot networking');
  assert.ok(!JSON.stringify(m).includes('DO NOT INCLUDE THIS UNSELECTED TASK'));
  assert.equal(m.selectedCount, 1); assert.equal(m.contextCount, 2);
  assert.deepEqual(d, before); assert.equal(names.R, '  Site implementation  ');
  const withOwnTitle = buildGanttExport(d, { selectedIds: ['B'], language: 'en', title: '  Customer delivery schedule  ' });
  assert.equal(withOwnTitle.title, 'Customer delivery schedule'); assert.equal(withOwnTitle.projectName, '客户项目');
});

test('blank and inherited export names fall back to original content and unselected getters are never read', () => {
  const d = fixture(), names = Object.create({ G: 'Inherited label must not replace user content' });
  names.B = ' \n ';
  Object.defineProperty(names, 'A', { enumerable: true, get() { throw Error('unselected data must not be read'); } });
  const m = buildGanttExport(d, { selectedIds: ['B'], language: 'en', nameOverrides: names });
  assert.equal(item(m, 'G').name, '机器人部署'); assert.equal(item(m, 'B').name, '机器人入网');
  assert.ok(!JSON.stringify(m).includes('Inherited label'));
});

test('unsupported language values and invalid override maps fail explicitly instead of falling back silently', () => {
  const d = fixture();
  for (const language of ['', 'EN', 'fr', null, false, ['en'], {}]) {
    assert.throws(() => exportText(language), /zh.*en/);
    assert.throws(() => buildGanttExport(d, { selectedIds: ['B'], language }), /zh.*en/);
  }
  for (const nameOverrides of [null, [], 'Robot networking'])
    assert.throws(() => buildGanttExport(d, { selectedIds: ['B'], nameOverrides }), /对应表/);
});
