import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyTaskType } from '../src/daily-task-type.mjs';
import { dailyPlanProgress } from '../src/daily-plan-progress.mjs';
import { TODAY } from '../src/data.mjs';

function fixture() {
  return { workspace_kind: 'demo', project: { timezone: 'Europe/Amsterdam' },
    tasks: [], scopes: [], tests: [], quantities: [] };
}
function node(data, id, name, parentId = null) {
  const row = { task_id: id, name, parent_id: parentId, node_type: parentId ? '小节点' : '大节点',
    applicability: '适用', status: '进行中' };
  data.tasks.push(row); return row;
}
function task(data, id, parentId, extra = {}) {
  const row = { task_id: id, name: id, parent_id: parentId, node_type: '实施动作',
    applicability: '适用', status: '进行中', measure: '数量', quantity_source: '手工数量',
    planned_quantity: 10, unit: '项', wbs: id, ...extra };
  data.tasks.push(row);
  data.quantities.push({ record_id: 'PLAN-' + id, task_id: id, record_kind: '日计划',
    business_date: TODAY, quantity: 1, unit: row.unit });
  return row;
}

test('explicit task and scope classifications outrank hierarchy without inferring a construction type', () => {
  const data = fixture(); node(data, 'P', '现场实施');
  data.scopes.push({ scope_id: 'S', kind: '施工范围', hardware_category: '地面施工' });
  const row = task(data, 'T', 'P', { hardware_category: ' 自定义工作 ', category: '接口验证', scope_id: 'S' });
  const before = structuredClone(data);
  assert.deepEqual(dailyTaskType(data, row), {
    taskTypeKey: 'category:自定义工作', taskTypeLabel: '自定义工作', taskTypePath: '自定义工作',
    taskTypeSource: 'task.hardware_category',
  });
  assert.deepEqual(data, before);
  assert.equal(dailyTaskType(data, { ...row, hardware_category: '' }).taskTypeLabel, '接口验证');
  assert.equal(dailyTaskType(data, { ...row, hardware_category: '', category: '设备部署' }).taskTypeLabel, '地面施工');
  delete data.scopes[0].hardware_category;
  assert.equal(dailyTaskType(data, { ...row, hardware_category: '', category: '设备部署' }).taskTypeLabel, '现场实施');
  assert.equal(dailyTaskType(data, { ...row, hardware_category: '接口验证' }).taskTypeKey,
    dailyTaskType(data, { ...row, hardware_category: '' }).taskTypeKey);
});

test('eight daily tasks use six actual plan groups rather than their four units', () => {
  const data = fixture();
  node(data, 'H', '现场安装与调试'); node(data, 'S', '系统联调');
  for (const [id, name, parent] of [
    ['GROUND', '地码实施', 'H'], ['RACKS', '货架安装', 'H'], ['ROBOTS', 'Q1P实施', 'H'],
    ['API', 'UAT及API测试', 'S'], ['SAFETY', '安全方案联调', 'S'], ['BUSINESS', '全系统测试与爬坡', 'S'],
  ]) node(data, id, name, parent);
  data.scopes.push({ scope_id: 'GROUND-SCOPE', kind: '施工范围' });
  const expected = [
    ['1', 'GROUND', '米', '地码实施'], ['2', 'RACKS', '套', '货架安装'],
    ['3', 'ROBOTS', '台', 'Q1P实施'], ['4', 'ROBOTS', '台', 'Q1P实施'], ['5', 'ROBOTS', '台', 'Q1P实施'],
    ['6', 'API', '项', 'UAT及API测试'], ['7', 'SAFETY', '项', '安全方案联调'], ['8', 'BUSINESS', '项', '全系统测试与爬坡'],
  ];
  for (const [id, parent, unit] of expected) task(data, id, parent, { unit,
    category: Number(id) <= 5 ? '设备部署' : '', quantity_source: Number(id) <= 5 ? '手工数量' : '逐项用例',
    ...(id === '1' ? { scope_id: 'GROUND-SCOPE' } : {}),
  });
  const before = structuredClone(data), rows = dailyPlanProgress(data, TODAY).rows;
  assert.deepEqual(rows.map(row => row.taskTypeLabel), expected.map(row => row[3]));
  assert.equal(new Set(rows.map(row => row.taskTypeKey)).size, 6);
  assert.equal(new Set(rows.map(row => row.unit)).size, 4);
  assert.equal(rows[0].taskTypePath, '现场安装与调试 / 地码实施');
  assert.equal(rows[5].taskTypePath, '系统联调 / UAT及API测试');
  assert.deepEqual(data, before);
});

