// Shared, local search over actual project devices; identities stay strings.
export const DEVICE_PAGE_SIZE = 20;
export const deviceText = value => String(value ?? '').trim().toLocaleLowerCase();
export const deviceIdentity = d => d?.vehicle_no || d?.equipment_no || d?.sn || d?.device_id || '未登记设备';
export const deviceIdentityDetails = d => [d?.vehicle_no && `车号 ${d.vehicle_no}`, d?.equipment_no && `编号 ${d.equipment_no}`, d?.sn && `SN ${d.sn}`].filter(Boolean).join(' · ');
export function buildDeviceIndex(devices, scopes = [], links = []) {
  const byId = new Map(), byIdentity = new Map(), groups = new Map();
  const activeScopes = new Map(scopes.filter(s => s.active !== false && s.kind === '设备范围').map(s => [s.scope_id, s]));
  for (const l of links) {
    if (l.status !== '有效' || l.relation !== '分组成员' || l.source_type !== 'scopes' || l.target_type !== 'devices' || !activeScopes.has(l.source_id)) continue;
    if (!groups.has(l.target_id)) groups.set(l.target_id, new Set());
    groups.get(l.target_id).add(l.source_id);
  }
  for (const d of devices) {
    const scopeIds = new Set(groups.get(d.device_id) || []);
    if (activeScopes.has(d.scope_id)) scopeIds.add(d.scope_id);
    const identities = [...new Set([d.vehicle_no, d.equipment_no, d.sn].map(deviceText).filter(Boolean))];
    const fields = [d.vehicle_no, d.equipment_no, d.sn, d.kind, d.nameplate, d.implementation_batch,
      ...[...scopeIds].map(id => activeScopes.get(id)?.name)].map(deviceText).filter(Boolean);
    const entry = { device: d, id: d.device_id, identities, scopeIds, text: fields.join('\n') };
    byId.set(d.device_id, entry);
    for (const identity of identities) {
      if (!byIdentity.has(identity)) byIdentity.set(identity, new Set());
      byIdentity.get(identity).add(d.device_id);
    }
  }
  return { entries: [...byId.values()], byId, byIdentity, scopes: activeScopes };
}
export function searchDevices(index, { query = '', kind = '', model = '', batch = '', scope = '', allowedIds = null } = {}) {
  const words = deviceText(query).split(/\s+/).filter(Boolean);
  return index.entries.filter(e => (!allowedIds || allowedIds.has(e.id)) &&
    (!kind || e.device.kind === kind) && (!model || e.device.nameplate === model) &&
    (!batch || e.device.implementation_batch === batch) && (!scope || e.scopeIds.has(scope)) &&
    words.every(word => e.text.includes(word)));
}
export function devicePage(rows, requestedPage = 0, size = DEVICE_PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(Math.max(0, requestedPage), pages - 1);
  return { rows: rows.slice(page * size, (page + 1) * size), page, pages, total: rows.length,
    from: rows.length ? page * size + 1 : 0, to: Math.min((page + 1) * size, rows.length) };
}
const HEADERS = new Set(['车号', '设备编号', '其他设备编号', 'sn', 'sn序列号', '序列号', 'vehicle_no', 'equipment_no']);
export function matchDeviceIdentifiers(index, text, allowedIds = null) {
  const tokens = String(text).split(/[\n\r\t,，;；]+/).map(v => v.trim().replace(/^"(.*)"$/, '$1').trim()).filter(Boolean);
  const headerSkipped = !!tokens.length && HEADERS.has(deviceText(tokens[0]));
  if (headerSkipped) tokens.shift();
  const seenTokens = new Set(), seenDevices = new Set();
  const out = { ids: [], missing: [], ambiguous: [], outside: [], duplicates: [], headerSkipped, total: tokens.length };
  for (const token of tokens) {
    const key = deviceText(token);
    if (seenTokens.has(key)) { out.duplicates.push(token); continue; }
    seenTokens.add(key);
    const ids = [...(index.byIdentity.get(key) || [])];
    // A cross-field identity collision must never silently pick a device.
    if (ids.length > 1) { out.ambiguous.push({ token, ids }); continue; }
    if (!ids.length) { out.missing.push(token); continue; }
    if (allowedIds && !allowedIds.has(ids[0])) { out.outside.push(token); continue; }
    if (seenDevices.has(ids[0])) { out.duplicates.push(token); continue; }
    seenDevices.add(ids[0]); out.ids.push(ids[0]);
  }
  return out;
}
export function updateDeviceSelection(selected, ids, mode = 'add', locked = []) {
  const result = new Set(selected), lockedSet = new Set(locked);
  for (const id of ids) {
    if (mode === 'add') result.add(id);
    else if (!lockedSet.has(id)) result.delete(id);
  }
  for (const id of lockedSet) result.add(id);
  return [...result];
}
export const isOpenDeviceIssue = issue => !['已解决', '已关闭', '已作废'].includes(issue.status);
export function buildDeviceIssueIndex(links, includeReleased = false) {
  const byDevice = new Map(), byIssue = new Map();
  for (const l of links) {
    if (!(l.status === '有效' || includeReleased && l.status === '已解除') || !['关联', '影响'].includes(l.relation)) continue;
    const forward = l.source_type === 'issues' && l.target_type === 'devices';
    const reverse = l.source_type === 'devices' && l.target_type === 'issues';
    if (!forward && !reverse) continue;
    const deviceId = forward ? l.target_id : l.source_id, issueId = forward ? l.source_id : l.target_id;
    if (!byDevice.has(deviceId)) byDevice.set(deviceId, new Set());
    if (!byIssue.has(issueId)) byIssue.set(issueId, new Set());
    byDevice.get(deviceId).add(issueId); byIssue.get(issueId).add(deviceId);
  }
  return { byDevice, byIssue };
}
export function deviceIssueIds(index, deviceIds) {
  return new Set([...deviceIds].flatMap(id => [...(index.byDevice.get(id) || [])]));
}
