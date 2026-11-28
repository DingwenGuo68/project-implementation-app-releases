import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo, TODAY } from '../src/data.mjs';
import { taskState, metrics, snapshot, blocks, validateTask } from '../src/domain.mjs';
import { saveIssue, releaseLink, recordVerification } from '../src/linked-work.mjs';
import { savePlanNode } from '../src/project-config.mjs';
import {
  PROGRESS_HOLD, progressHolds, currentTaskStatus, currentTaskFinish,
  holdProgress, restoreProgress, assertCompletionReady,
} from '../src/progress-impact.mjs';
import {
  seedDeploymentDemo, deploymentItems, deploymentProgress, confirmation,
  recordDeployment, finishDeployment,
} from '../src/deployment.mjs';

function oneCompletedAction() {
  const d = makeDemo();
  const action = d.tasks.find(t => t.task_id === 'A1');
  const parent = d.tasks.find(t => t.task_id === action.parent_id);
  const root = d.tasks.find(t => t.task_id === parent.parent_id);
  d.tasks = [root, parent, action];
  d.links = [];
  d.issues = [];
  return d;
}
const task = (d, id = 'A1') => d.tasks.find(t => t.task_id === id);
test('removed or cancelled tasks reject completion without modifying history', () => {
  for (const change of [{ applicability: '不适用' }, { status: '已取消' }]) {
    const data = makeDemo();
    const original = task(data, 'A5');
    Object.assign(original, change);
    const baseline = structuredClone(data);
    const proposed = { ...original, applicability: '适用', status: '已完成', actual_start: TODAY, actual_finish: TODAY };
    assert.throws(() => assertCompletionReady(data, original.task_id), /仅可查看历史/);
    assert.throws(() => validateTask(proposed, data), /仅可查看历史/);
    assert.throws(() => savePlanNode(data, proposed), /仅可查看历史/);
    assert.deepEqual(data, baseline);
  }
});
function issue(d, extra = {}) {
  return saveIssue(d, {
    title: '输送线安装后异常', description: '安装已完成，但运行条件需要重新核验',
    proposer_name: '李工', owner_name: '王工', severity: 'P2', status: '待处理',
    occurred_at: '2026-09-22', impact_scope: '输送线联调', _taskIds: ['A1'],
    ...extra,
  });
}
function close(d, i, when = TODAY) {
  return saveIssue(d, { ...i, status: '已关闭', resolved_at: when, closed_at: when });
}
function held(d, extra = {}) {
  const i = issue(d, { _progressHoldTaskIds: ['A1'], ...extra });
  return { i, link: progressHolds(d, 'A1').find(l => l.source_id === i.issue_id) };
}

test('explicit progress impact preserves original tasks, quantities and test confirmations', () => {
  const d = oneCompletedAction();
  const facts = structuredClone({ tasks: d.tasks, quantities: d.quantities, tests: d.tests });
  const { i, link } = held(d);
  assert.equal(d.issues.length, 1);
  assert.equal(link.relation, PROGRESS_HOLD);
  assert.equal(link.source_id, i.issue_id);
  assert.deepEqual({ tasks: d.tasks, quantities: d.quantities, tests: d.tests }, facts);
  assert.equal(task(d).status, '已完成');
  assert.equal(task(d).actual_finish, '2026-09-23');
  assert.equal(taskState(task(d), d).status, '待复核');
  assert.equal(taskState(task(d), d).recordedFinish, '2026-09-23');
  assert.equal(taskState(task(d), d).finish, null);
});

test('ordinary issue association does not change progress or create a blocker', () => {
  const d = oneCompletedAction();
  const before = metrics(d);
  issue(d);
  assert.equal(progressHolds(d).length, 0);
  assert.equal(blocks(d).length, 0);
  assert.equal(taskState(task(d), d).status, '已完成');
  assert.equal(metrics(d).completed, before.completed);
  assert.equal(metrics(d).late, before.late);
});

test('parent state, current metrics and numeric snapshot use the same readiness', () => {
  const d = oneCompletedAction();
  const p = task(d, 'TPL-7.6'), root = task(d, 'TPL-7');
  assert.equal(taskState(p, d).status, '已完成');
  assert.equal(taskState(root, d).status, '已完成');
  assert.equal(metrics(d).completed, 1);
  const archived = snapshot(d), archivedText = JSON.stringify(archived);
  held(d);
  assert.notEqual(taskState(p, d).status, '已完成');
  assert.notEqual(taskState(root, d).status, '已完成');
  assert.equal(taskState(p, d).finish, null);
  assert.equal(taskState(root, d).recordedFinish, '2026-09-23');
  assert.equal(metrics(d).completed, 0);
  assert.equal(metrics(d).late, 1);
  assert.equal(snapshot(d).nodes[0].completed, 0);
  assert.equal(JSON.stringify(archived), archivedText);
});

