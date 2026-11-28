import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo, TODAY } from '../src/data.mjs';
import { saveIssue } from '../src/linked-work.mjs';
import { progressHolds, restoreProgress, currentTaskStatus } from '../src/progress-impact.mjs';
import { validateRow, snapshot, assertDailyArchiveSize, DAILY_SNAPSHOT_LIMIT, prepareDeliveryRecord } from '../src/domain.mjs';

function heldIssue() {
  const d = makeDemo();
  d.issues = [];
  d.links = [];
  const issue = saveIssue(d, {
    title: '合成现场故障', description: '需要人工确认恢复完成条件',
    proposer_name: '李工', severity: 'P2', status: '待处理', occurred_at: TODAY,
    _taskIds: ['A1'], _progressHoldTaskIds: ['A1'],
  });
  return { d, issue };
}

test('future issue resolution and closure are refused without leaving completion review trapped', () => {
  for (const update of [
    { status: '已解决', resolved_at: '2026-09-29' },
    { status: '已关闭', resolved_at: TODAY, closed_at: '2026-09-29T00:00:00+02:00' },
  ]) {
    const { d, issue } = heldIssue(), before = structuredClone(d);
    assert.throws(() => saveIssue(d, { ...issue, ...update }), /[解决关闭]时间不能晚于当前项目业务日/);
    assert.deepEqual(d, before);
    saveIssue(d, { ...issue, status: '已关闭', resolved_at: TODAY, closed_at: TODAY });
    restoreProgress(d, progressHolds(d)[0].link_id, TODAY, '现场复核已通过', '李工');
    assert.equal(currentTaskStatus(d.tasks.find(t => t.task_id === 'A1'), d), '已完成');
    assert.equal(d.tasks.find(t => t.task_id === 'A1').actual_finish, '2026-09-23');
  }
});

test('issue actual timestamps are checked against the project local business date', () => {
  const { d, issue } = heldIssue();
  // September 29 in UTC+14 is still September 28 in the Amsterdam project.
  assert.doesNotThrow(() => saveIssue(d, { ...issue, status: '已关闭',
    resolved_at: '2026-09-28T12:00:00+02:00', closed_at: '2026-09-29T04:00:00+14:00' }));
});

test('an inactive former PM remains editable while only one active PM is allowed', () => {
  const d = makeDemo();
  const former = { member_id: 'FORMER-PM', name: '前项目经理', role: '项目经理', active: '否', phone: 'old' };
  d.members.push(former);
  assert.doesNotThrow(() => validateRow('members', { ...former, phone: 'updated' }, d));
  assert.doesNotThrow(() => validateRow('members', { member_id: 'ARCHIVED-PM', name: '历史项目经理', role: '项目经理', active: '否' }, d));
  assert.throws(() => validateRow('members', { ...former, active: '是' }, d), /一位在用项目经理/);
  assert.doesNotThrow(() => validateRow('members', { ...d.members.find(m => m.role === '项目经理' && m.active !== '否'), phone: 'updated' }, d));
});

test('large live daily summaries stay readable while archive size enforcement remains explicit', () => {
  const d = makeDemo(), archived = snapshot(d), originalArchive = JSON.stringify(archived);
  for (let n = 0; n < 100; n++) d.tasks.push({
    task_id: `QA-QUANTITY-${n}`, name: `合成测试动作 ${n}`, parent_id: 'TPL-8.6',
    node_type: '实施动作', major_no: 8, wbs: `8.6.${n + 2}`,
    applicability: '适用', status: '未开始', measure: '数量', quantity_source: '手工数量',
    planned_quantity: 1, unit: '项', planned_start: TODAY, planned_finish: '2026-10-09',
  });
  const before = structuredClone(d), live = snapshot(d);
  assert.equal(live.tests.length, archived.tests.length + 100);
  assert.ok(JSON.stringify(live).length > DAILY_SNAPSHOT_LIMIT);
  assert.throws(() => assertDailyArchiveSize(live), /归档摘要超过8000字符/);
  assert.equal(assertDailyArchiveSize(archived), originalArchive.length);
  assert.deepEqual(d, before);
  assert.equal(JSON.stringify(archived), originalArchive);
});

test('implementation records require a real date while a valid prior date remains allowed', () => {
  const d = makeDemo(), before = structuredClone(d);
  for (const date of ['', undefined, '2026-02-30', '2026/09/27'])
    assert.throws(() => validateRow('daily_records', { date, work_note: '现场核对' }, d), /有效的实施记录日期/);
  assert.doesNotThrow(() => validateRow('daily_records', { date: '2026-09-27', work_note: '补充昨日现场核对' }, d));
  assert.deepEqual(d, before);
});

