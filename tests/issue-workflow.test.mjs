import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo, TODAY } from '../src/data.mjs';
import { saveIssue, linkObjects, related } from '../src/linked-work.mjs';
import { metrics, blocks, snapshot } from '../src/domain.mjs';
import { currentTaskStatus, currentTaskFinish, progressHolds, PROGRESS_HOLD } from '../src/progress-impact.mjs';
import { CORRECTION, issueTaskIds, issueImpactPreview, correctIssueLink, reviewIssueProgress, reviewOutcome } from '../src/issue-workflow.mjs';

function setup() {
  const d = makeDemo();
  d.links = []; d.issues = [];
  return d;
}
function issue(d, extra = {}) {
  return saveIssue(d, { title: '现场复测异常', description: '需要复核安装完成条件', proposer_name: '李工',
    owner_name: '王工', severity: 'P2', status: '待处理', occurred_at: TODAY,
    _taskIds: ['A1'], ...extra });
}
const close = (d, i) => saveIssue(d, { ...i, status: '已关闭', resolved_at: TODAY, closed_at: TODAY });

test('ordinary task selection preserves completion and does not mutate the source during preview', () => {
  const d = setup(), before = structuredClone(d);
  const p = issueImpactPreview(d, { _taskIds: ['A1', 'A1'] });
  assert.equal(p.tasks, 1); assert.equal(p.blocked, 0); assert.equal(p.held, 0);
  assert.equal(p.completedBefore, p.completedAfter); assert.deepEqual(d, before);
});
test('preview supports simultaneous blocking and recheck and matches saved completion', () => {
  const d = setup(), draft = { _taskIds: ['A1'], _blockingTaskIds: ['A1'], _progressHoldTaskIds: ['A1'] };
  const p = issueImpactPreview(d, draft);
  assert.equal(p.completedBefore - p.completedAfter, 1);
  assert.equal(p.blocked, 1); assert.equal(p.held, 1);
  issue(d, draft);
  assert.equal(metrics(d).completed, p.completedAfter); assert.equal(blocks(d).length, 1);
});
test('preview deduplicates saved links and already-held completion', () => {
  const d = setup(), i = issue(d, { _blockingTaskIds: ['A1'], _progressHoldTaskIds: ['A1'] });
  const p = issueImpactPreview(d, { ...i, _taskIds: ['A1'], _blockingTaskIds: ['A1'], _progressHoldTaskIds: ['A1'] });
  assert.deepEqual(issueTaskIds(d, i), ['A1']);
  assert.equal(p.tasks, 1); assert.equal(p.blocked, 1); assert.equal(p.held, 1);
  assert.equal(p.completedBefore, p.completedAfter);
});
test('multi-task review requires explicit selection and rejects an open problem without partial writes', () => {
  const d = setup(), a = issue(d, { _progressHoldTaskIds: ['A1'] }), b = issue(d, { _progressHoldTaskIds: ['A1'] });
  close(d, a);
  const ids = progressHolds(d).map(l => l.link_id), before = structuredClone(d);
  assert.throws(() => reviewIssueProgress(d, [], TODAY, '通过', '李工'), /逐项勾选/);
  assert.throws(() => reviewIssueProgress(d, ids, TODAY, '通过', '李工'), /先关闭/);
  assert.deepEqual(d, before); assert.equal(b.status, '待处理');
});
test('review of one closed issue retains other holds and independent blockers', () => {
  const d = setup(), a = issue(d, { _progressHoldTaskIds: ['A1'], _blockingTaskIds: ['A1'] });
  issue(d, { title: '另一个问题', _progressHoldTaskIds: ['A1'] }); close(d, a);
  const link = progressHolds(d).find(l => l.source_id === a.issue_id);
  const outcome = reviewOutcome(d, 'A1', [link.link_id]);
  assert.equal(outcome.remaining.length, 1); assert.equal(outcome.blockers.length, 1); assert.equal(outcome.status, '待复核');
  reviewIssueProgress(d, [link.link_id], TODAY, '安装检查通过', '李工');
  assert.equal(currentTaskStatus(d.tasks.find(t => t.task_id === 'A1'), d), '待复核');
  assert.equal(blocks(d).length, 1);
});
test('review shares evidence but does not duplicate execution facts or archived snapshots', () => {
  const d = setup(), i = issue(d, { _taskIds: ['A1', 'A2'], _progressHoldTaskIds: ['A1', 'A2'] }); close(d, i);
  const facts = structuredClone({ tasks: d.tasks, quantities: d.quantities, tests: d.tests }), archived = snapshot(d), oldSnapshot = JSON.stringify(archived);
  const ids = progressHolds(d).map(l => l.link_id);
  reviewIssueProgress(d, ids, TODAY, '逐项检查通过', '李工');
  assert.equal(progressHolds(d).length, 0);
  assert.equal(currentTaskStatus(d.tasks.find(t => t.task_id === 'A2'), d), '进行中');
  assert.deepEqual({ tasks: d.tasks, quantities: d.quantities, tests: d.tests }, facts);
  assert.equal(JSON.stringify(archived), oldSnapshot);
  assert.equal(d.journal.filter(j => ids.includes(j.link_id)).length, 2);
});
test('correction requires reason and eligible person before changing any data', () => {
  const d = setup(), i = issue(d), l = d.links.find(l => l.source_id === i.issue_id);
  const before = structuredClone(d);
  assert.throws(() => correctIssueLink(d, l.link_id, ' ', '李工'), /原因/);
  assert.throws(() => correctIssueLink(d, l.link_id, '误选', '客户联系人'), /项目经理/);
  assert.deepEqual(d, before);
});
test('correcting mistaken progress does not create a restoration date or erase original execution', () => {
  const d = setup(), i = issue(d, { _progressHoldTaskIds: ['A1'] }), t = d.tasks.find(t => t.task_id === 'A1');
  const l = progressHolds(d)[0], facts = structuredClone({ tasks: d.tasks, quantities: d.quantities });
  const p = metrics(d).completed;
  correctIssueLink(d, l.link_id, '选错任务，此问题不影响该安装', '李工');
  assert.equal(currentTaskStatus(t, d), '已完成'); assert.equal(currentTaskFinish(t, d), t.actual_finish);
  assert.equal(metrics(d).completed, p + 1);
  assert.equal(l.release_method, CORRECTION); assert.equal(i.status, '待处理');
  assert.deepEqual({ tasks: d.tasks, quantities: d.quantities }, facts);
  assert.equal(d.journal.at(-1).before.status, '有效'); assert.equal(d.journal.at(-1).after.status, '已解除');
});
test('correcting a mistaken hold retains other holds and blockers on the same task', () => {
  const d = setup(), i = issue(d, { _progressHoldTaskIds: ['A1'], _blockingTaskIds: ['A1'] });
  issue(d, { _progressHoldTaskIds: ['A1'] });
  const l = progressHolds(d).find(l => l.source_id === i.issue_id);
  correctIssueLink(d, l.link_id, '影响判断有误', '李工');
  assert.equal(progressHolds(d).length, 1); assert.equal(blocks(d).length, 1);
});
test('ordinary association cannot be removed before dependent impact is corrected', () => {
  const d = setup(), i = issue(d, { _progressHoldTaskIds: ['A1'] });
  const l = d.links.find(l => l.source_id === i.issue_id && l.relation === '关联');
  assert.throws(() => correctIssueLink(d, l.link_id, '选错任务', '李工'), /先逐条更正/);
  correctIssueLink(d, progressHolds(d)[0].link_id, '选错任务', '李工');
  correctIssueLink(d, l.link_id, '选错任务', '李工');
  assert.equal(related(d, 'issues', i.issue_id, 'tasks').length, 0);
});
test('correction supports devices and scopes and rejects a second correction', () => {
  const d = setup(), i = issue(d), l = linkObjects(d, 'issues', i.issue_id, 'devices', 'D1', '影响');
  correctIssueLink(d, l.link_id, '设备编号选错', '李工');
  assert.equal(related(d, 'issues', i.issue_id, 'devices').length, 0);
  assert.throws(() => correctIssueLink(d, l.link_id, '再次更正', '李工'), /有效的问题关联/);
  const s = linkObjects(d, 'issues', i.issue_id, 'scopes', d.scopes[0].scope_id, '影响');
  assert.doesNotThrow(() => correctIssueLink(d, s.link_id, '范围选错', '李工'));
});
test('a corrected association can be explicitly re-added without rewriting history', () => {
  const d = setup(), i = issue(d), l = d.links.find(l => l.relation === '关联');
  correctIssueLink(d, l.link_id, '任务选择有误', '李工');
  saveIssue(d, { ...i, _taskIds: ['A1'] });
  assert.equal(d.links.filter(l => l.relation === '关联').length, 2);
  assert.equal(d.links.filter(l => l.relation === '关联' && l.status === '有效').length, 1);
});
test('closed issues reject new blocking or progress effects before applying any changes', () => {
  for (const impact of [{ _blockingTaskIds: ['A1'] }, { _progressHoldTaskIds: ['A1'] }]) {
    const d = setup(), i = issue(d); close(d, i); const before = structuredClone(d);
    assert.throws(() => saveIssue(d, { ...d.issues[0], ...impact }), /不能新增/);
    assert.deepEqual(d, before);
  }
});
test('inactive members cannot correct links and historical impact interval remains traceable', () => {
  const d = setup(), i = issue(d, { _progressHoldTaskIds: ['A1'] });
  const l = progressHolds(d)[0]; l.effective_date = '2026-09-24';
  d.members.find(m => m.name === '李工').active = '否';
  assert.throws(() => correctIssueLink(d, l.link_id, '选错对象', '李工'), /请选择/);
  d.members.find(m => m.name === '李工').active = '是';
  correctIssueLink(d, l.link_id, '选错对象', '李工');
  assert.equal(progressHolds(d, 'A1', '2026-09-25').length, 1);
  assert.equal(progressHolds(d, 'A1', TODAY).length, 0);
});

