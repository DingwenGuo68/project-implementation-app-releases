import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo, TODAY } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import {
  upgradePerformers, defaultUpgradePerformer, createUpgrade, finishUpgrade,
  createAction, linkVerification, recordVerification, upgradeVerificationState,
} from '../src/linked-work.mjs';

const members = [
  { member_id: 'WANG', name: '王工', role: '技术实施', active: '是' },
  { member_id: 'OLD-LI', name: '李工', role: '技术实施', active: '否' },
];
const fixture = () => {
  const d = seedDeploymentDemo(makeDemo(), TODAY);
  d.members = structuredClone(members);
  return d;
};
const input = {
  targets: ['devices:D1'], kind: '设备软件', target_version: '2.0',
  reason: '现场升级', date: TODAY, performer: '王工',
};
const action = d => createAction(d, {
  name: '项目实际人员验证', parent_id: 'TPL-8.2', owner_name: '王工',
  planned_start: TODAY, planned_finish: '2026-10-02',
});

test('upgrade defaults use the real active roster and leave absent or inactive historical people untouched', () => {
  const d = fixture(), before = structuredClone(d);
  assert.deepEqual(upgradePerformers(d).map(m => m.name), ['王工']);
  assert.equal(defaultUpgradePerformer(d), '王工');
  assert.equal(defaultUpgradePerformer(d, '李工'), '王工');
  assert.equal(defaultUpgradePerformer(d, '不存在的人'), '王工');
  assert.equal(defaultUpgradePerformer(d, '王工'), '王工');
  assert.deepEqual(d, before);
  d.members[0].active = '否';
  assert.equal(defaultUpgradePerformer(d, '李工'), '');
  assert.deepEqual(upgradePerformers(d), []);
});

test('upgrade creation rejects nonexistent and inactive performers without adding a batch or links', () => {
  for (const performer of ['不存在的人', '李工']) {
    const d = fixture(), before = structuredClone(d);
    assert.throws(() => createUpgrade(d, { ...input, performer }), /在用项目成员/);
    assert.deepEqual(d, before);
  }
});

test('upgrade result requires a current active performer while completed legacy history is retained', () => {
  const d = fixture();
  const historic = { record_id: 'HISTORIC', device_id: 'D2', performer: '李工', result: '成功', after_version: '1.5' };
  d.upgrades.push(structuredClone(historic));
  const row = createUpgrade(d, input)[0], before = structuredClone(d);
  for (const performer of ['不存在的人', '李工']) {
    assert.throws(() => finishUpgrade(d, row.record_id, {
      result: '成功', after_version: '2.0', date: TODAY, performer,
    }), /在用项目成员/);
    assert.deepEqual(d, before);
  }
  finishUpgrade(d, row.record_id, { result: '成功', after_version: '2.0', date: TODAY, performer: '王工' });
  assert.equal(row.performer, '王工');
  assert.equal(d.devices.find(v => v.device_id === 'D1').current_version, '2.0');
  assert.deepEqual(d.upgrades.find(u => u.record_id === historic.record_id), historic);
  assert.deepEqual(d.members, members);
});

test('a project with only Wang can complete upgrade and verification using the actual default', () => {
  const d = fixture();
  d.members = d.members.filter(m => m.member_id === 'WANG');
  const performer = defaultUpgradePerformer(d);
  const row = createUpgrade(d, { ...input, performer })[0];
  finishUpgrade(d, row.record_id, { result: '成功', after_version: '2.0', date: TODAY, performer });
  const task = action(d);
  linkVerification(d, [row.record_id], { type: 'tasks', id: task.task_id });
  recordVerification(d, 'tasks', task.task_id, { result: '通过', date: TODAY, performer, confirm: true });
  assert.deepEqual(upgradeVerificationState(d, row.record_id, 'tasks', task.task_id), { result: '通过', completed: true });
  const last = d.quantities.at(-1);
  assert.equal(last.performer_name, '王工');
  assert.equal(last.performed_by, 'WANG');
});

test('ordinary and case verification reject inactive or nonexistent performers without changing facts', () => {
  for (const type of ['tasks', 'tests']) {
    for (const performer of ['不存在的人', '李工']) {
      const d = fixture(), id = type === 'tasks' ? action(d).task_id : 'C1', before = structuredClone(d);
      assert.throws(() => recordVerification(d, type, id, {
        result: '通过', date: TODAY, performer, confirm: true,
      }), /在用项目成员/);
      assert.deepEqual(d, before);
    }
  }
});

test('an empty active roster has no synthetic default and cannot record an upgrade or verification', () => {
  const d = fixture();
  d.members.forEach(m => { m.active = '否'; });
  assert.equal(defaultUpgradePerformer(d), '');
  const before = structuredClone(d);
  assert.throws(() => createUpgrade(d, input), /在用项目成员/);
  assert.throws(() => recordVerification(d, 'tests', 'C1', {
    result: '通过', date: TODAY, performer: '王工', confirm: true,
  }), /在用项目成员/);
  assert.deepEqual(d, before);
});
