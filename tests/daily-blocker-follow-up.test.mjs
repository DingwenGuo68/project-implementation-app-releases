import test from 'node:test';
import assert from 'node:assert/strict';
import { blockerFollowUp } from '../src/daily-blocker-follow-up.mjs';

test('blockers without progress today come first and are counted', () => {
  const summary = {
    blockers: { rows: [{ issueId: 'a', taskIds: ['t1'] }, { issueId: 'b', taskIds: ['t2', 't1'] }, { issueId: 'c', taskIds: ['t3'] }] },
    issueActivity: { rows: [{ issueId: 'a' }, { issueId: 'x' }] },
  };
  const result = blockerFollowUp(summary);
  assert.deepEqual(result.rows.map(row => [row.issueId, row.touchedToday]), [['b', false], ['c', false], ['a', true]]);
  assert.deepEqual(result.staleIssueIds, ['b', 'c']);
  assert.deepEqual(result.staleTaskIds, ['t2', 't1', 't3']);
});

test('missing sections give empty results', () => {
  assert.deepEqual(blockerFollowUp(undefined), { rows: [], staleIssueIds: [], staleTaskIds: [] });
  assert.equal(blockerFollowUp({ blockers: { rows: [{ issueId: 'a', taskIds: [] }] } }).staleIssueIds.length, 1);
});
