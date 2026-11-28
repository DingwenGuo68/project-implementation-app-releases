// Splits the open blockers by whether anyone registered progress on the issue that day.
// Blockers nobody touched come first: they are the ones that need chasing.
export function blockerFollowUp(summary) {
  const rows = summary?.blockers?.rows || [];
  const touched = new Set((summary?.issueActivity?.rows || []).map(row => row.issueId));
  const marked = rows.map(row => ({ ...row, touchedToday: touched.has(row.issueId) }));
  const stale = marked.filter(row => !row.touchedToday);
  return {
    rows: [...stale, ...marked.filter(row => row.touchedToday)],
    staleIssueIds: stale.map(row => row.issueId),
    staleTaskIds: [...new Set(stale.flatMap(row => row.taskIds || []))],
  };
}