test('historical completion changes only within the effective progress-impact interval', () => {
  const d = oneCompletedAction(), { i, link } = held(d);
  link.effective_date = '2026-09-24';
  assert.equal(currentTaskStatus(task(d), d, '2026-09-23'), '已完成');
  assert.equal(metrics(d, '2026-09-23').completed, 1);
  assert.equal(metrics(d, '2026-09-24').completed, 0);
  close(d, i, '2026-09-26');
  restoreProgress(d, link.link_id, '2026-09-27', '复测确认可正常联调', '李工');
  assert.equal(progressHolds(d, 'A1', '2026-09-26').length, 1);
  assert.equal(metrics(d, '2026-09-26').completed, 0);
  assert.equal(progressHolds(d, 'A1', '2026-09-27').length, 0);
  assert.equal(metrics(d, '2026-09-27').completed, 1);
  assert.equal(metrics(d, '2026-09-23').completed, 1);
  assert.equal(currentTaskFinish(task(d), d), '2026-09-27');
  assert.equal(task(d).actual_finish, '2026-09-23');
});

test('restoring one of two issues does not restore shared action prematurely', () => {
  const d = oneCompletedAction(), first = held(d), second = held(d, { title: '另一项质量问题' });
  assert.equal(progressHolds(d, 'A1').length, 2);
  close(d, first.i);
  restoreProgress(d, first.link.link_id, TODAY, '第一项复测通过', '李工');
  assert.equal(progressHolds(d, 'A1').length, 1);
  assert.equal(currentTaskStatus(task(d), d), '待复核');
  assert.equal(metrics(d).completed, 0);
  close(d, second.i);
  assert.equal(currentTaskStatus(task(d), d), '待复核');
  restoreProgress(d, second.link.link_id, TODAY, '第二项复测通过', '王工');
  assert.equal(currentTaskStatus(task(d), d), '已完成');
  assert.equal(metrics(d).completed, 1);
});

test('resolved or closed issue alone does not restore progress; restoration requires person and basis', () => {
  const d = oneCompletedAction(), { i, link } = held(d);
  saveIssue(d, { ...i, status: '已解决', resolved_at: TODAY });
  assert.throws(() => restoreProgress(d, link.link_id, TODAY, '验证通过', '李工'), /先关闭/);
  close(d, i);
  assert.equal(currentTaskStatus(task(d), d), '待复核');
  assert.throws(() => restoreProgress(d, link.link_id, TODAY, ' ', '李工'), /复核依据/);
  assert.throws(() => restoreProgress(d, link.link_id, TODAY, '验证通过', '不存在的人'), /实施人员/);
  assert.throws(() => restoreProgress(d, link.link_id, TODAY, '验证通过', '客户联系人'), /实施人员/);
  restoreProgress(d, link.link_id, TODAY, '实际运行复核通过', '李工');
  assert.equal(d.journal.at(-1).performer_name, '李工');
  assert.equal(d.journal.at(-1).link_id, link.link_id);
});

test('same business-day restoration accepts an ISO datetime closing timestamp', () => {
  const d = oneCompletedAction(), { i, link } = held(d);
  close(d, i, `${TODAY}T10:00:00+02:00`);
  assert.doesNotThrow(() => restoreProgress(d, link.link_id, TODAY, '当日复核通过', '李工'));
  assert.equal(currentTaskStatus(task(d), d), '已完成');
});

test('restoration rejects malformed date and leaves the link unchanged', () => {
  const d = oneCompletedAction(), { i, link } = held(d);
  link.effective_date = '2026-09-24';
  close(d, i, '2026-09-26');
  const before = structuredClone(link);
  assert.throws(() => restoreProgress(d, link.link_id, '2026-09-27x', '验证通过', '李工'), /有效恢复日期/);
  assert.deepEqual(link, before);
});

test('restoration rejects dates before issue closure and future dates', () => {
  const d = oneCompletedAction(), { i, link } = held(d);
  link.effective_date = '2026-09-24';
  close(d, i, '2026-09-27');
  assert.throws(() => restoreProgress(d, link.link_id, '2026-09-26', '验证通过', '李工'), /关闭日期/);
  assert.throws(() => restoreProgress(d, link.link_id, '2026-09-29', '验证通过', '李工'), /有效恢复日期/);
});