test('issue save publishes new project members once and preserves their IDs on retry', () => {
  const data = setup(), count = data.members.length;
  const input = {
    description: '合成人员测试', proposer_name: ' Alex ', owner_name: 'alex',
    status: '待处理', severity: 'P2', occurred_at: TODAY,
    _newMemberRoles: { proposer_name: '其他联系人', owner_name: '其他联系人' },
  };
  const row = saveIssue(data, input, '项目经理');
  assert.equal(data.members.length, count + 1);
  assert.equal(row.proposer_name, 'Alex');
  assert.equal(row.owner_name, 'Alex');
  assert.equal(row.proposer_id, row.owner_id);
  assert.equal(data.members.at(-1).member_id, row.owner_id);
  assert.equal(data.members.at(-1).role, '其他联系人');
  assert.equal(data.members.at(-1).active, '是');
  assert.equal(row._newMemberRoles, undefined);
  saveIssue(data, { ...input, issue_id: row.issue_id }, '项目经理');
  assert.equal(data.members.length, count + 1);
  const edited = saveIssue(data, { ...row, owner_id: '', owner_name: '新责任人',
    _newMemberRoles: { owner_name: '客户联系人' } }, '项目经理');
  assert.equal(data.members.length, count + 2);
  assert.equal(edited.proposer_id, row.proposer_id);
  assert.equal(edited.owner_id, data.members.at(-1).member_id);
});

