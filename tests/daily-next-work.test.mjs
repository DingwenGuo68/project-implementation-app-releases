import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDailyNextWorkChart, dailyNextWork, dailyNextWorkChartPage, dailyNextWorkPlanSelection,
  matchesDailyNextWorkFilter, readArchivedDailyNextWork, readDailyNextWorkFilter } from '../src/daily-next-work.mjs';
import { DAILY_TASK_TYPE_FIELDS } from '../src/daily-task-type.mjs';
import { TODAY } from '../src/data.mjs';
import { addGanttDays } from '../src/gantt-view.mjs';
import { PROGRESS_HOLD } from '../src/progress-impact.mjs';

const day = TODAY, tomorrow = addGanttDays(day, 1), yesterday = addGanttDays(day, -1);
function fixture() {
  return { workspace_kind: 'demo', project: { timezone: 'Europe/Amsterdam' }, tasks: [], quantities: [], tests: [], scopes: [], links: [] };
}
function task(data, id, fields = {}) {
  const row = { task_id: id, wbs: id, name: id, owner_name: '王工', node_type: '实施动作',
    applicability: '适用', status: '未开始', measure: '完成确认', planned_start: yesterday,
    planned_finish: addGanttDays(day, 10), ...fields };
  data.tasks.push(row);
  return row;
}
function plan(data, taskId, date, quantity, extra = {}) {
  const row = { record_id: taskId + ':' + date, task_id: taskId, record_kind: '日计划', business_date: date, quantity, unit: '台', ...extra };
  data.quantities.push(row);
  return row;
}
const quantityTask = { measure: '数量', quantity_source: '手工数量', planned_quantity: 100, unit: '台' };

test('urgent work keeps the nearest future plan on the same task row and remains first', () => {
  const data = fixture();
  task(data, '1', { ...quantityTask, actual_start: day, status: '进行中' });
  task(data, '2', quantityTask);
  plan(data, '1', day, 8);
  data.quantities.push({ record_id: 'Q1', record_kind: '实际执行', task_id: '1', business_date: day,
    execution_kind: '数量确认', quantity: 5, unit: '台' });
  plan(data, '1', addGanttDays(day, 3), 10);
  plan(data, '1', tomorrow, 4);
  plan(data, '2', tomorrow, 9);
  const result = dailyNextWork(data, day);
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows.map(row => row.kind), ['followUp', 'scheduled']);
  assert.equal(result.rows[0].nextDate, tomorrow);
  assert.equal(result.rows[0].nextQuantity, 4);
  assert.equal(result.rows[0].todayPlanned, 8);
  assert.equal(result.rows[0].todayActual, 5);
  assert.deepEqual(result.counts, { total: 2, followUp: 1, scheduled: 1, continuing: 0, upcoming: 0 });
});

test('completion uses review conditions and effective finish dates rather than stored status alone', () => {
  const data = fixture();
  task(data, 'DONE', { status: '已完成', actual_start: yesterday, actual_finish: yesterday });
  task(data, 'HELD', { status: '已完成', actual_start: yesterday, actual_finish: yesterday });
  task(data, 'LATER', { status: '已完成', actual_start: yesterday, actual_finish: tomorrow, planned_finish: day });
  task(data, 'MISSING-FINISH', { status: '已完成', planned_finish: day });
  task(data, 'INACTIVE', { applicability: '不适用', planned_finish: yesterday });
  task(data, 'ROOT', { node_type: '大节点', planned_finish: yesterday });
  data.links.push({ source_type: 'issues', source_id: 'I', target_type: 'tasks', target_id: 'HELD',
    relation: PROGRESS_HOLD, status: '有效', effective_date: day });
  const result = dailyNextWork(data, day);
  assert.deepEqual(new Set(result.rows.map(row => row.taskId)), new Set(['HELD', 'LATER', 'MISSING-FINISH']));
  assert.equal(result.rows.find(row => row.taskId === 'HELD').status, '待复核');
  assert.equal(result.rows.find(row => row.taskId === 'LATER').status, '进行中');
  assert.equal(result.rows.find(row => row.taskId === 'MISSING-FINISH').status, '完成日期待核对');
  assert.ok(result.rows.every(row => row.kind === 'followUp'));
});

test('unscheduled continuing work and upcoming starts remain visible without invented day plans', () => {
  const data = fixture();
  task(data, 'ONGOING', { actual_start: yesterday, status: '进行中' });
  task(data, 'ACTIVITY', quantityTask);
  task(data, 'START-7', { planned_start: addGanttDays(day, 7) });
  task(data, 'START-8', { planned_start: addGanttDays(day, 8) });
  data.quantities.push({ record_id: 'Q', record_kind: '实际执行', task_id: 'ACTIVITY', business_date: day,
    execution_kind: '数量确认', quantity: 1, unit: '台' });
  const result = dailyNextWork(data, day);
  assert.deepEqual(result.rows.map(row => row.taskId), ['ACTIVITY', 'ONGOING', 'START-7']);
  assert.equal(result.counts.continuing, 2);
  assert.equal(result.counts.upcoming, 1);
  assert.ok(result.rows.every(row => row.nextDate === null && row.nextQuantity === null));
});

