import { projectBusinessDay } from "./project-time.mjs";
import { NETWORK_REQUIRED_FIELDS, validNetworkAddress, validSubnet } from './network-fields.mjs';

export function taskAreaLabel(data, task) {
  const scope = task.scope_id ? data.scopes.find(row => row.scope_id === task.scope_id) : null;
  return task.work_area || scope?.work_area || scope?.name || "";
}
// Recommendation names are only offered in creation forms; instances come from PM configuration.
export const HARDWARE_CATEGORIES = [
  "机器人",
  "人工工作站",
  "安全系统",
  "货架施工",
  "外部设备",
];
export const NETWORK_POLICIES = [
  "待确认",
  "入网并由我方记录",
  "入网由客户负责，可不记录",
  "无需入网",
];
export const ACTION_SUGGESTIONS = [
  "开箱检查",
  "安装检查",
  "入网与通信检查",
  "单体测试",
  "货架搭建",
  "贴码",
  "搭建质量检查",
  "联合调试",
];
export const isConstructionScope = (s) =>
  s?.kind === "施工范围" || s?.device_kind === "货架";
export const isHardwareScope = (s) =>
  s?.kind === "设备范围" || s?.kind === "施工范围";
export function scopeCategory(s) {
  if (s?.hardware_category?.trim()) return s.hardware_category.trim();
  // Read-only compatibility for explicit old types; no persisted classification or networking decision.
  if (isConstructionScope(s)) return "货架施工";
  if (s?.device_kind === "AGV") return "机器人";
  return "待归类";
}
export const hardwareCategories = (d) => [
  ...new Set([
    ...d.scopes.filter(s=>s.active!==false&&isHardwareScope(s)).map(scopeCategory),
    ...d.tasks.filter(t => ["设备部署", "硬件实施"].includes(t.category) && t.applicability !== "不适用" && t.status !== "已取消" && t.hardware_category?.trim()).map(t => t.hardware_category.trim()),
  ]),
];
export const scopeDevices = (d,scopeId) => {
  if(!scopeId)return [];
  const ids=new Set(d.links.filter(l=>l.status==='有效'&&l.relation==='分组成员'&&l.source_type==='scopes'&&l.source_id===scopeId&&l.target_type==='devices').map(l=>l.target_id));
  return d.devices.filter(v=>v.scope_id===scopeId||ids.has(v.device_id));
};
export const deviceScopes = (d,device) => d.scopes.filter(s=>s.active!==false&&scopeDevices(d,s.scope_id).some(v=>v.device_id===device?.device_id));
export const deviceCategories = (d,device) => deviceScopes(d,device).map(scopeCategory);
export const deviceCategory = (d, device) => deviceCategories(d,device).join(' / ') || '待归类';
export function isRobotDevice(device, d = null) {
  const kind = String(device?.kind || '').trim();
  if (/^(AGV|AMR)$/i.test(kind) || /机器人|robot/i.test(kind)) return true;
  // Grouping is organizational. A charger in a robot batch remains a charger.
  if (kind) return false;
  if (!d) return false;
  const groups = Array.isArray(device?._scopeIds)
    ? d.scopes.filter(s => device._scopeIds.includes(s.scope_id))
    : deviceScopes(d, device);
  return groups.some(s => scopeCategory(s) === '机器人');
}
export const deviceModelLabel = (device, d = null) =>
  isRobotDevice(device, d) ? '铭牌型号' : '设备型号（选填）';
export const selectableDeviceScopes = (d) => d.scopes.filter(s =>
  s.active !== false && s.kind === '设备范围' && !isConstructionScope(s));
