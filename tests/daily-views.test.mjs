import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo, TODAY } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import { migrateProject } from '../src/project-config.mjs';
import { snapshot } from '../src/domain.mjs';
import { buildDailyPlanChart, buildDailyPlanChartGroups, resolveDailyPlanChartView } from '../src/daily-plan-chart.mjs';
import { nodeGanttRows, ganttAxis } from '../src/node-gantt.mjs';

const demo = () => migrateProject(seedDeploymentDemo(makeDemo(), TODAY));

test('the all-types view puts every task on one page per unit and keeps type labels', () => {
  const d = demo();
  const snap = snapshot(d, new Date('2026-11-19T12:00:00Z'));
  const progress = { date: snap.date, version: 'daily-plan-comparison.v2', rows: [
    { taskId: 'A', wbs: '1.1', name: '货架安装', taskTypeKey: 'k1', taskTypeLabel: '货架安装', unit: '套', planned: 12, actual: 0 },
    { taskId: 'B', wbs: '2.1', name: '安全联调', taskTypeKey: 'k2', taskTypeLabel: '安全方案联调', unit: '项', planned: 2, actual: 1 },
    { taskId: 'C', wbs: '3.1', name: '货架贴码', taskTypeKey: 'k1', taskTypeLabel: '货架安装', unit: '套', planned: 4, actual: 4 },
  ] };
  const groups = buildDailyPlanChartGroups(progress);
  assert.equal(groups[0].key, '__all__');
  const view = resolveDailyPlanChartView(groups, {}, snap.date);
  assert.equal(view.group.key, '__all__');
  assert.deepEqual(view.unit.rows.map(row => row.taskId), ['A', 'C']);
  assert.equal(view.unit.rows[0].typeLabel, '货架安装');
  const other = resolveDailyPlanChartView(groups, { taskType: 'k2', unit: '项' }, snap.date);
  assert.deepEqual(other.unit.rows.map(row => row.taskId), ['B']);
});

test('one-type progress has no extra all-types entry', () => {
  const groups = buildDailyPlanChartGroups({ rows: [{ taskId: 'A', taskTypeKey: 'k', taskTypeLabel: 'X', unit: '套', planned: 1, actual: 0 }] });
  assert.equal(groups.length, 1);
  assert.notEqual(groups[0].key, '__all__');
});

test('node timeline lists every major node with planned and actual windows on one shared axis', () => {
  const d = demo();
  const snap = snapshot(d, new Date('2026-11-19T12:00:00Z'));
  const rows = nodeGanttRows(d, snap);
  assert.equal(rows.length, 10);
  const withPlan = rows.filter(row => row.plannedStart && row.plannedFinish);
  assert.ok(withPlan.length >= 8);
  const axis = ganttAxis(rows, snap.date);
  for (const row of withPlan) {
    const bar = axis.bar(row.plannedStart, row.plannedFinish);
    assert.ok(bar.left >= 0 && bar.left + bar.width <= 100.0001, `${row.name} stays inside the axis`);
  }
  const ongoing = rows.find(row => row.actualStart && !row.done);
  if (ongoing) assert.equal(ongoing.actualEnd, snap.date);
});
