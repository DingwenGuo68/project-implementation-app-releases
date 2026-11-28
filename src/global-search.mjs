import { deviceIdentity, deviceIdentityDetails } from "./device-search.mjs";

const norm = value => String(value ?? "").trim().toLocaleLowerCase();

// 顶栏搜索：任务名、问题标题/描述，以及设备车号、设备编号、SN 和已登记 IP。
// 结果按原记录 ID 定位，不按显示名称猜配。
export function globalSearch(data, query, { devices = true } = {}) {
  const q = norm(query);
  if (!q) return [];
  const tasks = data.tasks
    .filter(t => norm(t.name).includes(q))
    .slice(0, 5)
    .map(t => ({
      id: t.task_id, label: t.name, type: "任务", page: "plan",
      selection: { taskId: t.task_id, major: t.major_no },
    }));
  const issues = data.issues
    .filter(i => norm(i.title).includes(q) || norm(i.description).includes(q))
    .slice(0, 3)
    .map(i => ({
      id: i.issue_id, label: i.title, type: "问题", page: "issues",
      selection: { issueId: i.issue_id },
    }));
  if (!devices) return tasks.concat(issues);
  const ipsByDevice = new Map();
  for (const s of data.systems || []) {
    if (!s.device_id || !s.ip) continue;
    if (!ipsByDevice.has(s.device_id)) ipsByDevice.set(s.device_id, []);
    ipsByDevice.get(s.device_id).push(String(s.ip));
  }
  const deviceResults = [];
  for (const d of data.devices || []) {
    const ips = ipsByDevice.get(d.device_id) || [];
    const ip = ips.find(value => norm(value).includes(q));
    if (![d.vehicle_no, d.equipment_no, d.sn].some(v => norm(v).includes(q)) && !ip) continue;
    const details = [deviceIdentityDetails(d), ip && `IP ${ip}`].filter(Boolean).join(" · ");
    deviceResults.push({
      id: d.device_id,
      label: deviceIdentity(d) + (details ? `（${details}）` : ""),
      type: "设备", page: "devices",
      selection: { tab: "devices", recordId: d.device_id },
    });
    if (deviceResults.length === 5) break;
  }
  return tasks.concat(issues, deviceResults);
}