test('future zero targets are skipped and the task retains its own unit and owner', () => {
  const data = fixture();
  task(data, 'T', { ...quantityTask, unit: '套', owner_name: '陈工', work_area: 'B区' });
  plan(data, 'T', tomorrow, 0, { unit: '套' });
  plan(data, 'T', addGanttDays(day, 2), 12, { unit: '套' });
  const row = dailyNextWork(data, day).rows[0];
  assert.equal(row.nextDate, addGanttDays(day, 2));
  assert.equal(row.nextQuantity, 12);
  assert.equal(row.unit, '套');
  assert.equal(row.ownerName, '陈工');
  assert.equal(row.scope, 'B区');
});

test('ambiguous future targets preserve their date with an explicit quantity check', () => {
  const data = fixture();
  task(data, 'T', quantityTask);
  plan(data, 'T', tomorrow, 4);
  plan(data, 'T', tomorrow, 6, { record_id: 'DUPLICATE' });
  const row = dailyNextWork(data, day).rows[0];
  assert.equal(row.nextDate, tomorrow);
  assert.equal(row.nextQuantity, null);
  assert.match(row.reason, /待核对/);
});

test('next-work snapshots freeze names and plans while legacy archives remain unknown', () => {
  const data = fixture();
  const originalTask = task(data, 'T', { ...quantityTask, name: '原任务' });
  const originalPlan = plan(data, 'T', tomorrow, 4);
  const before = structuredClone(data);
  const summary = dailyNextWork(data, day);
  assert.deepEqual(data, before);
  const stored = JSON.parse(JSON.stringify(summary));
  originalTask.name = '新任务';
  originalPlan.quantity = 20;
  assert.equal(stored.rows[0].name, '原任务');
  assert.equal(stored.rows[0].nextQuantity, 4);
  assert.equal(readArchivedDailyNextWork({ date: day, dailyNextWork: stored }), stored);
  assert.equal(readArchivedDailyNextWork({ date: day }), null);
  assert.equal(readArchivedDailyNextWork({ date: yesterday, dailyNextWork: stored }), null);
});

test('next-work chart counts each task once by actual type, with mutually exclusive work kinds and mixed units', () => {
  const data = fixture();
  task(data, 'PRIORITY', { ...quantityTask, category: 'Q1P 实施', planned_finish: yesterday, actual_start: yesterday });
  plan(data, 'PRIORITY', tomorrow, 9);
  task(data, 'SCHEDULED', { ...quantityTask, category: 'Q1P 实施', unit: '项' });
  plan(data, 'SCHEDULED', tomorrow, 150, { unit: '项' });
  task(data, 'CONTINUE', { category: 'Q1P 实施', actual_start: yesterday });
  task(data, 'UPCOMING', { category: 'Q1P 实施', planned_start: tomorrow });
  task(data, 'OTHER', { ...quantityTask, category: '接口测试' });
  plan(data, 'OTHER', tomorrow, 300);
  const summary = dailyNextWork(data, day), chart = buildDailyNextWorkChart(summary);
  assert.equal(summary.version, 'daily-next-work.v2');
  assert.equal(chart.total, 5);
  assert.equal(chart.groups.length, 2);
  const group = chart.groups.find(group => group.label === 'Q1P 实施');
  assert.equal(group.count, 4);
  assert.deepEqual(group.counts, { followUp: 1, scheduled: 1, continuing: 1, upcoming: 1 });
  assert.equal(chart.groups.reduce((sum, group) => sum + group.count, 0), 5);
  assert.equal(chart.axis.max, 4);
  assert.deepEqual(new Set(group.rows.map(row => row.unit)), new Set(['台', '项', '']));
});

test('type names and paths in next-work archives remain frozen after plan renames or moves', () => {
  const data = fixture();
  task(data, 'ROOT', { name: '硬件实施', node_type: '大节点' });
  const parent = task(data, 'GROUP', { name: 'Q1P 实施', node_type: '小节点', parent_id: 'ROOT' });
  task(data, 'ACTION', { name: '安装机器人', parent_id: 'GROUP', actual_start: yesterday });
  const summary = JSON.parse(JSON.stringify(dailyNextWork(data, day)));
  assert.equal(summary.rows.length, 1);
  assert.equal(summary.rows[0].taskTypePath, '硬件实施 / Q1P 实施');
  parent.name = '后来名称';
  parent.parent_id = '';
  const stored = readArchivedDailyNextWork({ date: day, dailyNextWork: summary });
  assert.equal(stored, summary);
  assert.equal(buildDailyNextWorkChart(stored).groups[0].label, 'Q1P 实施');
  assert.equal(buildDailyNextWorkChart(stored).groups[0].path, '硬件实施 / Q1P 实施');
  const invalid = structuredClone(summary);
  delete invalid.rows[0].taskTypeLabel;
  assert.equal(readArchivedDailyNextWork({ date: day, dailyNextWork: invalid }), null);
});

