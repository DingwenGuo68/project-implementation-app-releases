import { MAJORS } from './data.mjs';
import { dailyTaskDisplay } from './domain.mjs';
import { chartAxis } from './daily-plan-chart.mjs';

const text = value => typeof value === 'string' ? value.trim() : '';
const amount = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const kinds = new Set(['nodes', 'tests', 'deployments']);

function nodeRow(row, index) {
  const taskId = text(row.node_id);
  const major = typeof row.major_no === 'number' && Number.isFinite(row.major_no)
    ? String(row.major_no) : text(row.major_no);
  const majorIndex = /^\d+$/.test(major) ? Number(major) - 1 : -1;
  const name = text(row.name) || MAJORS[majorIndex] || (major ? `历史节点 ${major}` : '未命名节点');
  return {
    key: taskId ? `node:${taskId}` : `legacy-node:${major}:${index}`,
    taskId,
    label: major ? `${major.padStart(2, '0')} ${name}` : name,
    scope: '', unit: '项任务',
    planned: amount(row.planned), actual: amount(row.completed),
    auxValue: null, auxLabel: '', blocked: amount(row.blocked),
  };
}

function quantityRow(row, index, kind, labels, confirmedTasks) {
  const display = dailyTaskDisplay(row, labels, confirmedTasks);
  const taskId = text(row.task_id);
  return {
    key: taskId ? `${kind}:${taskId}` : `${kind}:unrecorded:${index}`,
    taskId,
    label: text(display.name) || taskId || '未命名任务',
    scope: text(display.scope), unit: text(display.unit),
    planned: amount(row.target), actual: amount(row.confirmed),
    auxValue: amount(kind === 'tests' ? row.planned_today : row.today),
    auxLabel: kind === 'tests' ? '当日日目标' : '当日净完成',
    blocked: amount(row.blocked),
  };
}

// These views only reshape the selected snapshot and its frozen display labels.
// They never read live tasks or fill missing historical quantities with zero.
export function buildDailyCumulativeGroups(snap, kind, labels, confirmedTasks = []) {
  if (!kinds.has(kind) || !Array.isArray(snap?.[kind])) return [];
  const groups = new Map();
  snap[kind].forEach((source, index) => {
    if (!source || typeof source !== 'object') return;
    const row = kind === 'nodes' ? nodeRow(source, index)
      : quantityRow(source, index, kind, labels, confirmedTasks);
    if (!groups.has(row.unit)) groups.set(row.unit, { key: row.unit, unit: row.unit, rows: [] });
    groups.get(row.unit).rows.push(row);
  });
  return [...groups.values()].map(group => ({ ...group, axis: chartAxis(group.rows) }));
}

export function resolveDailyCumulativeView(groups, view = {}, date, pageSize = 6) {
  const selected = groups.find(group => group.key === view.unit);
  const group = selected || groups[0];
  const size = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : 6;
  const pages = Math.max(1, Math.ceil((group?.rows.length || 0) / size));
  const canRestore = Boolean(selected) && typeof date === 'string' && view.date === date;
  const page = canRestore && Number.isSafeInteger(view.page)
    ? Math.max(0, Math.min(view.page, pages - 1)) : 0;
  return { group, pages, page, rows: group?.rows.slice(page * size, (page + 1) * size) || [] };
}
