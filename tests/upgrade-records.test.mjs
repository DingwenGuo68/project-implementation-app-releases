import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo, TODAY } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import { saveRelease, createAction, linkVerification, recordVerification, upgradeVerificationState } from '../src/linked-work.mjs';
import { addExecution, caseState } from '../src/domain.mjs';
import { projectDateTimeInput } from '../src/project-time.mjs';
import { createDetailedUpgrade, finishDetailedUpgrade, saveUpgradeMetadata, upgradeGroups, upgradeHistory,
  upgradeGroupKey, upgradeEnvironmentState, upgradeScope } from '../src/upgrade-records.mjs';

const setup = () => {
  const data = seedDeploymentDemo(makeDemo(), TODAY);
  data.project.timezone = 'Europe/Amsterdam';
  data.systems.push({ record_id: 'SYS-UPGRADE', record_kind: '系统软件', service_name: 'RCS', current_version: '1.0', test_versions: { current_version: '1.1-test' } });
  return data;
};
const input = (extra = {}) => ({ kind: '系统软件', environment: '测试环境', targets: ['systems:SYS-UPGRADE'],
  target_version: '2.0', reason: '验证修复', package: 'rcs-package-2.zip', content: '修复接口异常',
  department: 'RCS', publisher: '出包负责人', performer: '李工', registered_at: `${TODAY}T09:10`, ...extra });
const result = (extra = {}) => ({ result: '成功', after_version: '2.0', performer: '李工', completed_at: `${TODAY}T10:35`, ...extra });

test('standalone systems keep independent test and production versions with minute timestamps', () => {
  const data = setup();
  const testRow = createDetailedUpgrade(data, input())[0];
  assert.equal(testRow.environment, '测试环境');
  assert.equal(testRow.before_version, '1.1-test');
  assert.equal(testRow.department, 'RCS');
  assert.equal(testRow.publisher, '出包负责人');
  assert.equal(projectDateTimeInput(testRow.registered_at, data), `${TODAY}T09:10`);
  finishDetailedUpgrade(data, testRow.record_id, result());
  const object = data.systems.find(row => row.record_id === 'SYS-UPGRADE');
  assert.equal(object.current_version, '1.0');
  assert.equal(object.test_versions.current_version, '2.0');
  assert.equal(testRow.date, TODAY);
  assert.equal(projectDateTimeInput(testRow.completed_at, data), `${TODAY}T10:35`);
  const production = createDetailedUpgrade(data, input({ environment: '生产环境' }))[0];
  assert.equal(production.before_version, '1.0');
  finishDetailedUpgrade(data, production.record_id, result({ result: '失败', after_version: '1.0' }));
  assert.equal(object.current_version, '1.0');
  assert.equal(object.test_versions.current_version, '2.0');
  assert.equal(upgradeEnvironmentState(production).updated, false);
  assert.equal(upgradeEnvironmentState(production).label, '升级失败');
  const [group] = upgradeGroups([testRow, production]);
  assert.equal(group.rows.length, 2);
  assert.equal(group.environments['测试环境'].record_id, testRow.record_id);
  assert.equal(group.environments['生产环境'].record_id, production.record_id);
});

test('hardware has no environment and keeps device-version rules', () => {
  const data = setup();
  const row = createDetailedUpgrade(data, input({ kind: '设备软件', targets: ['devices:D1'], environment: '测试环境' }))[0];
  assert.equal(upgradeScope(row), 'hardware');
  assert.equal('environment' in row, false);
  finishDetailedUpgrade(data, row.record_id, result());
  assert.equal(data.devices.find(device => device.device_id === 'D1').current_version, '2.0');
  assert.equal(upgradeGroups([row])[0].scope, 'hardware');
});

test('invalid environments, dates, targets and issue links cannot partially create a batch', () => {
  for (const extra of [
    { environment: '' }, { targets: ['devices:D1'] }, { registered_at: TODAY },
    { registered_at: '2027-01-01T09:00' }, { targets: ['systems:SYS-UPGRADE', 'systems:MISSING'] },
    { issueIds: ['MISSING-ISSUE'] },
  ]) {
    const data = setup(), before = structuredClone(data);
    assert.throws(() => createDetailedUpgrade(data, input(extra)));
    assert.deepEqual(data, before);
  }
});

