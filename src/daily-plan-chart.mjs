const NICE_STEPS = [1, 2, 2.5, 5, 10];
const finiteNumber = value => typeof value === 'number' && Number.isFinite(value) ? value : null;

export function chartAxis(rows) {
  const values = rows.flatMap(row => [row.planned, row.actual]).filter(value => value !== null);
  const lowest = Math.min(0, ...values);
  const highest = Math.max(0, ...values);
  const span = highest - lowest || 1;
  const roughStep = span / 4;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const integersOnly = values.every(Number.isInteger);
  const factor = NICE_STEPS.find(value => value * magnitude >= roughStep &&
    (!integersOnly || Number.isInteger(value * magnitude))) || 10;
  const step = Math.max(factor * magnitude, integersOnly ? 1 : 0);
  const precision = Math.min(12, Math.max(0, -Math.floor(Math.log10(step)) + 2));
  const rounded = value => Number(value.toFixed(precision));
  const min = rounded(Math.floor(lowest / step + 1e-10) * step);
  const max = rounded(Math.ceil(highest / step - 1e-10) * step) || (min === 0 ? step : 0);
  const tickCount = Math.round((max - min) / step);
  const ticks = Array.from({ length: tickCount + 1 }, (_, index) => rounded(min + index * step));
  return { min, max, step, ticks, zeroPercent: (0 - min) / (max - min) * 100 };
}

function chartBar(value, axis) {
  if (value === null) return null;
  const position = (value - axis.min) / (axis.max - axis.min) * 100;
  return {
    left: Math.min(position, axis.zeroPercent),
    width: Math.abs(position - axis.zeroPercent),
  };
}

const text = value => typeof value === 'string' ? value.trim() : '';

function typeOf(row, progress) {
  const historical = progress?.version === 'daily-plan-comparison.v1';
  const key = text(row.taskTypeKey), label = text(row.taskTypeLabel);
  if (!historical && key && label) return { key, label, path: text(row.taskTypePath) };
  return historical
    ? { key: 'legacy-unrecorded-type', label: '历史任务（未记录类型）', path: '' }
    : { key: 'unclassified-type', label: '未分类任务', path: '' };
}

// Type defines the visible category. Units only partition its numeric axes:
// one type can contain different units, and one unit can belong to many types.
export function buildDailyPlanChart(progress) {
  const groups = new Map();
  for (const row of progress?.rows || []) {
    const type = typeOf(row, progress);
    const unit = String(row.unit ?? '').trim();
    if (!groups.has(type.key)) groups.set(type.key, { ...type, rows: [] });
    groups.get(type.key).rows.push({ ...row, unit, planned: finiteNumber(row.planned), actual: finiteNumber(row.actual) });
  }
  const types = [...groups.values()];
  for (const group of types) {
    const sameName = types.filter(item => item.label === group.label);
    group.displayLabel = sameName.length > 1 ? group.path || group.label : group.label;
  }
  // Identically named branches stay separate. Frozen paths identify them when
  // available; the final ordinal also covers duplicate names at the same path.
  const displayNames = new Map();
  for (const group of types) {
    if (!displayNames.has(group.displayLabel)) displayNames.set(group.displayLabel, []);
    displayNames.get(group.displayLabel).push(group);
  }
  for (const sameDisplay of displayNames.values())
    if (sameDisplay.length > 1) sameDisplay.forEach((group, index) => { group.displayLabel += `（${index + 1}）`; });
  const withUnits = group => {
    const units = new Map();
    for (const row of group.rows) {
      if (!units.has(row.unit)) units.set(row.unit, { key: row.unit, unit: row.unit, rows: [] });
      units.get(row.unit).rows.push(row);
    }
    return { ...group, units: [...units.values()].map(unit => {
      const axis = chartAxis(unit.rows);
      return { ...unit, axis, rows: unit.rows.map(row => ({
        ...row, plannedBar: chartBar(row.planned, axis), actualBar: chartBar(row.actual, axis),
      })) };
    }) };
  };
  return types.map(withUnits);
}

// Chart groups for the UI: "全部任务类型" first (every task, one scale per unit), then each type.
export function buildDailyPlanChartGroups(progress) {
  const typed = buildDailyPlanChart(progress);
  if (typed.length < 2) return typed;
  const rows = (progress?.rows || []).map(row => ({ ...row, typeLabel: text(row.taskTypeLabel) || '未分类' }));
  const [all] = buildDailyPlanChart({ ...progress, rows: rows.map(row => ({ ...row, taskTypeKey: '__all__', taskTypeLabel: '全部任务类型', taskTypePath: '' })) });
  return [{ ...all, key: '__all__', label: '全部任务类型', displayLabel: '全部任务类型', path: '' }, ...typed];
}

export function resolveDailyPlanChartView(groups, view = {}, date, pageSize = 6) {
  const selectedType = groups.find(group => group.key === view.taskType);
  const legacyType = !view.taskType && view.unit !== undefined
    ? groups.find(group => group.units.some(unit => unit.key === view.unit)) : null;
  const preferred = groups.find(group => group.key === '__all__') || groups.find(group => group.rows.some(row => row.planned > 0)) || groups[0];
  const group = selectedType || legacyType || preferred;
  const selectedUnit = group?.units.find(unit => unit.key === view.unit);
  const unit = selectedUnit || group?.units.find(item => item.rows.some(row => row.planned > 0)) || group?.units[0];
  const pages = Math.max(1, Math.ceil((unit?.rows.length || 0) / pageSize));
  const canRestorePage = selectedType && selectedUnit && (!view.date || view.date === date);
  const page = canRestorePage && Number.isInteger(view.page)
    ? Math.max(0, Math.min(view.page, pages - 1)) : 0;
  return { group, unit, pages, page, rows: unit?.rows.slice(page * pageSize, (page + 1) * pageSize) || [] };
}
