import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject, savePlanNode } from '../src/project-config.mjs';

function fixture() {
  const data = blankProject('用例计划维护');
  data.tasks = [
    { task_id: 'ROOT', name: '联调测试', wbs: '1', major_no: 8, node_type: '大节点', execution_role: '汇总阶段',
      applicability: '适用', status: '未开始', measure: '完成确认', planned_start: '2026-09-01', planned_finish: '2026-09-30' },
    { task_id: 'CASE-TASK', parent_id: 'ROOT', name: '接口用例任务', wbs: '1.1', major_no: 8, node_type: '实施动作',
      applicability: '适用', status: '未开始', measure: '数量', quantity_source: '逐项用例', unit: '项', planned_quantity: 1,
      test_completion_policy: '通过后完成', planned_start: '2026-09-01', planned_finish: '2026-09-30' },
  ];
  data.tests = [{ record_id: 'CASE', task_id: 'CASE-TASK', content: '接口响应检查', category: '接口', active: '是' }];
  return data;
}

test('plan editing cannot turn a case-driven task into manual quantities or rewrite its target', () => {
  for (const patch of [{ quantity_source: '手工数量' }, { measure: '完成确认' }, { unit: '台' },
    { test_completion_policy: '' }, { planned_quantity: 9 }]) {
    const data = fixture(), before = structuredClone(data);
    assert.throws(() => savePlanNode(data, { ...data.tasks[1], ...patch }), /用例|口径/);
    assert.deepEqual(data, before);
  }
});

test('plan editing cannot mark untested case tasks complete but can maintain their schedule and name', () => {
  const data = fixture(), before = structuredClone(data);
  assert.throws(() => savePlanNode(data, { ...data.tasks[1], status: '已完成', actual_finish: '2026-09-28' }), /数量未达|用例|完成/);
  assert.deepEqual(data, before);
  const saved = savePlanNode(data, { ...data.tasks[1], name: '维护后的测试任务', planned_finish: '2026-09-29' });
  assert.equal(saved.name, '维护后的测试任务');
  assert.equal(saved.planned_finish, '2026-09-29');
  assert.equal(saved.test_completion_policy, '通过后完成');
  assert.equal(saved.planned_quantity, 1);
});