test('failure or invalid completion cannot change unrelated versions or invent a timestamp', () => {
  const data = setup(), row = createDetailedUpgrade(data, input())[0];
  const before = structuredClone(data);
  assert.throws(() => finishDetailedUpgrade(data, row.record_id, result({ result: '失败', after_version: '2.0' })), /失败不能/);
  assert.deepEqual(data, before);
  assert.throws(() => finishDetailedUpgrade(data, row.record_id, result({ completed_at: TODAY })), /精确到分钟/);
  assert.deepEqual(data, before);
});

test('grouping never joins different objects, packages, versions or release identities', () => {
  const base = { record_id: 'A', system_id: 'S1', kind: '系统软件', package: 'p.zip', target_version: '2' };
  const distinct = [base, { ...base, record_id: 'B', system_id: 'S2' }, { ...base, record_id: 'C', package: 'P.zip' },
    { ...base, record_id: 'D', target_version: '2.1' }, { ...base, record_id: 'E', release_id: 'R1' },
    { ...base, record_id: 'F', release_id: 'R2' }, { ...base, record_id: 'G', package: '' },
    { ...base, record_id: 'H', package: '' }];
  assert.equal(upgradeGroups(distinct).length, distinct.length);
  assert.notEqual(upgradeGroupKey(distinct[6]), upgradeGroupKey(distinct[7]));
});

test('environment latest attempt does not erase earlier success, failure or missing-environment history', () => {
  const base = { system_id: 'S1', kind: '系统软件', package: 'p.zip', target_version: '2' };
  const rows = [
    { ...base, record_id: 'A', environment: '测试环境', result: '成功', completed_at: '2026-09-27T10:00:00Z' },
    { ...base, record_id: 'B', environment: '测试环境', result: '失败', completed_at: '2026-09-28T10:00:00Z' },
    { ...base, record_id: 'C', result: '成功', date: '2026-09-25' },
  ];
  const before = structuredClone(rows), [group] = upgradeGroups(rows);
  assert.equal(group.environments['测试环境'].record_id, 'B');
  assert.equal(upgradeEnvironmentState(group.environments['测试环境']).updated, false);
  assert.equal(group.environments['生产环境'], null);
  assert.equal(group.unknownEnvironment, true);
  assert.equal(upgradeHistory({ upgrades: rows }, rows[0]).length, 3);
  assert.deepEqual(rows, before);
  assert.deepEqual(upgradeEnvironmentState(), { label: '未登记', time: '', result: '', updated: false });
});

test('shared release package is preserved and metadata editing cannot rewrite execution facts', () => {
  const data = setup();
  const release = saveRelease(data, { name: '修复包', package: 'shared-package.zip' });
  const row = createDetailedUpgrade(data, input({ release_id: release.id, package: '' }))[0];
  assert.equal(row.package, 'shared-package.zip');
  finishDetailedUpgrade(data, row.record_id, result());
  const completed = row.completed_at;
  saveUpgradeMetadata(data, row.record_id, { ...row, package: 'not-shared.zip', department: '平台', publisher: '新出包人',
    environment: '生产环境', completed_at: '', result: '失败', after_version: '9.0' });
  assert.equal(row.package, 'shared-package.zip');
  assert.equal(row.department, '平台');
  assert.equal(row.publisher, '新出包人');
  assert.equal(row.environment, '测试环境');
  assert.equal(row.completed_at, completed);
  assert.equal(row.result, '成功');
  assert.equal(row.after_version, '2.0');
});

test('standalone system verification is isolated by upgrade object and environment without creating a release', () => {
  const data = setup(), releaseCount = data.releases?.length || 0;
  const testRow = createDetailedUpgrade(data, input())[0];
  const production = createDetailedUpgrade(data, input({ environment: '生产环境' }))[0];
  finishDetailedUpgrade(data, testRow.record_id, result());
  const task = createAction(data, { name: '环境独立验证', parent_id: 'TPL-8.2', owner_name: '李工',
    planned_start: TODAY, planned_finish: '2026-10-02' });
  linkVerification(data, [testRow.record_id, production.record_id], { type: 'tasks', id: task.task_id });
  // A pending production upgrade must not block the completed test deployment.
  recordVerification(data, 'tasks', task.task_id, { upgradeId: testRow.record_id, environment: '测试环境',
    result: '通过', date: TODAY, performer: '李工', confirm: true });
  assert.equal(upgradeVerificationState(data, testRow.record_id, 'tasks', task.task_id).result, '通过');
  assert.equal(upgradeVerificationState(data, production.record_id, 'tasks', task.task_id).result, '待本次验证');
  assert.equal(task.status, '未开始');
  assert.equal(data.quantities.at(-1).verification_scope, '单次系统升级');
  assert.equal(Boolean(data.quantities.at(-1).release_id), false);
  assert.equal(data.releases?.length || 0, releaseCount);
  finishDetailedUpgrade(data, production.record_id, result());
  recordVerification(data, 'tasks', task.task_id, { upgradeId: production.record_id, environment: '生产环境',
    result: '失败', date: TODAY, performer: '李工', confirm: true });
  assert.equal(upgradeVerificationState(data, production.record_id, 'tasks', task.task_id).result, '失败');
  assert.equal(upgradeVerificationState(data, testRow.record_id, 'tasks', task.task_id).result, '通过');
});