function materialFixture() {
  const d = makeDemo();
  d.materials = [
    { record_id: 'M-A', record_kind: '合同物料', name: '机器人', unit: '台', contract_quantity: 5 },
    { record_id: 'M-B', record_kind: '合同物料', name: '工作站', unit: '台', contract_quantity: 5 },
    { record_id: 'M-C', record_kind: '合同物料', name: '线缆', unit: '米', contract_quantity: 20 },
  ];
  d.deliveries = [{ delivery_id: 'BATCH-1', material_id: 'M-A', name: '机器人', unit: '台',
    planned_quantity: 5, received_quantity: 5, usable_quantity: 5, actual_date: TODAY }];
  return d;
}

test('material unit changes cannot reinterpret any existing arrival quantity', () => {
  for (const field of ['planned_quantity', 'received_quantity', 'usable_quantity']) {
    const d = materialFixture();
    d.deliveries = [{ delivery_id: 'BATCH-1', material_id: 'M-A', unit: '台', [field]: 5 }];
    const before = structuredClone(d);
    assert.throws(() => validateRow('materials', { ...d.materials[0], unit: '米' }, d), /已有到货数量记录/);
    assert.deepEqual(d, before);
  }
});

test('legacy inconsistent material units can be annotated or corrected to match arrival history', () => {
  const d = materialFixture();
  d.materials[0].unit = '米';
  const before = structuredClone(d);
  assert.doesNotThrow(() => validateRow('materials', { ...d.materials[0], notes: '原单位待核对' }, d));
  assert.doesNotThrow(() => validateRow('materials', { ...d.materials[0], unit: '台' }, d));
  assert.deepEqual(d, before);
});

test('editing an arrival note preserves its original quantity and unit despite a legacy material mismatch', () => {
  const d = materialFixture();
  d.materials[0].unit = '米';
  const input = { ...d.deliveries[0], receiver_name: '李工', notes: '补充签收人' };
  const before = structuredClone(d), inputBefore = structuredClone(input);
  const row = prepareDeliveryRecord(d, input);
  assert.equal(row.unit, '台');
  assert.equal(row.received_quantity, 5);
  assert.equal(row.receiver_name, '李工');
  assert.equal(row.notes, '补充签收人');
  assert.deepEqual(d, before);
  assert.deepEqual(input, inputBefore);
});

test('arrival material reassignment allows matching units and rejects silently converting existing quantities', () => {
  const d = materialFixture(), before = structuredClone(d);
  const compatible = prepareDeliveryRecord(d, { ...d.deliveries[0], material_id: 'M-B' });
  assert.equal(compatible.name, '工作站');
  assert.equal(compatible.unit, '台');
  assert.equal(compatible.received_quantity, 5);
  assert.throws(() => prepareDeliveryRecord(d, { ...d.deliveries[0], material_id: 'M-C' }), /不能直接更换单位/);
  assert.throws(() => prepareDeliveryRecord(d, { ...d.deliveries[0], material_id: 'M-C',
    planned_quantity: '', received_quantity: '', usable_quantity: '' }), /不能直接更换单位/);
  assert.deepEqual(d, before);
});

test('a batch with no prior quantity can choose another material without performing a conversion', () => {
  const d = materialFixture();
  d.deliveries = [{ delivery_id: 'EMPTY-BATCH', material_id: 'M-A', unit: '台', notes: '尚未安排数量' }];
  const row = prepareDeliveryRecord(d, { ...d.deliveries[0], material_id: 'M-C', planned_quantity: 10 });
  assert.equal(row.unit, '米');
  assert.equal(row.planned_quantity, 10);
});

test('direct arrival saves cannot bypass recorded unit protection', () => {
  const d = materialFixture();
  assert.throws(() => validateRow('deliveries', { ...d.deliveries[0], unit: '米' }, d), /不能直接更换单位/);
  assert.throws(() => validateRow('deliveries', { ...d.deliveries[0], unit: '米', material_id: 'M-C' }, d), /不能直接更换单位/);
});

test('new arrival records inherit their selected material unit without overwriting another batch', () => {
  const d = materialFixture(), before = structuredClone(d);
  const row = prepareDeliveryRecord(d, { material_id: 'M-C', planned_quantity: 10 });
  assert.equal(row.name, '线缆');
  assert.equal(row.unit, '米');
  assert.deepEqual(d, before);
});