test('generic relationship release cannot bypass progress recheck', () => {
  const d = oneCompletedAction(), { i, link } = held(d);
  close(d, i);
  const before = structuredClone(link);
  assert.throws(() => releaseLink(d, link.link_id, TODAY, '尝试直接解除'), /确认恢复进度/);
  assert.deepEqual(link, before);
  assert.throws(() => assertCompletionReady(d, 'A1'), /待复核/);
});

test('duplicate progress-impact selection reuses one effective relationship', () => {
  const d = oneCompletedAction(), { i, link } = held(d);
  const reused = holdProgress(d, i.issue_id, 'A1', '重复选择');
  assert.equal(reused.link_id, link.link_id);
  saveIssue(d, { ...i, _taskIds: ['A1'], _progressHoldTaskIds: ['A1'] });
  assert.equal(progressHolds(d, 'A1').length, 1);
});

test('progress impact rejects aggregate, inactive and closed-issue targets', () => {
  const d = oneCompletedAction(), i = issue(d);
  assert.throws(() => holdProgress(d, i.issue_id, 'TPL-7.6'), /具体任务/);
  assert.throws(() => holdProgress(d, i.issue_id, 'missing'), /具体任务/);
  task(d).applicability = '不适用';
  assert.throws(() => holdProgress(d, i.issue_id, 'A1'), /具体任务/);
  task(d).applicability = '适用';
  close(d, i);
  assert.throws(() => holdProgress(d, i.issue_id, 'A1'), /尚未关闭/);
});

test('task completion edits cannot bypass recheck, while neutral plan edits preserve historical completion', () => {
  const d = makeDemo(), pending = task(d, 'A2');
  issue(d, { _taskIds: ['A2'], _progressHoldTaskIds: ['A2'] });
  assert.throws(() => validateTask({ ...pending, status: '已完成', actual_finish: TODAY }, d), /待复核/);
  const done = oneCompletedAction();
  held(done);
  assert.doesNotThrow(() => validateTask({ ...task(done), notes: '只补充说明' }, done));
  assert.throws(() => validateTask({ ...task(done), actual_finish: TODAY }, done), /待复核/);
  assert.throws(() => validateTask({ ...task(done), status: '进行中' }, done), /保留原完成记录/);
});

test('plan-node save cannot change stored completion while a recheck is effective', () => {
  const d = oneCompletedAction();
  held(d);
  const before = structuredClone(d.tasks);
  assert.throws(() => savePlanNode(d, { ...task(d), status: '进行中' }), /保留原完成记录/);
  assert.throws(() => savePlanNode(d, { ...task(d), actual_finish: TODAY }), /待复核/);
  assert.deepEqual(d.tasks, before);
  assert.doesNotThrow(() => savePlanNode(d, { ...task(d), name: '开箱检查（补充名称）' }));
  assert.equal(task(d).actual_finish, '2026-09-23');
  assert.equal(currentTaskStatus(task(d), d), '待复核');
});

test('verification completion cannot bypass recheck or create an extra completion event', () => {
  const d = oneCompletedAction();
  held(d);
  const events = structuredClone(d.quantities);
  assert.throws(() => recordVerification(d, 'tasks', 'A1', {
    date: TODAY, performer: '李工', result: '通过', confirm: true, notes: '尝试绕过恢复入口',
  }), /待复核/);
  assert.deepEqual(d.quantities, events);
  assert.equal(task(d).actual_finish, '2026-09-23');
});

test('completed deployment quantity cannot bypass recheck and every per-device confirmation survives', () => {
  const d = seedDeploymentDemo(makeDemo(), TODAY), t = task(d, 'A2');
  const remaining = deploymentItems(d, t.task_id).filter(c => !confirmation(d, c));
  recordDeployment(d, t.task_id, { date: TODAY, performer: 'U2', item_ids: remaining.map(c => c.record_id) }, TODAY);
  assert.equal(deploymentProgress(d, t).completed, 100);
  const quantities = structuredClone(d.quantities), tests = structuredClone(d.tests);
  const i = issue(d, { _taskIds: ['A2'], _progressHoldTaskIds: ['A2'] });
  assert.throws(() => finishDeployment(d, t.task_id, TODAY, TODAY), /待复核/);
  assert.equal(deploymentProgress(d, t).completed, 100);
  assert.equal(deploymentItems(d, t.task_id).filter(c => confirmation(d, c)).length, 100);
  assert.deepEqual(d.quantities, quantities);
  assert.deepEqual(d.tests, tests);
  close(d, i);
  const link = progressHolds(d, t.task_id).find(l => l.source_id === i.issue_id);
  restoreProgress(d, link.link_id, TODAY, '100台实际检查确认', '李工');
  assert.throws(() => finishDeployment(d, t.task_id, TODAY, TODAY), /解除阻隔/);
  releaseLink(d, 'L1', TODAY, '独立检查网络条件，确认可完成');
  finishDeployment(d, t.task_id, TODAY, TODAY);
  assert.equal(t.status, '已完成');
  assert.deepEqual(d.quantities, quantities);
});

