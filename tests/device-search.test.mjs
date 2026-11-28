import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeviceIndex, searchDevices, devicePage, matchDeviceIdentifiers, updateDeviceSelection,
  buildDeviceIssueIndex, deviceIssueIds, isOpenDeviceIssue,
} from '../src/device-search.mjs';
import { makeDemo, TODAY } from '../src/data.mjs';
import { saveIssue } from '../src/linked-work.mjs';
import { snapshot } from '../src/domain.mjs';
const devices = Array.from({ length: 1000 }, (_, i) => ({ device_id: `D${i + 1}`, vehicle_no: `AGV-${String(i + 1).padStart(4, '0')}`,
  equipment_no: `EQ-${String(i + 1).padStart(4, '0')}`, sn: `SN-${String(i + 1).padStart(6, '0')}`,
  kind: i < 500 ? 'AGV' : 'AMR', nameplate: i < 500 ? 'Q1P' : 'Q2P', implementation_batch: i < 250 ? '首批' : '后续批次' }));
const index = buildDeviceIndex(devices);
const issueLink = (deviceId, issueId = 'I1', extra = {}) => ({ source_type: 'issues', source_id: issueId, target_type: 'devices', target_id: deviceId, relation: '影响', status: '有效', ...extra });

test('1000-device search independently matches vehicle, secondary ID and SN', () => {
  for (const query of ['AGV-0999', 'EQ-0999', 'SN-000999', '  sn-000999  '])
    assert.deepEqual(searchDevices(index, { query }).map(e => e.id), ['D999']);
  assert.equal(searchDevices(index, { query: 'AGV-099' }).length, 10);
});
test('text identities preserve leading zeros and require exact batch matches', () => {
  const i = buildDeviceIndex([{ device_id: 'zero', vehicle_no: '0001' }, { device_id: 'one', vehicle_no: '1' }]);
  assert.deepEqual(matchDeviceIdentifiers(i, '0001').ids, ['zero']);
  assert.deepEqual(matchDeviceIdentifiers(i, '1').ids, ['one']);
  assert.deepEqual(matchDeviceIdentifiers(index, 'AGV-099').missing, ['AGV-099']);
});
test('multiword search and combined type/model/batch filters apply without modifying devices', () => {
  const before = JSON.stringify(devices);
  assert.equal(searchDevices(index, { query: 'agv 首批', kind: 'AGV', model: 'Q1P', batch: '首批' }).length, 250);
  assert.equal(searchDevices(index, { kind: 'AGV', model: 'Q2P' }).length, 0);
  assert.equal(JSON.stringify(devices), before);
});
test('scope filters support active explicit memberships and legacy primary scopes', () => {
  const i = buildDeviceIndex(devices, [{ scope_id: 'S1', name: '测试分组', kind: '设备范围' }, { scope_id: 'S2', name: '旧组', kind: '设备范围', active: false }],
    [{ source_type: 'scopes', source_id: 'S1', target_type: 'devices', target_id: 'D999', relation: '分组成员', status: '有效' },
      { source_type: 'scopes', source_id: 'S1', target_type: 'devices', target_id: 'D1', relation: '分组成员', status: '已解除' }]);
  assert.deepEqual(searchDevices(i, { scope: 'S1' }).map(e => e.id), ['D999']);
  assert.deepEqual(searchDevices(i, { query: '测试分组' }).map(e => e.id), ['D999']);
  assert.equal(i.scopes.has('S2'), false);
  const legacy = buildDeviceIndex([{ ...devices[0], scope_id: 'S1' }], [...i.scopes.values()]);
  assert.equal(searchDevices(legacy, { scope: 'S1' }).length, 1);
});
test('action restrictions intersect with search rather than expanding to all project devices', () => {
  assert.equal(searchDevices(index, { query: 'SN-000999', allowedIds: new Set(['D1']) }).length, 0);
  assert.deepEqual(matchDeviceIdentifiers(index, 'SN-000999\nEQ-0001', new Set(['D1'])),
    { ids: ['D1'], missing: [], ambiguous: [], outside: ['SN-000999'], duplicates: [], headerSkipped: false, total: 2 });
});
test('a 1000-row result renders through fixed-size pages and clamps stale page numbers', () => {
  const rows = searchDevices(index);
  assert.equal(devicePage(rows).rows.length, 20); assert.equal(devicePage(rows).pages, 50);
  assert.equal(devicePage(rows, 49).rows[19].id, 'D1000');
  assert.equal(devicePage(rows.slice(0, 1), 49).page, 0);
  assert.deepEqual(devicePage([]), { rows: [], page: 0, pages: 1, total: 0, from: 0, to: 0 });
});
test('Excel columns, mixed separators and a header resolve with no duplicate selection', () => {
  const p = matchDeviceIdentifiers(index, '车号\r\nAGV-0001\tSN-000001,EQ-0002；AGV-0002，AGV-0003;agv-0003');
  assert.deepEqual(p.ids, ['D1', 'D2', 'D3']); assert.equal(p.duplicates.length, 3); assert.equal(p.headerSkipped, true);
});
test('batch preview reports every missing token instead of silently omitting unknown IDs', () => {
  const p = matchDeviceIdentifiers(index, 'AGV-0001\n不存在1\n不存在2\nAGV-0999');
  assert.deepEqual(p.ids, ['D1', 'D999']); assert.deepEqual(p.missing, ['不存在1', '不存在2']);
});
test('identity collisions across fields remain ambiguous even if one candidate is in action scope', () => {
  const i = buildDeviceIndex([{ device_id: 'one', vehicle_no: 'SAME' }, { device_id: 'two', sn: 'same' }]);
  const p = matchDeviceIdentifiers(i, 'same', new Set(['one']));
  assert.deepEqual(p.ids, []); assert.deepEqual(p.ambiguous, [{ token: 'same', ids: ['one', 'two'] }]);
});
test('empty, whitespace and quoted cell values are handled without adding phantom devices', () => {
  assert.deepEqual(matchDeviceIdentifiers(index, '\n\t , ;').ids, []);
  assert.deepEqual(matchDeviceIdentifiers(index, '"AGV-0001"').ids, ['D1']);
});
test('selection survives searches and pages while removing one item preserves locked and hidden selections', () => {
  const selected = updateDeviceSelection(['D1'], ['D999', 'D1000']);
  assert.deepEqual(selected, ['D1', 'D999', 'D1000']);
  assert.deepEqual(updateDeviceSelection(selected, ['D1', 'D999'], 'remove', ['D1']), ['D1', 'D1000']);
  assert.deepEqual(updateDeviceSelection([], [], 'remove', ['D1']), ['D1']);
});
test('a shared issue found through multiple matched devices is returned only once', () => {
  const i = buildDeviceIssueIndex([issueLink('D1'), issueLink('D2'), issueLink('D1'), issueLink('D2', 'I2')]);
  assert.deepEqual([...deviceIssueIds(i, ['D1', 'D2'])], ['I1', 'I2']);
  assert.equal(i.byIssue.get('I1').size, 2); assert.equal(i.byDevice.get('D1').size, 1);
});
test('released links are excluded by default and explicitly available as historical associations', () => {
  const links = [issueLink('D1'), issueLink('D2', 'I2', { status: '已解除' })];
  assert.equal(deviceIssueIds(buildDeviceIssueIndex(links), ['D2']).size, 0);
  assert.deepEqual([...deviceIssueIds(buildDeviceIssueIndex(links, true), ['D2'])], ['I2']);
});
test('device issue lookup handles reversed links and ignores unrelated or inactive link types', () => {
  const i = buildDeviceIssueIndex([{ source_type: 'devices', source_id: 'D1', target_type: 'issues', target_id: 'I1', relation: '关联', status: '有效' },
    issueLink('D2', 'I2', { relation: '工作内容' }), issueLink('D3', 'I3', { status: '草稿' })]);
  assert.deepEqual([...deviceIssueIds(i, ['D1', 'D2', 'D3'])], ['I1']);
});
test('open device issue counts exclude resolved, closed and voided records', () => {
  assert.equal(['待处理', '处理中', '已解决', '已关闭', '已作废'].filter(status => isOpenDeviceIssue({ status })).length, 2);
});
test('saved bulk issue uses explicit IDs, keeps one issue and never includes newly imported devices', () => {
  const d = makeDemo(); d.devices = structuredClone(devices); d.issues = []; d.links = [];
  const facts = structuredClone({ tasks: d.tasks, quantities: d.quantities, tests: d.tests });
  const archived = snapshot(d), archivedText = JSON.stringify(archived);
  const ids = matchDeviceIdentifiers(index, devices.map(d => d.sn).join('\n')).ids;
  const issue = saveIssue(d, { title: '合成批量问题', description: '一批设备需要复核', severity: 'P2', status: '待处理',
    proposer_name: '李工', owner_name: '王工', occurred_at: TODAY, _deviceIds: ids });
  assert.equal(d.issues.length, 1); assert.equal(d.links.length, 1000);
  d.devices.push({ device_id: 'late', vehicle_no: 'AGV-1001' });
  const relations = buildDeviceIssueIndex(d.links);
  assert.equal(relations.byIssue.get(issue.issue_id).size, 1000);
  assert.equal(relations.byDevice.has('late'), false);
  assert.deepEqual({ tasks: d.tasks, quantities: d.quantities, tests: d.tests }, facts);
  assert.equal(JSON.stringify(archived), archivedText);
});