test('issue member selections disambiguate equal names and retain legacy text without creating people', () => {
  const data = setup();
  const original = data.members[0], other = { ...original, member_id: 'SAME-NAME' };
  data.members.push(other);
  const row = issue(data, { proposer_id: other.member_id, proposer_name: other.name, owner_name: '历史外部联系人' });
  assert.equal(row.proposer_id, other.member_id);
  assert.equal(row.owner_name, '历史外部联系人');
  assert.equal(row.owner_id, undefined);
  assert.equal(data.members.some((person) => person.name === row.owner_name), false);
  assert.throws(() => saveIssue(data, { ...row, _newMemberRoles: { proposer_name: '其他联系人' } }, '项目经理'), /同名成员/);
});

test('invalid issues, inactive roles and restricted member creation leave the roster intact', () => {
  const data = setup(), before = structuredClone(data.members);
  const input = { description: '合成失败验证', proposer_name: '新员工', owner_name: '成员二',
    status: '待处理', severity: 'P2', occurred_at: TODAY,
    _newMemberRoles: { proposer_name: '其他联系人', owner_name: '其他联系人' } };
  for (const role of ['技术实施', '项目总监']) {
    assert.throws(() => saveIssue(data, input, role), /项目经理/);
  }
  assert.throws(() => saveIssue(data, { ...input, _taskIds: ['missing'] }, '项目经理'), /关联动作不存在/);
  assert.throws(() => saveIssue(data, { ...input, owner_name: '  ' }, '项目经理'), /姓名/);
  data.projectOptions = { inactive: { memberRoles: ['其他联系人'] } };
  assert.throws(() => saveIssue(data, input, '项目经理'), /有效的项目角色/);
  assert.deepEqual(data.members, before);
  assert.deepEqual(data.issues, []);
});
