import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDailyCumulativeGroups, resolveDailyCumulativeView } from '../src/daily-cumulative-progress.mjs';

test('cumulative quantities retain each unit, total target and independent daily context', () => {
  const snap = { deployments: [
    { task_id: 'RACK', unit: '套', target: 60, confirmed: 46, today: 18 },
    { task_id: 'FLOOR', unit: '米', target: 300, confirmed: 300, today: 100 },
    { task_id: 'ROBOT', unit: '台', target: 24, confirmed: 24, today: 6 },
    { task_id: 'RACK-2', unit: '套', target: 12, confirmed: 8, today: -2 },
  ], tests: [{ task_id: 'TEST', unit: '项', target: 6, confirmed: 4, planned_today: 3 }] };
  const groups = buildDailyCumulativeGroups(snap, 'deployments');
  assert.deepEqual(groups.map(group => [group.unit, group.rows.length]), [['套', 2], ['米', 1], ['台', 1]]);
  assert.deepEqual(groups[0].rows.map(row => [row.planned, row.actual, row.auxValue, row.auxLabel]),
    [[60, 46, 18, '当日净完成'], [12, 8, -2, '当日净完成']]);
  assert.ok(groups[0].axis.max >= 60 && groups[0].axis.max < 300);
  assert.ok(groups[1].axis.max >= 300);
  const row = buildDailyCumulativeGroups(snap, 'tests')[0].rows[0];
  assert.deepEqual([row.planned, row.actual, row.auxValue, row.auxLabel], [6, 4, 3, '当日日目标']);
});

test('frozen task labels and legacy fallbacks never invent missing units or navigation IDs', () => {
  const snap = { tests: [
    { task_id: 'FROZEN', name: '行内名称', unit: '台', target: 5, confirmed: 2 },
    { task_id: 'INLINE', name: '原任务', scope: '原范围', unit: '项', target: 3, confirmed: 1 },
    { task_id: 'COMPLETED', target: 1, confirmed: 1 },
    { task_id: 'OLD', confirmed: 0 },
  ], nodes: [
    { major_no: 7, node_id: 'ROOT-7', name: '归档实施节点', planned: 8, completed: 9 },
    { major_no: 8, planned: 1, completed: 0 },
    { major_no: 8, planned: 0, completed: 0 },
    { planned: 0 },
  ] };
  const labels = { FROZEN: { name: '冻结名称', scope: '冻结范围', unit: '组' } };
  const confirmed = [{ task_id: 'COMPLETED', name: '完成时名称', area: '完成时区域', unit: '套' }];
  const groups = buildDailyCumulativeGroups(snap, 'tests', labels, confirmed);
  assert.deepEqual(groups.map(group => group.key), ['组', '项', '']);
  assert.deepEqual(groups[0].rows.map(row => [row.label, row.scope, row.unit]), [['冻结名称', '冻结范围', '组']]);
  assert.deepEqual(groups[1].rows.map(row => [row.label, row.scope]), [['原任务', '原范围']]);
  assert.deepEqual(groups[2].rows.map(row => [row.label, row.scope, row.unit]),
    [['完成时名称', '完成时区域', ''], ['OLD', '', '']]);
  const nodes = buildDailyCumulativeGroups(snap, 'nodes')[0].rows;
  assert.equal(nodes[0].label, '07 归档实施节点');
  assert.equal(nodes[0].taskId, 'ROOT-7');
  assert.equal(nodes[1].label, '08 系统联调');
  assert.equal(nodes[1].taskId, '');
  assert.equal(nodes[3].label, '未命名节点');
  assert.equal(new Set(nodes.map(row => row.key)).size, 4);
});

test('known zeros, above-plan progress and missing numeric fields keep different meanings', () => {
  const snap = { nodes: [
    { node_id: 'A', planned: 2, completed: 5, blocked: 0 },
    { node_id: 'B', planned: 0, completed: 0 },
    { node_id: 'C', planned: null, completed: Infinity, blocked: NaN },
  ], tests: [
    { task_id: 'OLD', target: undefined, confirmed: 0 },
    { task_id: 'DECIMAL', unit: '项', target: 2.5, confirmed: 3.25, planned_today: 0 },
  ] };
  const nodes = buildDailyCumulativeGroups(snap, 'nodes')[0];
  assert.deepEqual(nodes.rows.map(row => [row.planned, row.actual, row.blocked]), [[2, 5, 0], [0, 0, null], [null, null, null]]);
  assert.ok(nodes.axis.max >= 5);
  const tests = buildDailyCumulativeGroups(snap, 'tests');
  assert.deepEqual([tests[0].rows[0].planned, tests[0].rows[0].actual, tests[0].rows[0].auxValue], [null, 0, null]);
  assert.equal(tests[1].rows[0].actual, 3.25);
  assert.equal(tests[1].rows[0].auxValue, 0);
  assert.deepEqual(buildDailyCumulativeGroups(undefined, 'nodes'), []);
  assert.deepEqual(buildDailyCumulativeGroups({ tests: [] }, 'tests'), []);
  assert.deepEqual(buildDailyCumulativeGroups({ deployments: [] }, 'unsupported'), []);
});

test('pagination keeps the full unit-group axis and restores a page only for the same date and unit', () => {
  const snap = { tests: Array.from({ length: 8 }, (_, i) => ({ task_id: 'T' + i, unit: '项', target: i === 7 ? 100 : 2, confirmed: 1 })) };
  snap.tests.push({ task_id: 'OTHER', unit: '台', target: 3, confirmed: 1 });
  const groups = buildDailyCumulativeGroups(snap, 'tests');
  const view = { unit: '项', page: 1, date: '2026-11-19' };
  const current = resolveDailyCumulativeView(groups, view, view.date);
  assert.deepEqual(current.rows.map(row => row.taskId), ['T6', 'T7']);
  assert.equal(current.pages, 2);
  assert.equal(current.page, 1);
  assert.equal(current.group, groups[0]);
  assert.ok(current.group.axis.max >= 100);
  assert.equal(resolveDailyCumulativeView(groups, { ...view, page: 0 }, view.date).group.axis, current.group.axis);
  assert.equal(resolveDailyCumulativeView(groups, view, '2026-11-20').page, 0);
  assert.equal(resolveDailyCumulativeView(groups, { ...view, date: undefined }, view.date).page, 0);
  assert.equal(resolveDailyCumulativeView(groups, { ...view, unit: '缺失' }, view.date).page, 0);
  assert.equal(resolveDailyCumulativeView(groups, { ...view, page: 999 }, view.date).page, 1);
  assert.deepEqual(resolveDailyCumulativeView([], view, view.date), { group: undefined, pages: 1, page: 0, rows: [] });
});

test('display grouping and page selection do not mutate the selected snapshot or frozen labels', () => {
  const snap = { tests: [{ task_id: 'A', unit: '项', target: 4, confirmed: 2, planned_today: 1 }] };
  const labels = { A: { name: '归档名称', scope: '原范围', unit: '项' } };
  const completed = [{ task_id: 'A', name: '原完成名称' }];
  const before = structuredClone({ snap, labels, completed });
  const groups = buildDailyCumulativeGroups(snap, 'tests', labels, completed);
  resolveDailyCumulativeView(groups, { unit: '项', page: 1, date: '2026-11-19' }, '2026-11-19');
  assert.deepEqual({ snap, labels, completed }, before);
  assert.notEqual(groups[0].rows[0], snap.tests[0]);
});