test('recheck restores current completion without duplicating completion facts or releasing independent blockers', () => {
  const d = oneCompletedAction(), { i, link } = held(d, { _blockingTaskIds: ['A1'] });
  const quantities = structuredClone(d.quantities);
  const todayCount = metrics(d).today, originalDayCount = metrics(d, '2026-09-23').today;
  assert.equal(blocks(d).length, 1);
  close(d, i);
  restoreProgress(d, link.link_id, TODAY, '运行复核通过', '李工');
  assert.equal(metrics(d).completed, 1);
  assert.equal(metrics(d).today, todayCount);
  assert.equal(metrics(d, '2026-09-23').today, originalDayCount);
  assert.equal(task(d).actual_finish, '2026-09-23');
  assert.deepEqual(d.quantities, quantities);
  assert.equal(blocks(d).length, 1);
  const blocker = blocks(d)[0];
  releaseLink(d, blocker.link_id, TODAY, '联调条件另行确认满足');
  assert.equal(blocks(d).length, 0);
});

test('both hardware completion modes reject active task blockers without changing any facts', () => {
  for (const category of ['设备部署', '硬件实施']) {
    const d = makeDemo(); task(d, 'A2').category = category;
    const before = structuredClone(d);
    assert.throws(() => assertCompletionReady(d, 'A2'), /解除阻隔后再确认完成/);
    assert.deepEqual(d, before);
  }
});

test('hardware guard distinguishes exact task and issue relation types', () => {
  const variants = [
    { target_type: 'milestones' },
    { target_id: 'A3' },
    { source_type: 'devices' },
    { relation: '关联' },
    { relation: '影响' },
    { status: '已解除', released_date: TODAY },
  ];
  for (const variant of variants) {
    const d = makeDemo(); task(d, 'A2').category = '硬件实施';
    Object.assign(d.links.find(l => l.link_id === 'L1'), variant);
    assert.doesNotThrow(() => assertCompletionReady(d, 'A2'), JSON.stringify(variant));
  }
});

test('closed blocking problem still requires a separate release while void problems follow existing exclusions', () => {
  const d = makeDemo(); task(d, 'A2').category = '硬件实施';
  d.issues.find(i => i.issue_id === 'I1').status = '已关闭';
  assert.throws(() => assertCompletionReady(d, 'A2'), /解除阻隔/);
  releaseLink(d, 'L1', TODAY, '实际现场条件已恢复');
  assert.doesNotThrow(() => assertCompletionReady(d, 'A2'));
  const voided = makeDemo(); task(voided, 'A2').category = '硬件实施';
  voided.issues.find(i => i.issue_id === 'I1').status = '已作废';
  assert.doesNotThrow(() => assertCompletionReady(voided, 'A2'));
});

test('whole hardware task cannot be marked complete through the general plan editor while blocked', () => {
  const d = makeDemo(), t = task(d, 'A2'); t.category = '硬件实施';
  const before = structuredClone(d);
  assert.throws(() => validateTask({ ...t, status: '已完成', actual_finish: TODAY }, d), /解除阻隔/);
  assert.doesNotThrow(() => validateTask({ ...t, notes: '只补充现场说明' }, d));
  assert.deepEqual(d, before);
});

test('new hardware guard does not erase or recalculate legacy completed task facts', () => {
  const d = oneCompletedAction(), t = task(d); t.category = '硬件实施';
  issue(d, { _blockingTaskIds: ['A1'] });
  const before = structuredClone(d), m = metrics(d), archived = snapshot(d);
  assert.doesNotThrow(() => validateTask({ ...t, notes: '保留历史完成，补充说明' }, d));
  assert.throws(() => validateTask({ ...t, actual_finish: TODAY }, d), /解除阻隔/);
  assert.equal(taskState(t, d).status, '已完成');
  assert.equal(t.actual_finish, '2026-09-23');
  assert.deepEqual(metrics(d), m); assert.deepEqual(snapshot(d), archived); assert.deepEqual(d, before);
});

test('hardware blocker guard leaves other categories unchanged and preserves recheck priority', () => {
  const d = makeDemo();
  assert.doesNotThrow(() => assertCompletionReady(d, 'A2'));
  task(d, 'A2').category = '硬件实施';
  issue(d, { _taskIds: ['A2'], _progressHoldTaskIds: ['A2'] });
  assert.throws(() => assertCompletionReady(d, 'A2'), /待复核/);
});