// New memberships use 08关联关系. The legacy primary scope remains readable until PM removes it.
export function saveDevice(d, input) {
  const old = d.devices.find(v => v.device_id === input.device_id);
  const next = {...old, ...input, device_id: old?.device_id || input.device_id || 'DEVICE-' + crypto.randomUUID()};
  const identities = [['vehicle_no', '车号'], ['equipment_no', '设备编号'], ['sn', 'SN序列号']];
  for (const [key] of identities) {
    if (next[key] != null) next[key] = String(next[key]).trim();
  }
  if (!String(next.kind || '').trim()) throw Error('请填写设备类型');
  if (!next.vehicle_no && !next.equipment_no && !next.sn) throw Error('设备至少提供车号、设备编号或 SN 之一');
  for (const [key, label] of identities) {
    if (next[key] && d.devices.some(v => v.device_id !== next.device_id && String(v[key] ?? '').trim() === next[key])) {
      throw Error(`${label}重复：${next[key]}，请核对现有设备；已有设备请编辑原记录`);
    }
  }
  if (!['移动设备', '固定设备'].includes(next.mobility)) throw Error('请选择移动设备或固定设备');
  if (isRobotDevice(next, d) && !String(next.nameplate || '').trim()) throw Error('机器人请填写铭牌型号');
  if (next.mobility === '移动设备') next.installed_location = '';
  const editableGroups = selectableDeviceScopes(d);
  const groupIds = Array.isArray(input._scopeIds) ? [...new Set(input._scopeIds)] : null;
  if (groupIds) for (const id of groupIds) {
    if (!editableGroups.some(s => s.scope_id === id)) throw Error('所属硬件分组需选择本项目已有设备分组；施工范围不进入设备台账');
  }
  delete next._scopeIds;
  if (groupIds && next.scope_id && editableGroups.some(s => s.scope_id === next.scope_id) && !groupIds.includes(next.scope_id)) next.scope_id = null;
  if (old) d.devices[d.devices.indexOf(old)] = next;
  else d.devices.push(next);
  if (groupIds) {
    const editableIds = new Set(editableGroups.map(s => s.scope_id));
    for (const l of d.links.filter(l => l.status === '有效' && l.relation === '分组成员' && l.source_type === 'scopes' && l.target_type === 'devices' && l.target_id === next.device_id && editableIds.has(l.source_id))) {
      if (!groupIds.includes(l.source_id)) Object.assign(l, {status:'已解除', released_date:projectBusinessDay(d), release_basis:'PM调整设备所属分组；任务、计划及完成记录保留'});
    }
    for (const id of groupIds) if (!d.links.some(l => l.status === '有效' && l.relation === '分组成员' && l.source_type === 'scopes' && l.source_id === id && l.target_type === 'devices' && l.target_id === next.device_id)) {
      d.links.push({link_id:'LINK-' + crypto.randomUUID(), source_type:'scopes', source_id:id, target_type:'devices', target_id:next.device_id, relation:'分组成员', effective_date:projectBusinessDay(d), status:'有效'});
    }
  }
  return next;
}
export const taskCategory = (d, task) =>
  task?.hardware_category?.trim() || scopeCategory(d.scopes.find((s) => s.scope_id === task?.scope_id));
export const scopeNetworkPolicy = (s) =>
  isConstructionScope(s) ? "不适用" : s?.network_policy || "待确认";
export function deviceNetworkPolicy(d, device) {
  if(device?.network_policy)return device.network_policy;
  const policies=[...new Set(deviceScopes(d,device).map(scopeNetworkPolicy))];
  return policies.length===1?policies[0]:'待确认';
}
export const recordsNetwork = (policy) =>
  !["无需入网", "不适用", "入网由客户负责，可不记录"].includes(policy);
export const networkComplete = (r) =>
  NETWORK_REQUIRED_FIELDS.every((key) => !!String(r[key] ?? '').trim()) &&
  validNetworkAddress(r.ip) && validSubnet(r.subnet, r.ip) && validNetworkAddress(r.gateway);
