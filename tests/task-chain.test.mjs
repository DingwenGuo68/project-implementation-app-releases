import test from 'node:test';
import assert from 'node:assert/strict';
import { blankProject, savePlanNode } from '../src/project-config.mjs';
import { deploymentItems } from '../src/deployment.mjs';
import { CHAIN_TEMPLATES, createTaskChain, previewTaskChain, scheduleChain } from '../src/task-chain.mjs';
import { validatePlan, validateExecutions } from '../data-model/engineering/rules.mjs';

function project(count = 3) {
  const d = blankProject();
  d.members.push({ member_id: 'M1', name: '实施 A' });
  d.scopes.push({ scope_id: 'S', name: 'Q1P 机器人', kind: '设备范围', device_kind: 'AGV', device_model: 'Q1P', unit: '台' });
  for (let i = 1; i <= count; i++) d.devices.push({ device_id: 'D' + i, vehicle_no: String(24100 + i), kind: 'AGV', mobility: '移动设备', scope_id: 'S' });
  const root = savePlanNode(d, { name: '现场安装与调试', planned_start: '2026-11-16', planned_finish: '2026-11-20' });
  const node = savePlanNode(d, { name: 'Q1P实施', parent_id: root.task_id, planned_start: '2026-11-16', planned_finish: '2026-11-20' });
  return { d, root, node };
}
const steps = () => structuredClone(CHAIN_TEMPLATES[0].steps);

test('workday schedule skips weekends and runs steps back to back', () => {
  const { d } = project();
  const rows = scheduleChain(d, '2026-11-21', [{ name: 'a', days: 1 }, { name: 'b', days: 2 }]);
  assert.deepEqual(rows.map(r => [r.planned_start, r.planned_finish]), [['2026-11-23', '2026-11-23'], ['2026-11-24', '2026-11-25']]);
  assert.throws(() => scheduleChain(d, '2026-11-23', [{ name: 'a', days: 0 }]), /工期/);
});

test('one chain creates every step for every device, in order, and extends the parent window when needed', () => {
  const { d, node, root } = project(3);
  const result = createTaskChain(d, { scope_id: 'S', parent_id: node.task_id, owner_id: 'M1', start: '2026-11-16', steps: steps() });
  assert.equal(result.created.length, 5);
  assert.deepEqual(result.created.map(t => t.name), ['Q1P 开箱检查', 'Q1P 安装检查', 'Q1P 入网与通信检查', 'Q1P 软件升级', 'Q1P 单体测试']);
  for (const task of result.created) {
    assert.equal(task.parent_id, node.task_id);
    assert.equal(task.quantity_source, '逐项用例');
    assert.equal(deploymentItems(d, task.task_id).length, 3);
  }
  assert.equal(result.created[2].work_content, '网络信息');
  // 6 workdays from 11-16 → the chain finishes 11-23, beyond the parent's 11-20.
  assert.equal(result.created.at(-1).planned_finish, '2026-11-23');
  assert.deepEqual(result.extended.map(c => c.task_id).sort(), [node.task_id, root.task_id].sort());
  assert.equal(d.links.filter(l => l.relation === '前置' && l.constraint === '提示').length, 4);
  validatePlan(d.tasks, d.links, d.milestones);
  validateExecutions(d.tasks, d.quantities, d.tests);
});

test('preview never changes data and a failing step leaves nothing behind', () => {
  const { d, node } = project();
  const before = structuredClone(d);
  assert.equal(previewTaskChain(d, { scope_id: 'S', parent_id: node.task_id, owner_id: 'M1', start: '2026-11-16', steps: steps() }).ok, true);
  assert.deepEqual(d, before);
  const duplicate = [...steps(), { name: '开箱检查', days: 1 }];
  assert.match(previewTaskChain(d, { scope_id: 'S', parent_id: node.task_id, owner_id: 'M1', start: '2026-11-16', steps: duplicate }).error, /重复/);
  assert.throws(() => createTaskChain(d, { scope_id: 'S', parent_id: node.task_id, owner_id: 'nobody', start: '2026-11-16', steps: steps() }), /负责人/);
  assert.deepEqual(d, before);
});

test('a large device group stays fast enough for live preview', () => {
  const { d, node } = project(224);
  const started = Date.now();
  const preview = previewTaskChain(d, { scope_id: 'S', parent_id: node.task_id, owner_id: 'M1', start: '2026-11-16', steps: steps() });
  assert.equal(preview.ok, true);
  assert.ok(Date.now() - started < 1500, `preview took ${Date.now() - started} ms`);
});