test('environment verification of a linked case leaves its ordinary completion unchanged', () => {
  const data = setup(), row = createDetailedUpgrade(data, input())[0];
  finishDetailedUpgrade(data, row.record_id, result());
  const target = data.tests.find(item => item.record_id === 'C1'), before = caseState(target, data);
  linkVerification(data, [row.record_id], { type: 'tests', id: target.record_id });
  recordVerification(data, 'tests', target.record_id, { upgradeId: row.record_id, environment: '测试环境',
    result: '通过', date: TODAY, performer: '李工', confirm: true });
  assert.deepEqual(caseState(target, data), before);
  assert.equal(upgradeVerificationState(data, row.record_id, 'tests', target.record_id).completed, true);
});

test('cross-environment, wrong-version and unlinked standalone system verification are rejected atomically', () => {
  const data = setup(), row = createDetailedUpgrade(data, input())[0];
  finishDetailedUpgrade(data, row.record_id, result());
  const task = createAction(data, { name: '范围验证', parent_id: 'TPL-8.2', owner_name: '李工', planned_start: TODAY, planned_finish: '2026-10-02' });
  linkVerification(data, [row.record_id], { type: 'tasks', id: task.task_id });
  const before = structuredClone(data), member = data.members.find(item => item.name === '李工');
  assert.throws(() => recordVerification(data, 'tasks', task.task_id, { upgradeId: row.record_id, environment: '生产环境',
    result: '通过', date: TODAY, performer: '李工', confirm: true }), /环境.*不一致/);
  assert.deepEqual(data, before);
  assert.throws(() => recordVerification(data, 'tasks', task.task_id, { result: '通过', date: TODAY, performer: '李工', confirm: true }), /系统升级对象与环境/);
  assert.deepEqual(data, before);
  const event = { record_kind: '实际执行', execution_kind: '发布验证', verification_scope: '单次系统升级',
    task_id: task.task_id, upgrade_id: row.record_id, verification_type: 'tasks', verification_id: task.task_id,
    environment: '测试环境', actual_version: '2.0', business_date: TODAY, performed_by: member.member_id,
    test_result: '通过', work_confirmed: true };
  for (const extra of [{ environment: '生产环境' }, { actual_version: 'wrong' }, { upgrade_id: 'MISSING' },
    { verification_id: 'UNLINKED' }, { release_id: 'invented' }, { business_date: '2026-09-27' }]) {
    assert.throws(() => addExecution(data, { ...event, ...extra }));
    assert.deepEqual(data, before);
  }
});

test('scoped system verification refuses hardware objects and unsuccessful deployments', () => {
  for (const hardware of [false, true]) {
    const data = setup();
    const row = createDetailedUpgrade(data, input(hardware ? { kind: '设备软件', targets: ['devices:D1'] } : {}))[0];
    if (hardware) finishDetailedUpgrade(data, row.record_id, result());
    const task = createAction(data, { name: '对象验证', parent_id: 'TPL-8.2', owner_name: '李工', planned_start: TODAY, planned_finish: '2026-10-02' });
    linkVerification(data, [row.record_id], { type: 'tasks', id: task.task_id });
    const before = structuredClone(data);
    assert.throws(() => recordVerification(data, 'tasks', task.task_id, { upgradeId: row.record_id, environment: '测试环境',
      result: '通过', date: TODAY, performer: '李工', confirm: true }));
    assert.deepEqual(data, before);
  }
});
