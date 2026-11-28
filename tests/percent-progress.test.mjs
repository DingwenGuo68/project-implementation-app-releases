import test from 'node:test';
import assert from 'node:assert/strict';
import { validateExecutions } from '../data-model/engineering/rules.mjs';
import { blankProject, savePlanNode, splitDirectRoot } from '../src/project-config.mjs';
import { dailyReferences } from '../src/daily-references.mjs';
import { metrics } from '../src/domain.mjs';
import { applyDeploymentBatch } from '../src/deployment-batch.mjs';
import { buildGanttExport } from '../src/gantt-export.mjs';
import { percentProgress, savePercentProgress } from '../src/percent-progress.mjs';

const day = '2026-11-17';
const dates = { planned_start: day, planned_finish: day };
const setup = () => {
  const d = blankProject();
  d.members.push({ member_id: 'TECH', name: '李工' });
  return d;
};
const create = (d, name, settings) => savePlanNode(d, { name, ...dates, ...settings });
const register = (d, t, input) => savePercentProgress(d, t.task_id, { performer: 'TECH', ...input }, day);
const finish = (d, t) => savePlanNode(d, { ...t, status: '已完成', actual_finish: day });

test('overall progress on a direct root records cumulative percent, then awaits explicit completion', () => {
  const d = setup();
  const task = create(d, '地面划线', { execution_role: '直接执行' });
  const before = structuredClone(d);
  for (const percent of ['', -1, 100.01]) {
    assert.throws(() => register(d, task, { mode: 'percent_overall', percent }), /0 到 100/);
    assert.deepEqual(d, before);
  }
  const first = register(d, task, { mode: 'percent_overall', percent: 62.5 });
  assert.equal(task.status, '进行中');
  assert.equal(task.actual_start, day);
  assert.equal(percentProgress(d, task).label, '62.5%');
  assert.throws(() => finish(d, task), /100%/);
  assert.throws(() => register(d, task, { mode: 'percent_overall', percent: 100 }), /已有更新/);
  register(d, task, { mode: 'percent_overall', percent: 100, previousId: first.record_id });
  assert.equal(task.actual_finish, undefined);
  assert.equal(metrics(d, day).completed, 0);
  finish(d, task);
  assert.equal(metrics(d, day).completed, 1);
  const activity = dailyReferences(d, day).implementation;
  assert.equal(activity.length, 1);
  assert.match(activity[0].detail, /100%.*实际完成/);
  assert.ok(validateExecutions(d.tasks, d.quantities, d.tests));
  assert.throws(() => register(d, task, { mode: 'percent_overall', percent: 98 }), /尚未确认完成/);
});

test('child action requires every named area at 100% and preserves previous snapshots', () => {
  const d = setup();
  const root = create(d, '施工阶段', {});
  const task = create(d, '地面贴码', { node_type: '实施动作', parent_id: root.task_id });
  assert.throws(() => register(d, root, { mode: 'percent_overall', percent: 15 }), /可登记进度/);
  const first = register(d, task, { mode: 'percent_regions', regions: [
    { id: 'A', name: '东区', percent: 100 }, { id: 'B', name: '西区', percent: 25 },
  ] });
  assert.equal(percentProgress(d, task).label, '1/2 区域达 100%');
  assert.throws(() => finish(d, task), /100%/);
  assert.throws(() => register(d, task, { mode: 'percent_regions', previousId: first.record_id,
    regions: [{ id: 'A', name: '东区', percent: 100 }] }), /保留已登记的区域/);
  assert.throws(() => register(d, task, { mode: 'percent_regions', previousId: first.record_id, regions: [
    { id: 'A', name: '同一区', percent: 100 }, { id: 'B', name: ' 同一区 ', percent: 100 },
  ] }), /不能重复/);
  register(d, task, { mode: 'percent_regions', previousId: first.record_id, regions: [
    { id: 'A', name: '东区', percent: 100 }, { id: 'B', name: '西侧通道', percent: 100 },
  ] });
  assert.equal(JSON.parse(first.progress_payload).regions[1].percent, 25);
  assert.equal(metrics(d, day).completed, 0);
  finish(d, task);
  assert.equal(metrics(d, day).completed, 1);
  const exported = buildGanttExport(d, { selectedIds: [task.task_id], language: 'en' });
  const row = exported.rows.find(row => row.id === task.task_id);
  assert.equal(row.progress, null);
  assert.equal(row.progressLabel, '2/2 areas at 100%');
});

test('batch settings and direct-root split retain progress, configuration and the original task ID', () => {
  const d = setup();
  const root = create(d, '货架搭建', { execution_role: '直接执行', owner_id: 'TECH', owner_name: '李工' });
  assert.equal(applyDeploymentBatch(d, [{ task_id: root.task_id, mode: 'percent_regions' }]).readyCount, 1);
  assert.equal(root.progress_mode, 'percent_regions');
  assert.throws(() => finish(d, root), /100%/);
  const event = register(d, root, { mode: 'percent_regions', regions: [{ name: '货架北排', percent: 85 }] });
  const split = splitDirectRoot(d, root.task_id, '货架安装阶段');
  assert.equal(split.action.task_id, root.task_id);
  assert.equal(percentProgress(d, split.action).event.record_id, event.record_id);
  assert.equal(percentProgress(d, split.stage), null);
  assert.equal(d.quantities.length, 1);
});