test('a shared unit never merges types and changing units never splits an actual plan type', () => {
  const data = fixture(); node(data, 'A', '接口验证'); node(data, 'B', '业务验证');
  const one = task(data, '1', 'A', { unit: '项' });
  const two = task(data, '2', 'B', { unit: '项' });
  const three = task(data, '3', 'A', { unit: '次' });
  assert.notEqual(dailyTaskType(data, one).taskTypeKey, dailyTaskType(data, two).taskTypeKey);
  assert.equal(dailyTaskType(data, one).taskTypeKey, dailyTaskType(data, three).taskTypeKey);
  assert.equal(dailyTaskType(data, { ...one, unit: '米', wbs: '99.9', name: '货架搭建' }).taskTypeKey, 'plan:A');
});

test('stable parent identity and ancestor paths distinguish same-name branches', () => {
  const data = fixture(); node(data, 'RCS', 'RCS部署'); node(data, 'WMS', 'WMS部署');
  const first = node(data, 'CONFIG-A', '参数配置', 'RCS'); node(data, 'CONFIG-B', '参数配置', 'WMS');
  const rowA = task(data, 'A', first.task_id), rowB = task(data, 'B', 'CONFIG-B');
  const old = dailyTaskType(data, rowA);
  assert.notEqual(old.taskTypeKey, dailyTaskType(data, rowB).taskTypeKey);
  assert.equal(old.taskTypeLabel, dailyTaskType(data, rowB).taskTypeLabel);
  assert.equal(old.taskTypePath, 'RCS部署 / 参数配置');
  assert.equal(dailyTaskType(data, rowB).taskTypePath, 'WMS部署 / 参数配置');
  first.name = '基础参数'; first.parent_id = 'WMS';
  const changed = dailyTaskType(data, rowA);
  assert.equal(changed.taskTypeKey, old.taskTypeKey);
  assert.equal(changed.taskTypePath, 'WMS部署 / 基础参数');
});

test('missing or invalid hierarchy uses only explicit workflow fallbacks', () => {
  const data = fixture();
  const deployment = task(data, 'D', 'MISSING', { category: '设备部署', unit: '米', name: '货架安装' });
  const cases = task(data, 'C', null, { quantity_source: '逐项用例', unit: '台', name: '地面画线' });
  const unknown = task(data, 'U', null, { unit: '台', wbs: '7.6.1', name: '机器人测试' });
  assert.equal(dailyTaskType(data, deployment).taskTypeLabel, '硬件实施');
  assert.equal(dailyTaskType(data, cases).taskTypeLabel, '联调测试');
  assert.equal(dailyTaskType(data, unknown).taskTypeLabel, '未分类任务');
  assert.equal(dailyTaskType(data, null).taskTypeKey, 'unknown');
  const parent = node(data, 'BAD', '失效分类'); parent.status = '已取消';
  unknown.parent_id = parent.task_id;
  assert.equal(dailyTaskType(data, unknown).taskTypeKey, 'unknown');
  parent.status = '进行中'; parent.parent_id = parent.task_id;
  assert.equal(dailyTaskType(data, unknown).taskTypeKey, 'unknown');
  parent.parent_id = 'MISSING';
  assert.equal(dailyTaskType(data, unknown).taskTypeKey, 'unknown');
  parent.parent_id = null; parent.node_type = '实施动作';
  assert.equal(dailyTaskType(data, unknown).taskTypeKey, 'unknown');
});
