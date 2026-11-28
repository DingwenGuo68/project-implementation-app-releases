import { formatProjectDateTime } from './project-time.mjs';
import { blocks } from './domain.mjs';
import { progressHolds } from './progress-impact.mjs';
import { activeTask } from '../data-model/engineering/rules.mjs';

export const issueElement = value => String(value ?? '').trim() || '未标注';
const text = value => String(value ?? '').trim().toLocaleLowerCase();

export function issueImpactIndex(data, day) {
  const index = new Map();
  const issueIds = new Set(data.issues.map(issue => issue.issue_id));
  const taskIds = new Set(data.tasks.filter(activeTask).map(task => task.task_id));
  function count(relations, key) {
    for (const link of relations) {
      if (link.source_type !== 'issues' || !issueIds.has(link.source_id)) continue;
      const totals = index.get(link.source_id) || { blocked: 0, review: 0 };
      totals[key]++;
      index.set(link.source_id, totals);
    }
  }
  count(blocks(data), 'blocked');
  count(progressHolds(data, undefined, day).filter(link => taskIds.has(link.target_id)), 'review');
  return index;
}

export function matchesIssueElements(issue, filters, impact, data) {
  const { keyword, status, effect, source, phase, org } = filters;
  const query = text(keyword);
  const fields = [issue.title, issue.description, issue.root_cause, issue.temporary_solution,
    issue.permanent_solution, issue.resolution, issue.issue_type, issue.severity,
    issue.proposer_name, issue.owner_name, issue.status, issue.external_no, issue.reported_at,
    issue.discovered_at, issue.source_sheet, issue.source_number, issue.source_row];
  if (data && issue.reported_at) fields.push(formatProjectDateTime(issue.reported_at, data));
  if (query && !fields.some(value => text(value).includes(query))) return false;
  if (status && issueElement(issue.status) !== status) return false;
  if (source && issueElement(issue.discovery_party) !== source) return false;
  if (phase && issueElement(issue.phase) !== phase) return false;
  if (org && issueElement(issue.responsible_org) !== org) return false;
  if (effect === 'blocked') return !!impact?.blocked;
  if (effect === 'review') return !!impact?.review;
  if (effect === 'clear') return !impact?.blocked && !impact?.review;
  return true;
}