export function networkStatus(r) {
  const missing = NETWORK_REQUIRED_FIELDS.filter(
    (key) => !String(r[key] ?? '').trim(),
  );
  const names = { ip: "IP", subnet: "掩码", gateway: "网关" };
  return missing.length
    ? `待补充 ${missing.map((k) => names[k]).join("、")}`
    : networkComplete(r) ? "网络信息已填写" : "网络信息格式待核对";
}
export function saveHardwareScope(d, input) {
  const old = d.scopes.find((s) => s.scope_id === input.scope_id);
  for (const [field,key] of [["hardware_category","hardwareGroups"],["device_kind","deviceKinds"]]) {
    const value=input[field]?.trim();
    if (value && value!==old?.[field] && d.projectOptions?.inactive?.[key]?.includes(value)) throw Error("该分类已停用");
  }
  if (!isHardwareScope(input)) throw Error("请选择设备范围或施工范围");
  if (!input.name?.trim() || !input.hardware_category?.trim())
    throw Error("请填写范围名称和硬件分类");
  if ((isConstructionScope(input)||input.planned_quantity!=='') && input.planned_quantity!=null && (!Number.isInteger(Number(input.planned_quantity))||Number(input.planned_quantity)<=0||!input.unit?.trim())) throw Error('请填写正整数计划数量和单位；设备分组的计划数量可不填');
  if(isConstructionScope(input)&&(!input.planned_quantity||!input.unit?.trim()))throw Error('施工范围需明确数量和单位');
  if (
    d.scopes.some(
      (s) =>
        s.scope_id !== input.scope_id && s.name.trim() === input.name.trim(),
    )
  )
    throw Error("已有同名范围，请维护原记录");
  const construction = isConstructionScope(input);
  if (input.device_kind === "AGV" && input.work_area?.trim())
    throw Error("移动机器人不设置固定安装区域；请用实施批次或业务范围表达");
  if (construction && scopeDevices(d,input.scope_id).length)
    throw Error("此范围已有设备台账，不能直接改为施工范围");
  if (
    old &&
    (old.kind !== input.kind ||
      old.device_kind !== input.device_kind ||
      old.device_model !== input.device_model ||
      old.unit !== input.unit) &&
    (d.tasks.some((t) => t.scope_id === old.scope_id) ||
      d.devices.some((r) => r.scope_id === old.scope_id))
  )
    throw Error(
      "已有任务或设备引用，不能直接改变对象类型、型号或单位；请保留原范围或新建范围",
    );
  const next = {
    ...old,
    ...input,
    scope_id: old?.scope_id || "SCOPE-" + crypto.randomUUID(),
    name: input.name.trim(),
    hardware_category: input.hardware_category.trim(),
    planned_quantity: input.planned_quantity?Number(input.planned_quantity):null,
    unit: input.unit?.trim()||'台',
    network_policy: construction ? "不适用" : input.network_policy || "待确认",
  };
  if (!construction && !NETWORK_POLICIES.includes(next.network_policy))
    throw Error("请选择有效入网要求");
  const memberIds=[...new Set(input._deviceIds||scopeDevices(d,old?.scope_id).map(v=>v.device_id))];
  for(const id of memberIds)if(!d.devices.some(v=>v.device_id===id))throw Error('分组成员需选择已导入的实际设备');
  const taskIds=input._taskIds||[];
  for(const id of taskIds)if(!d.tasks.some(t=>t.task_id===id))throw Error('关联计划节点不存在');
  delete next._deviceIds;delete next._taskIds;
  if (old) d.scopes[d.scopes.indexOf(old)] = next;
  else d.scopes.push(next);
  if(!construction){
    for(const l of d.links.filter(l=>l.relation==='分组成员'&&l.source_id===next.scope_id&&l.status==='有效')) if(!memberIds.includes(l.target_id))Object.assign(l,{status:'已解除',released_date:projectBusinessDay(d),release_basis:'PM调整分组成员，任务目标和历史记录保留'});
    for(const v of d.devices.filter(v=>v.scope_id===next.scope_id&&!memberIds.includes(v.device_id)))v.scope_id=null;
    for(const id of memberIds)if(!d.links.some(l=>l.relation==='分组成员'&&l.source_id===next.scope_id&&l.target_id===id&&l.status==='有效'))d.links.push({link_id:'LINK-'+crypto.randomUUID(),source_type:'scopes',source_id:next.scope_id,target_type:'devices',target_id:id,relation:'分组成员',status:'有效'});
  }
  if(input._taskIds)for(const l of d.links.filter(l=>l.relation==='主计划关联'&&l.source_id===next.scope_id&&l.status==='有效'))if(!taskIds.includes(l.target_id))Object.assign(l,{status:'已解除',released_date:projectBusinessDay(d),release_basis:'PM调整分组关联，任务和历史记录保留'});
  for(const id of taskIds)if(!d.links.some(l=>l.relation==='主计划关联'&&l.source_id===next.scope_id&&l.target_id===id&&l.status==='有效'))d.links.push({link_id:'LINK-'+crypto.randomUUID(),source_type:'scopes',source_id:next.scope_id,target_type:'tasks',target_id:id,relation:'主计划关联',status:'有效'});
  return next;
}
