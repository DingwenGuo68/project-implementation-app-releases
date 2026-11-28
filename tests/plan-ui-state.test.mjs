import test from 'node:test';
import assert from 'node:assert/strict';
import { filterGanttExportTasks, selectDraftPlanParent } from '../src/plan-ui-state.mjs';
import { blankProject, savePlanNode } from '../src/project-config.mjs';

test('editing an alias keeps the searched row until blur and preserves source names and selection', () => {
  const tasks = [{ task_id: 'A', name: '入网检查', wbs: '7.6.1', owner_name: '李工' }];
  const selected = new Set(['A']), original = structuredClone(tasks);
  const options = { query: 'Robot', selected, nameOverrides: { A: 'Robot network' } };
  assert.equal(filterGanttExportTasks(tasks, options).length, 1);
  for (const text of ['', 'A', 'AG', 'AGV']) {
    options.nameOverrides.A = text;
    assert.deepEqual(filterGanttExportTasks(tasks, { ...options, editingNameId: 'A' }), tasks);
  }
  assert.deepEqual(filterGanttExportTasks(tasks, options), []);
  assert.deepEqual(filterGanttExportTasks(tasks, { ...options, query: 'AGV' }), tasks);
  assert.deepEqual(tasks, original);
  assert.deepEqual([...selected], ['A']);
});

test('a focused alias stays on the same filtered page while each character is entered', () => {
  const tasks = Array.from({ length: 34 }, (_, index) => ({ task_id: `A${index}`, name: `检查${index}`, wbs: `7.${index + 1}` }));
  const nameOverrides = Object.fromEntries(tasks.map(t => [t.task_id, 'Robot check']));
  nameOverrides.A31 = 'A';
  const options = { query: 'Robot', nameOverrides, editingNameId: 'A31' };
  const rows = filterGanttExportTasks(tasks, options);
  assert.equal(rows.length, 34);
  assert.equal(rows[31].task_id, 'A31');
  assert.ok(rows.slice(30, 60).some(t => t.task_id === 'A31'));
  assert.equal(filterGanttExportTasks(tasks, { ...options, editingNameId: null }).length, 33);
});

test('keeping an alias editor visible never bypasses the selected-only view', () => {
  const tasks = [{ task_id: 'A', name: '检查A' }, { task_id: 'B', name: '检查B' }];
  const result = filterGanttExportTasks(tasks, { view: 'selected', selected: new Set(['B']),
    query: 'unmatched', editingNameId: 'A' });
  assert.deepEqual(result, []);
});

test('new actions inherit a chosen parent window instead of widening it to the project defaults', () => {
  const d = blankProject('新任务默认日期');
  Object.assign(d.project, { planned_start: '2026-09-01', planned_finish: '2026-10-31' });
  const root = savePlanNode(d, { name: '现场实施', planned_start: '2026-09-01', planned_finish: '2026-10-31' });
  const parent = savePlanNode(d, { name: '软件部署', parent_id: root.task_id, node_type: '小节点',
    planned_start: '2026-10-01', planned_finish: '2026-10-05' });
  const initial = { name: '新检查', node_type: '实施动作', parent_id: null,
    planned_start: d.project.planned_start, planned_finish: d.project.planned_finish };
  const original = structuredClone(initial), originalParent = structuredClone(parent);
  const draft = selectDraftPlanParent(initial, parent);
  savePlanNode(d, draft);
  assert.equal(draft.planned_start, '2026-10-01');
  assert.equal(draft.planned_finish, '2026-10-05');
  assert.deepEqual(parent, originalParent);
  assert.deepEqual(initial, original);
});

test('changing the parent updates only untouched date fields, including preserving an explicitly cleared start', () => {
  const parent = { task_id: 'P', planned_start: '2026-10-01', planned_finish: '2026-10-05' };
  for (const start of ['2026-09-29', '']) {
    const draft = { name: '新动作', planned_start: start, planned_finish: '2026-10-31' };
    const result = selectDraftPlanParent(draft, parent, { planned_start: true });
    assert.equal(result.planned_start, start);
    assert.equal(result.planned_finish, '2026-10-05');
  }
  const both = { name: '新动作', planned_start: '2026-09-29', planned_finish: '2026-10-09' };
  const result = selectDraftPlanParent(both, parent, { planned_start: true, planned_finish: true });
  assert.equal(result.planned_start, both.planned_start);
  assert.equal(result.planned_finish, both.planned_finish);
});

test('reparenting an existing task preserves its schedule while a new deadline-only child does not invent a start', () => {
  const parent = { task_id: 'P', planned_finish: '2026-10-05' };
  const existing = { task_id: 'A', parent_id: 'OLD', planned_start: '2026-09-29', planned_finish: '2026-10-09' };
  assert.deepEqual(selectDraftPlanParent(existing, parent), { ...existing, parent_id: 'P' });
  const next = selectDraftPlanParent({ planned_start: '2026-09-01', planned_finish: '2026-10-31' }, parent);
  assert.equal(next.planned_start, '');
  assert.equal(next.planned_finish, '2026-10-05');
});
