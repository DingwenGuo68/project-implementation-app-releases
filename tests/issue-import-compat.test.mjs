import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject } from '../src/project-config.mjs';
import { businessDate, issueAge, metrics, overdue } from '../src/domain.mjs';

test('imported issues with missing or invalid occurrence dates remain readable and have unknown age', () => {
  const data = blankProject('历史问题兼容');
  data.issues = [
    { issue_id: 'MISSING', status: '待处理', severity: 'P2', occurred_at: '', discovered_at: '2026-11-01' },
    { issue_id: 'INVALID', status: '处理中', severity: 'P1', occurred_at: '2026/10/89' },
    { issue_id: 'CLOSED', status: '已关闭', severity: 'P3', occurred_at: '', closed_at: '' },
  ];
  const before = structuredClone(data);
  for (const issue of data.issues) {
    assert.equal(issueAge(issue, data), null);
    assert.equal(overdue(issue, data, '2026-11-19'), false);
    assert.equal(businessDate(issue.occurred_at, data), '');
  }
  const summary = metrics(data, '2026-11-19');
  assert.equal(summary.open, 2);
  assert.equal(summary.overdue, 0);
  assert.equal(summary.new, 0);
  assert.deepEqual(data, before);
});

test('valid dated imported issues still use the existing project business-day threshold', () => {
  const data = blankProject('已知问题日期');
  const issue = { issue_id: 'KNOWN', status: '待处理', severity: 'P1', occurred_at: '2026-11-02' };
  assert.equal(overdue(issue, data, '2026-11-19'), true);
  assert.equal(businessDate('2026-11-02T23:30:00Z', data), '2026-11-03');
});
