import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDailyPlanChart, resolveDailyPlanChartView } from '../src/daily-plan-chart.mjs';

const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);
const typed = (taskId, unit, planned, actual, key = 'robots', label = '机器人实施') => ({
  taskId, unit, planned, actual, taskTypeKey: key, taskTypeLabel: label,
  taskTypePath: `现场安装与调试 / ${label}`, taskTypeSource: 'plan.parent',
});

test('task types own unit charts and same-unit tasks retain a shared numeric axis', () => {
  const groups = buildDailyPlanChart({ rows: [
    typed('A', '台', 20, 10), typed('B', '套', 60, 5), typed('C', '台', 100, 20),
  ] });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].label, '机器人实施');
  assert.equal(groups[0].rows.length, 3);
  assert.equal(groups[0].units.length, 2);
  const sameUnit = groups[0].units.find(group => group.unit === '台');
  assert.deepEqual(sameUnit.rows.map(row => row.taskId), ['A', 'C']);
  assert.equal(sameUnit.axis.min, 0);
  assert.ok(sameUnit.axis.max >= 100);
  assert.equal(sameUnit.axis.zeroPercent, 0);
  assert.equal(sameUnit.rows[0].plannedBar.width, sameUnit.rows[1].actualBar.width);
  assert.equal(sameUnit.rows[1].plannedBar.width / sameUnit.rows[0].plannedBar.width, 5);
});

test('negative net corrections extend left from the common zero baseline', () => {
  const [type] = buildDailyPlanChart({ rows: [
    { taskId: 'A', unit: '项', planned: 8, actual: -2 },
    { taskId: 'B', unit: '项', planned: 0, actual: 3 },
  ] });
  const [group] = type.units;
  assert.ok(group.axis.min <= -2 && group.axis.max >= 8);
  assert.ok(group.axis.ticks.includes(0));
  const [first, second] = group.rows;
  assert.ok(first.actualBar.left < group.axis.zeroPercent);
  closeTo(first.actualBar.left + first.actualBar.width, group.axis.zeroPercent);
  assert.equal(first.plannedBar.left, group.axis.zeroPercent);
  assert.equal(second.actualBar.left, group.axis.zeroPercent);
  assert.equal(second.plannedBar.width, 0);
});

test('known zeros remain different from missing and future actual values', () => {
  const [type] = buildDailyPlanChart({ isFuture: true, rows: [
    { taskId: 'ZERO', unit: '台', planned: 0, actual: 0 },
    { taskId: 'FUTURE', unit: '台', planned: 4, actual: null },
    { taskId: 'MISSING', unit: '台', planned: null, actual: null },
  ] });
  const [group] = type.units;
  assert.equal(group.rows[0].plannedBar.width, 0);
  assert.equal(group.rows[0].actualBar.width, 0);
  assert.equal(group.rows[1].actualBar, null);
  assert.equal(group.rows[2].plannedBar, null);
  assert.equal(group.rows[2].actualBar, null);
});

test('decimal quantities and all-negative actuals have valid finite scales', () => {
  const [type] = buildDailyPlanChart({ rows: [
    { unit: '米', planned: null, actual: -0.2 },
    { unit: '米', planned: null, actual: -0.05 },
  ] });
  const [group] = type.units;
  assert.equal(group.axis.max, 0);
  assert.equal(group.axis.zeroPercent, 100);
  assert.ok(group.axis.min <= -0.2);
  assert.ok(group.axis.step > 0 && group.axis.step < 1);
  assert.ok(group.axis.ticks.every(Number.isFinite));
  for (const row of group.rows) closeTo(row.actualBar.left + row.actualBar.width, 100);
});

test('empty, all-zero and unavailable data stay usable without fabricated quantities', () => {
  assert.deepEqual(buildDailyPlanChart(), []);
  assert.deepEqual(buildDailyPlanChart({ rows: [] }), []);
  const [zeroType] = buildDailyPlanChart({ rows: [{ unit: '台', planned: 0, actual: 0 }] });
  assert.equal(zeroType.label, '未分类任务');
  const [zero] = zeroType.units;
  assert.ok(zero.axis.max > zero.axis.min);
  assert.equal(zero.rows[0].actualBar.width, 0);
  const [unknownType] = buildDailyPlanChart({ rows: [{ unit: '', planned: NaN, actual: Infinity, status: '待核对' }] });
  const [unknown] = unknownType.units;
  assert.equal(unknown.rows[0].plannedBar, null);
  assert.equal(unknown.rows[0].actualBar, null);
  assert.equal(unknown.rows[0].status, '待核对');
});

