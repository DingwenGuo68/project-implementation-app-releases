import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo } from '../src/data.mjs';
import { applyTestCaseBatch, previewTestCaseBatch } from '../src/test-case-batch.mjs';

test('batch cases preview and deduplicate without adding executions or plan tasks', () => {
  const data = makeDemo();
  const task = data.tasks.find(row => row.task_id === 'TAPI');
  const original = data.tests.find(row => row.task_id === task.task_id);
  const input = { text: `测试内容\n${original.content}\n批量用例一\n批量用例二\n 批量用例一 `, category: '外部接口' };
  const before = structuredClone(data);
  const preview = previewTestCaseBatch(data, task.task_id, input);
  assert.equal(preview.ready, 2);
  assert.equal(preview.skipped, 2);
  assert.deepEqual(data, before);
  applyTestCaseBatch(data, task.task_id, input);
  assert.ok(data.tests.includes(original));
  assert.equal(task.planned_quantity, preview.target);
  assert.equal(data.tasks.length, before.tasks.length);
  assert.deepEqual(data.quantities, before.quantities);
  const after = structuredClone(data);
  assert.equal(applyTestCaseBatch(data, task.task_id, input).ready, 0);
  assert.deepEqual(data, after);
});

test('invalid dates reject the complete case batch and leave the original target in place', () => {
  const data = makeDemo(), before = structuredClone(data);
  assert.throws(() => applyTestCaseBatch(data, 'TAPI', { text: '新用例A\n新用例B', category: '接口', plannedDate: '2035-01-01' }), /不能晚于/);
  assert.deepEqual(data, before);
});
