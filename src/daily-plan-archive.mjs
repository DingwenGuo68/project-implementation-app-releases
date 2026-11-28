import { validDate } from '../data-model/engineering/rules.mjs';
import { dailyPlanProgress } from './daily-plan-progress.mjs';
import { projectTimezone } from './project-time.mjs';
import { DAILY_TASK_TYPE_FIELDS } from './daily-task-type.mjs';

const ARCHIVE_VERSION = 'daily-plan-comparison.v2';
const READABLE_VERSIONS = new Set(['daily-plan-comparison.v1', ARCHIVE_VERSION]);

export function archiveDailyPlanComparison(data, day) {
  if (!validDate(day)) throw Error('日计划对照归档日期无效');
  const progress = dailyPlanProgress(data, day);
  return {
    version: ARCHIVE_VERSION,
    date: day,
    timezone: projectTimezone(data),
    isFuture: progress.isFuture,
    rows: progress.rows.map(row => ({
      taskId: String(row.taskId ?? ''),
      name: row.name,
      wbs: String(row.wbs ?? ''),
      unit: row.unit,
      ...Object.fromEntries(DAILY_TASK_TYPE_FIELDS.map(field => [field, row[field]])),
      planned: row.planned,
      actual: row.actual,
      status: row.status,
      readOnly: row.readOnly,
      ...(row.actualError ? { actualError: row.actualError } : {}),
    })),
  };
}

export function readArchivedDailyPlanComparison(report) {
  const saved = report?.dailyPlanComparison;
  const reportDate = report?.date || report?.payload?.date;
  if (!saved || !READABLE_VERSIONS.has(saved.version) || !validDate(saved.date) ||
      reportDate && reportDate !== saved.date || typeof saved.timezone !== 'string' ||
      typeof saved.isFuture !== 'boolean' || !Array.isArray(saved.rows)) return null;
  const validAmount = value => value === null || Number.isFinite(value);
  const validRows = saved.rows.every(row => row &&
    ['taskId', 'name', 'wbs', 'unit', 'status'].every(field => typeof row[field] === 'string') &&
    validAmount(row.planned) && (row.planned === null || row.planned >= 0) &&
    validAmount(row.actual) && typeof row.readOnly === 'boolean' &&
    (row.actualError === undefined || typeof row.actualError === 'string') &&
    (saved.version !== ARCHIVE_VERSION || DAILY_TASK_TYPE_FIELDS.every(field => typeof row[field] === 'string') &&
      row.taskTypeKey.trim() && row.taskTypeLabel.trim() && row.taskTypeSource.trim()));
  // v1 has no frozen type. Preserve it verbatim; the chart labels the absence
  // rather than looking up today's task hierarchy or guessing from old WBS.
  return validRows ? saved : null;
}