test('v1 archives stay explicitly unclassified with original units and values', () => {
  const archived = { version: 'daily-plan-comparison.v1', date: '2026-09-28', rows: [
    { taskId: 'A', wbs: '7.2.1', name: '归档名称', unit: '套', planned: 60, actual: 10, readOnly: false, status: '未达成' },
    { taskId: 'B', wbs: '8.2.1', name: '原测试任务', unit: '项', planned: 6, actual: 2, readOnly: false, status: '未达成' },
  ] };
  const original = structuredClone(archived);
  const [group] = buildDailyPlanChart(archived);
  assert.equal(group.label, '历史任务（未记录类型）');
  assert.equal(group.units.length, 2);
  assert.deepEqual(group.units.map(unit => unit.rows[0].actual), [10, 2]);
  assert.equal(group.rows[0].name, '归档名称');
  assert.deepEqual(archived, original);
});

test('one unit never merges different task types and different units keep independent axes', () => {
  const groups = buildDailyPlanChart({ rows: [
    typed('A', '台', 100, 70), typed('B', '项', 6, 3),
    typed('C', '台', 10, 2, 'servers', '服务器部署'),
  ] });
  assert.deepEqual(groups.map(group => [group.key, group.rows.length]), [['robots', 2], ['servers', 1]]);
  assert.deepEqual(groups[0].units.map(group => group.unit), ['台', '项']);
  assert.ok(groups[0].units[0].axis.max >= 100);
  assert.ok(groups[0].units[1].axis.max < 100);
  assert.ok(groups[1].units[0].axis.max < 100);
  assert.deepEqual(groups.flatMap(group => group.units.flatMap(unit => unit.rows.map(row => row.taskId))).sort(), ['A', 'B', 'C']);
});

test('identically named plan types remain distinct and use frozen paths to identify them', () => {
  const rows = [
    { ...typed('A', '台', 5, 2, 'left', '安装调试'), taskTypePath: 'A 区 / 安装调试' },
    { ...typed('B', '台', 6, 1, 'right', '安装调试'), taskTypePath: 'B 区 / 安装调试' },
  ];
  const groups = buildDailyPlanChart({ rows });
  assert.deepEqual(groups.map(group => group.displayLabel), ['A 区 / 安装调试', 'B 区 / 安装调试']);
  const samePath = buildDailyPlanChart({ rows: ['one', 'two', 'three'].map(key => typed(key, '项', 1, 0, key, '检查')) });
  assert.equal(new Set(samePath.map(group => group.displayLabel)).size, 3);
});

test('v2 display uses frozen type metadata and leaves archived rows unchanged', () => {
  const archived = { version: 'daily-plan-comparison.v2', date: '2026-11-19', rows: [
    { ...typed('A', '台', 20, 10, 'plan:old-parent', '原调试类型'), name: '原任务名称' },
  ] };
  const original = structuredClone(archived);
  const [group] = buildDailyPlanChart(archived);
  assert.equal(group.key, 'plan:old-parent');
  assert.equal(group.label, '原调试类型');
  assert.deepEqual(archived, original);
});

test('type and unit selection restore the right page and safely reset stale dates or groups', () => {
  const groups = buildDailyPlanChart({ rows: [
    ...Array.from({ length: 8 }, (_, i) => typed('A' + i, '台', 20, 10)),
    typed('ITEM', '项', 6, 2), typed('GROUND', '米', 100, 90, 'ground', '地面施工'),
  ] });
  const view = { taskType: 'robots', unit: '台', page: 1, date: '2026-11-19' };
  const restored = resolveDailyPlanChartView(groups, view, '2026-11-19');
  assert.equal(restored.group.key, 'robots');
  assert.equal(restored.unit.key, '台');
  assert.deepEqual(restored.rows.map(row => row.taskId), ['A6', 'A7']);
  assert.equal(resolveDailyPlanChartView(groups, view, '2026-11-20').page, 0);
  assert.equal(resolveDailyPlanChartView(groups, { ...view, taskType: 'removed' }, view.date).page, 0);
  assert.equal(resolveDailyPlanChartView(groups, { ...view, unit: '米' }, view.date).unit.key, '台');
  const legacy = resolveDailyPlanChartView(groups, { unit: '米', page: 9 }, view.date);
  assert.equal(legacy.group.key, 'ground');
  assert.equal(legacy.page, 0);
  assert.deepEqual(resolveDailyPlanChartView([], view, view.date).rows, []);
});
