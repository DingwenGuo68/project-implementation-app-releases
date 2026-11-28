import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject, previewDirectRootSplit, recordDirectRootProgress, savePlanNode, splitDirectRoot } from '../src/project-config.mjs';
import { dailyReferences } from '../src/daily-references.mjs';
import { applyDeploymentBatch } from '../src/deployment-batch.mjs';
import { deploymentProgress, finishDeployment, recordDeployment } from '../src/deployment.mjs';
import { leafTasks, metrics, snapshot, taskState } from '../src/domain.mjs';
import { filterCompletedPlanRows } from '../src/plan-view.mjs';
import { holdProgress } from '../src/progress-impact.mjs';

const date = '2026-09-28';
const dates = { planned_start: date, planned_finish: date };
const newRoot = (d, input = {}) => savePlanNode(d, { name: '签署验收单', node_type: '大节点', ...dates, ...input });

test('direct root executes once and existing empty summary stays a summary', () => {
  const d = blankProject();
  const oldRoot = newRoot(d, { name: '部署阶段' });
  delete oldRoot.execution_role;
  const direct = newRoot(d, { execution_role: '直接执行' });
  assert.throws(() => savePlanNode(d, { name: '子动作', parent_id: direct.task_id, ...dates }), /先拆分/);
  assert.throws(() => recordDirectRootProgress(d, direct.task_id, '2026-09-29', date), /不能晚于/);
  recordDirectRootProgress(d, direct.task_id, date, date);
  assert.equal(taskState(direct, d).status, '进行中');
  savePlanNode(d, { ...direct, status: '已完成', actual_finish: date });
  assert.equal(taskState(oldRoot, d).group, true);
  assert.deepEqual(leafTasks(d).map(row => row.task_id), [direct.task_id]);
  assert.equal(metrics(d, date).completed, 1);
  assert.equal(dailyReferences(d, date).implementation.filter(row => row.id === 'task:' + direct.task_id).length, 1);
  assert.deepEqual(filterCompletedPlanRows(d.tasks, new Set([direct.task_id])).rows, [oldRoot]);
});

test('split preview is read-only and confirmation moves the same completed action and its references', () => {
  const d = blankProject();
  const action = newRoot(d, { execution_role: '直接执行', status: '已完成', actual_start: date, actual_finish: date });
  d.issues.push({ issue_id: 'ISSUE', status: '待处理', occurred_at: date });
  d.links.push({ source_type: 'issues', source_id: 'ISSUE', target_type: 'tasks', target_id: action.task_id, status: '有效', relation: '关联' });
  d.daily_records.push({ record_id: 'DAY', task_id: action.task_id });
  d.custom_fields.push({ entity_type: 'tasks', entity_id: action.task_id, value: '已核对' });
  const before = structuredClone(d);
  assert.throws(() => savePlanNode(d, { ...action, execution_role: '汇总阶段' }), /请使用「拆分/);
  const preview = previewDirectRootSplit(d, action.task_id, '项目验收');
  assert.deepEqual(d, before);
  assert.equal(preview.history.records, 2);
  assert.equal(preview.history.links, 1);
  assert.equal(preview.action.wbs, '1.1');
  const result = splitDirectRoot(d, action.task_id, '项目验收');
  assert.equal(result.stage.wbs, '1');
  assert.equal(result.action.task_id, before.tasks[0].task_id);
  assert.equal(action.parent_id, result.stage.task_id);
  assert.equal(action.actual_finish, date);
  assert.equal(taskState(result.stage, d).status, '已完成');
  assert.equal(metrics(d, date).completed, 1);
  assert.equal(snapshot(d, new Date(date + 'T12:00:00Z')).nodes[0].completed, 1);
  assert.equal(dailyReferences(d, date).implementation.length, 1);
  for (const key of ['issues', 'links', 'daily_records', 'custom_fields', 'reports', 'baseline'])
    assert.deepEqual(d[key], before[key]);
  holdProgress(d, 'ISSUE', action.task_id);
  assert.equal(taskState(action, d).status, '待复核');
  assert.equal(metrics(d).completed, 0);
});

test('configured direct root retains quantity facts and readiness when split', () => {
  const d = blankProject();
  d.members.push({ member_id: 'TECH', name: '李工' });
  const action = newRoot(d, { execution_role: '直接执行', owner_id: 'TECH', owner_name: '李工' });
  assert.equal(applyDeploymentBatch(d, [{ task_id: action.task_id, mode: 'quantity', target: 1, unit: '套' }]).readyCount, 1);
  assert.equal(action.parent_id, null);
  assert.equal(action.node_type, '大节点');
  recordDeployment(d, action.task_id, { quantity: 1, date, performer: 'TECH' }, date);
  finishDeployment(d, action.task_id, date, date);
  const facts = structuredClone(d.quantities);
  const { stage, action: moved } = splitDirectRoot(d, action.task_id, '项目验收');
  assert.deepEqual(d.quantities, facts);
  assert.equal(deploymentProgress(d, moved).completed, 1);
  assert.equal(taskState(stage, d).status, '已完成');
  assert.equal(metrics(d, date).completed, 1);
});
