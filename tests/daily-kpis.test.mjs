import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo, TODAY } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import { migrateProject } from '../src/project-config.mjs';
import { metrics, metricIds } from '../src/domain.mjs';

test('every daily count has the matching list of records behind it', () => {
  const d = migrateProject(seedDeploymentDemo(makeDemo(), TODAY));
  for (const day of [TODAY, '2026-09-21', '2026-10-05']) {
    const m = metrics(d, day), ids = metricIds(d, day);
    for (const key of ['planned', 'completed', 'late', 'open', 'overdue', 'new', 'closed'])
      assert.equal(ids[key].length, m[key], `${key} on ${day}`);
    assert.ok(ids.late.every(id => ids.planned.includes(id)), 'late tasks are part of the due set');
  }
});
