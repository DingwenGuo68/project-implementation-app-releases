import { schema } from "./data.mjs";
import { HARDWARE_CATEGORIES, ACTION_SUGGESTIONS } from "./hardware.mjs";
import { ISSUE_CATEGORIES } from "./issue-categories.mjs";

export const optionGroups = {
  "项目资料与团队": ["memberRoles","sitePosts"],
  "硬件实施": ["deviceKinds","hardwareGroups","deploySuggestions"],
  "物料与到货": ["materialKinds","materialUnits","shipping"],
  "部署与联调测试": ["configKinds","softwareSuggestions","testKinds"],
  "问题与风险": ["issueKinds","discoveryParties","responsibleParties","riskModules","riskLevels","riskStates","requestKinds","requestUrgency","requestStates"],
  "资料与交接": ["documentKinds","documentForms","trainingAudience"],
};

export const optionTypes = {
  memberRoles: { label: "项目角色", table: "members", field: "role" },
  configKinds: { label: "部署配置类别", table: "systems", field: "record_kind" },
  riskLevels: { label: "风险等级", table: "risks", field: "level", seeds: ["高","中","低"] },
  issueKinds: { label: "故障类别", table: "issues", field: "issue_type", seeds: ISSUE_CATEGORIES, suggest: true },
  riskModules: { label: "风险所属模块", table: "risks", field: "module", suggest: true },
  requestKinds: { label: "需求分类", table: "requests", field: "category", suggest: true },
  requestUrgency: { label: "需求紧急程度", table: "requests", field: "urgency", seeds: ["高","中","低"], suggest: true },
  riskStates: { label: "风险跟踪状态", table: "risks", field: "status", seeds: ["跟踪中","已化解"], suggest: true },
  requestStates: { label: "需求处理状态", table: "requests", field: "status", seeds: ["待评审","处理中","已完成"], suggest: true },
  documentForms: { label: "资料载体", table: "documents", field: "kind", seeds: ["文件","文件夹","交付包"] },
  testKinds: { label: "测试用例分类", table: "tests", field: "category", seeds: ["外部接口","内部接口","外部设备","系统业务"], suggest: true },
  deviceKinds: { label: "设备类型", table: "devices", field: "kind", extra: [["scopes","device_kind"]], suggest: true },
  hardwareGroups: { label: "硬件分类", table: "scopes", field: "hardware_category", extra: [["tasks","hardware_category"]], seeds: HARDWARE_CATEGORIES, suggest: true },
  materialKinds: { label: "物料类型", table: "materials", field: "kind", suggest: true },
  materialUnits: { label: "物料单位", table: "materials", field: "unit", seeds: ["台","套","件"], suggest: true },
  shipping: { label: "运输方式", table: "deliveries", field: "shipment_method", seeds: ["海运","空运","陆运"], suggest: true },
  documentKinds: { label: "资料分类", table: "documents", field: "category", suggest: true },
  trainingAudience: { label: "培训对象", table: "training", field: "audience", suggest: true },
  sitePosts: { label: "施工岗位", table: "staffing", field: "position", suggest: true },
  discoveryParties: { label: "问题发现方", table: "issues", field: "discovery_party", suggest: true },
  responsibleParties: { label: "问题责任方", table: "issues", field: "responsible_org", suggest: true },
  deploySuggestions: { label: "任务推荐名称", seeds: ACTION_SUGGESTIONS },
  softwareSuggestions: { label: "部署准备推荐项", seeds: schema.presets.map(p=>p.name) },
};

function defaults(key) {
  if (optionTypes[key].seeds) return optionTypes[key].seeds;
  const { table, field } = optionTypes[key];
  return schema.tables.find(t => t.key === table)?.fields.find(f => f.key === field)?.options || [];
}

export function bindings(key) {
  const {table,field,extra=[]} = optionTypes[key];
  return table ? [[table,field], ...extra] : [];
}
export function dictionaryFor(table, field) {
  return Object.keys(optionTypes).find(key => bindings(key).some(([t,f]) => t===table && f===field));
}
export function choiceUses(data,key,value) {
  return bindings(key).reduce((n,[t,f])=>n+(data[t]||[]).filter(row=>row[f]===value).length,0);
}
export function allChoices(data, key) {
  return [...new Set([...defaults(key), ...(data.projectOptions?.[key] || []),
    ...(data.projectOptions?.inactive?.[key] || []), ...bindings(key).flatMap(([t,f])=>(data[t]||[]).map(r => r[f]))].filter(Boolean))];
}

export function projectChoices(data, key, current) {
  const inactive = data.projectOptions?.inactive?.[key] || [];
  return allChoices(data, key).filter(value => value === current || !inactive.includes(value));
}

export function protectedChoice(key, value) {
  if (key === "documentForms" && value === "文件夹") return true;
  if (key === "deviceKinds" && ["AGV","货架","机器人"].includes(value)) return true;
  if (key === "hardwareGroups" && ["机器人","货架施工"].includes(value)) return true;
  if (key === "memberRoles") return ["项目经理", "技术实施", "项目总监"].includes(value);
  return key === "configKinds" && defaults(key).includes(value);
}

export function changeChoice(data, key, action, oldName, input = "") {
  const names = allChoices(data, key);
  const value = input.trim();
  if (action !== "add" && (!names.includes(oldName) || protectedChoice(key, oldName)))
    throw Error("该选项由系统规则使用或已经不存在");
  if (action === "add" || action === "rename") {
    if (!value || value.length > 80) throw Error("请输入 1 至 80 个字符的名称");
    if (names.some(n => n.toLowerCase() === value.toLowerCase() && !(action === "rename" && n === oldName)))
      throw Error("同名选项已存在");
  }
  if (action === "rename" && key === "materialUnits" && choiceUses(data,key,oldName)) throw Error("此单位已有物料数量记录。请新增单位，并按需停用原单位");
  const options = data.projectOptions ||= {};
  const custom = options[key] ||= [];
  const inactive = (options.inactive ||= {})[key] ||= [];
  if (action === "add") { custom.push(value); return; }
  if (action === "enable") { options.inactive[key] = inactive.filter(n => n !== oldName); return; }
  if (action === "disable") { if (!inactive.includes(oldName)) inactive.push(oldName); return; }
  if (action !== "rename") throw Error("未知选项操作");
  if (oldName === value) return;
  const wasInactive = inactive.includes(oldName);
  options[key] = [...custom.filter(n => n !== oldName), value];
  options.inactive[key] = inactive.filter(n => n !== oldName);
  if (defaults(key).includes(oldName)) options.inactive[key].push(oldName);
  if (wasInactive) options.inactive[key].push(value);
  for (const [table, field] of bindings(key)) {
    for (const record of data[table] || []) {
      if (record[field] === oldName) record[field] = value;
    }
  }
}
