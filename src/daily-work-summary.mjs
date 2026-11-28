const ACTIVITY_SEGMENTS = [
  { key: 'implementation', label: '实施', unit: '项任务' },
  { key: 'issues', label: '问题', unit: '个问题' },
  { key: 'verification', label: '验证', unit: '条记录' },
  { key: 'supplements', label: '人工补充', unit: '条记录' },
];

function uniqueRowCount(rows) {
  const ids = new Set();
  for (const row of rows) {
    const id = row?.id ?? row?.record_id;
    // Old imported rows may lack identities. Each remains a visible entry.
    ids.add(id === undefined || id === null || id === '' ? Symbol() : id);
  }
  return ids.size;
}

// Missing archive counts stay unknown, so the denominator is never guessed.
export function compositionFromCounts(counts = {}) {
  const segments = ACTIVITY_SEGMENTS.map(segment => {
    const count = counts?.[segment.key];
    return { ...segment, count: Number.isSafeInteger(count) && count >= 0 ? count : null };
  });
  const complete = segments.every(segment => segment.count !== null);
  const total = complete ? segments.reduce((sum, segment) => sum + segment.count, 0) : null;
  return {
    total,
    segments: segments.map(segment => ({
      ...segment,
      percent: total === null ? null : total === 0 ? 0 : segment.count / total * 100,
    })),
  };
}

// Implementation entries have already been grouped by task for the daily list.
export function dailyWorkComposition({ implementation = [], issues = [], verification = [] } = {}, notes = []) {
  return compositionFromCounts({
    implementation: uniqueRowCount(implementation),
    issues: uniqueRowCount(issues),
    verification: uniqueRowCount(verification),
    supplements: uniqueRowCount(notes),
  });
}
