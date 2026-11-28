import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject, savePlanNode } from '../src/project-config.mjs';
import { configureDeployment, planDeploymentDay, recordDeployment } from '../src/deployment.mjs';
import { taskProgressRows, delayedTaskIds } from '../src/task-progress.mjs';

// Mon 2026-11-16 .. Fri 2026-11-20 = 5 working days.
function project() {
  const d = blankProject();
  d.members.push({ member_id: 'M', name: '实施 A' });
  const add = (name, start, finish, target) => {
    const node = savePlanNode(d, { name, execution_role: '直接执行', planned_start: start, planned_finish: finish });
    return configureDeployment(d, { task_id: node.task_id, name, mode: 'quantity', target, unit: '套', owner_id: 'M', planned_start: start, planned_finish: finish });
  };
  return { d, add };
}

test('time-based expectation: halfway through the window with little done is behind', () => {
  const { d, add } = project();
  const t = add('货架安装', '2026-11-16', '2026-11-20', 100);
  recordDeployment(d, t.task_id, { quantity: 10, date: '2026-11-17', performer: 'M' }, '2026-11-18');
  recordDeployment(d, t.task_id, { quantity: 5, date: '2026-11-18', performer: 'M' }, '2026-11-18');
  const [row] = taskProgressRows(d, '2026-11-18');
  assert.equal(row.basis, '按时间');
  assert.equal(row.expected, 60);           // 3 of 5 working days
  assert.equal(row.done, 15);
  assert.equal(row.today, 5);
  assert.equal(row.status, 'behind');
  assert.deepEqual(delayedTaskIds([row]), [t.task_id]);
});

test('daily targets, when present, set the expectation instead of time', () => {
  const { d, add } = project();
  const t = add('地码', '2026-11-16', '2026-11-20', 100);
  planDeploymentDay(d, t.task_id, '2026-11-16', 5);
  planDeploymentDay(d, t.task_id, '2026-11-17', 5);
  recordDeployment(d, t.task_id, { quantity: 10, date: '2026-11-17', performer: 'M' }, '2026-11-17');
  const [row] = taskProgressRows(d, '2026-11-17');
  assert.equal(row.basis, '日计划');
  assert.equal(row.expected, 10);
  assert.equal(row.status, 'ok');
});

test('past the planned finish and not done is overdue and listed first; finished tasks go last', () => {
  const { d, add } = project();
  const late = add('划线', '2026-11-16', '2026-11-18', 10);
  const fine = add('贴码', '2026-11-16', '2026-11-30', 10);
  const done = add('清点', '2026-11-16', '2026-11-18', 2);
  recordDeployment(d, done.task_id, { quantity: 2, date: '2026-11-17', performer: 'M' }, '2026-11-17');
  recordDeployment(d, fine.task_id, { quantity: 4, date: '2026-11-19', performer: 'M' }, '2026-11-20');
  const rows = taskProgressRows(d, '2026-11-20');
  assert.equal(rows[0].taskId, late.task_id);
  assert.equal(rows[0].status, 'overdue');
  assert.equal(rows[0].overdueDays, 2);
  assert.equal(rows.at(-1).status, 'done');
});

test('tasks that have not started and have no progress are left out', () => {
  const { d, add } = project();
  add('后续', '2026-11-25', '2026-11-30', 10);
  assert.equal(taskProgressRows(d, '2026-11-20').length, 0);
});
