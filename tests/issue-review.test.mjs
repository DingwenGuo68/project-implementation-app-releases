import test from 'node:test';
import assert from 'node:assert/strict';
import { issueImpactIndex, matchesIssueElements } from '../src/issue-review.mjs';

test('issue element filters combine exact processing state with current blocker and review status', () => {
  const issue = { issue_id: 'I1', title: '入网失败', external_no: 'OA-439', status: '已解决', discovery_party: '实施组', phase: '安装' };
  const data = {
    tasks: [{ task_id: 'A', applicability: '适用', status: '进行中' }],
    issues: [issue],
    links: [
      { source_type: 'issues', source_id: 'I1', target_type: 'tasks', target_id: 'A', relation: '阻隔', status: '有效' },
      { source_type: 'issues', source_id: 'I1', target_type: 'tasks', target_id: 'A', relation: '进度待复核', status: '有效' },
    ],
  };
  let impact = issueImpactIndex(data, '2026-11-17').get(issue.issue_id);
  assert.deepEqual(impact, { blocked: 1, review: 1 });
  const filter = { keyword: 'oa-439', status: '已解决', source: '实施组', phase: '安装' };
  assert.equal(matchesIssueElements(issue, { ...filter, effect: 'blocked' }, impact), true);
  assert.equal(matchesIssueElements(issue, { ...filter, effect: 'review' }, impact), true);
  assert.equal(matchesIssueElements(issue, { ...filter, status: '已关闭' }, impact), false);
  data.links[0].status = '已解除';
  impact = issueImpactIndex(data, '2026-11-17').get(issue.issue_id);
  assert.equal(matchesIssueElements(issue, { ...filter, effect: 'blocked' }, impact), false);
  assert.equal(matchesIssueElements(issue, { ...filter, effect: 'review' }, impact), true);
});

test('issue keyword search includes the fault record dimensions and legacy handling history', () => {
  const issue = {
    title: '故障名称样例', description: '叉车通信中断', root_cause: '接线端子松脱',
    temporary_solution: '替换备用线缆', permanent_solution: '加装锁紧结构',
    issue_type: '网络链路', severity: 'P2', proposer_name: '张提出人', owner_name: '李责任人',
    status: '处理中', reported_at: '2026-11-19T06:30:00.000Z', resolution: '旧版处理记录',
  };
  const data = { project: { timezone: 'Europe/Amsterdam' } };
  for (const keyword of ['故障名称样例', '叉车通信', '接线端子', '备用线缆', '锁紧结构',
    '网络链路', 'p2', '张提出人', '李责任人', '处理中', '2026-11-19 07:30', '旧版处理']) {
    assert.equal(matchesIssueElements(issue, { keyword }, undefined, data), true, keyword);
  }
  assert.equal(matchesIssueElements(issue, { keyword: '不存在的条目' }, undefined, data), false);
  assert.equal(matchesIssueElements(issue, { keyword: '备用线缆', status: '已关闭' }, undefined, data), false);
});