test('legacy next-work archives keep their original values and use an explicit unrecorded-type group', () => {
  const data = fixture();
  task(data, 'T', { ...quantityTask, category: 'Q1P 实施' });
  plan(data, 'T', tomorrow, 4);
  const legacy = JSON.parse(JSON.stringify(dailyNextWork(data, day)));
  legacy.version = 'daily-next-work.v1';
  for (const row of legacy.rows) for (const field of DAILY_TASK_TYPE_FIELDS) delete row[field];
  const before = structuredClone(legacy);
  assert.equal(readArchivedDailyNextWork({ date: day, dailyNextWork: legacy }), legacy);
  const chart = buildDailyNextWorkChart(legacy);
  assert.equal(chart.groups[0].label, '历史任务（未记录类型）');
  assert.equal(chart.groups[0].rows[0].nextQuantity, 4);
  assert.deepEqual(legacy, before);
});

test('same-name type groups keep their identities and readable paths', () => {
  const summary = { version: 'daily-next-work.v2', rows: [
    { taskId: 'A', kind: 'scheduled', taskTypeKey: 'plan:a', taskTypeLabel: '接口测试', taskTypePath: '生产 / 接口测试' },
    { taskId: 'B', kind: 'scheduled', taskTypeKey: 'plan:b', taskTypeLabel: '接口测试', taskTypePath: '测试 / 接口测试' },
    { taskId: 'C', kind: 'scheduled', taskTypeKey: 'plan:c', taskTypeLabel: '接口测试', taskTypePath: '测试 / 接口测试' },
  ] };
  const chart = buildDailyNextWorkChart(summary);
  assert.equal(chart.groups.length, 3);
  assert.equal(new Set(chart.groups.map(group => group.displayLabel)).size, 3);
  assert.ok(chart.groups.some(group => group.displayLabel === '生产 / 接口测试'));
  assert.deepEqual(chart.groups.filter(group => group.path === '测试 / 接口测试').map(group => group.displayLabel),
    ['测试 / 接口测试（1）', '测试 / 接口测试（2）']);
});

test('type paging caps the report at six groups and preserves the full-chart scale', () => {
  const rows = [];
  for (let type = 0; type < 9; type++) for (let index = 0; index <= type; index++) rows.push({
    taskId: `${type}-${index}`, kind: 'upcoming', taskTypeKey: String(type), taskTypeLabel: `类型 ${type}`,
  });
  const chart = buildDailyNextWorkChart({ version: 'daily-next-work.v2', rows });
  const first = dailyNextWorkChartPage(chart, {}, day);
  const second = dailyNextWorkChartPage(chart, { date: day, page: 1 }, day);
  assert.equal(first.groups.length, 6);
  assert.equal(second.groups.length, 3);
  assert.equal(first.axis, second.axis);
  assert.equal(second.axis.max, 9);
  assert.equal(dailyNextWorkChartPage(chart, { date: yesterday, page: 1 }, day).page, 0);
  assert.equal(dailyNextWorkChartPage(chart, { date: day, page: 99 }, day).page, 1);
  assert.equal(dailyNextWorkChartPage(chart, {}, day, 20).groups.length, 6);
});

test('next-work plan drilldown uses exact IDs and empty or damaged selections never become all tasks', () => {
  const summary = { date: day };
  const group = { displayLabel: 'Q1P 实施', rows: [{ taskId: 'A' }, { taskId: 'B' }, { taskId: 'A' }] };
  const selection = dailyNextWorkPlanSelection(summary, group, true);
  const filter = readDailyNextWorkFilter(selection.dailyNextFilter);
  assert.deepEqual(filter.taskIds, ['A', 'B']);
  assert.equal(filter.archived, true);
  const current = [{ task_id: 'A', category: '后来改分类' }, { task_id: 'C', category: 'Q1P 实施' }];
  assert.deepEqual(current.filter(task => matchesDailyNextWorkFilter(task, filter)).map(task => task.task_id), ['A']);
  for (const value of [{ ...selection.dailyNextFilter, taskIds: [] }, { label: '损坏筛选' }, false]) {
    const empty = readDailyNextWorkFilter(value);
    assert.equal(current.filter(task => matchesDailyNextWorkFilter(task, empty)).length, 0);
  }
  assert.equal(readDailyNextWorkFilter(undefined), null);
  assert.equal(matchesDailyNextWorkFilter(current[0], null), true);
});
