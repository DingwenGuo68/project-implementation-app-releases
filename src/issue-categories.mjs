const systemCategories = ["RCS", "WMS", "CMS", "RCU"];

export const ISSUE_CATEGORIES = [
  ...systemCategories, "算法", "嵌入式",
  "机器人", "系统接口", "软件", "测试", "硬件", "现场", "物料", "其他",
];

export function normalizeIssueCategory(value) {
  const category = String(value ?? "").trim();
  const uppercase = category.toUpperCase();
  return systemCategories.includes(uppercase) ? uppercase : category;
}

export function issueCategoryOptions(issues) {
  return [...new Set([
    ...ISSUE_CATEGORIES,
    ...issues.map(issue => normalizeIssueCategory(issue.issue_type)),
  ].filter(Boolean))];
}

export function categoryFromIssueTitle(title, categories) {
  const heading = String(title ?? "").trimStart();
  const bracketed = /^(?:\[([^\]]+)\]|【([^】]+)】)/.exec(heading);
  if (bracketed) {
    const category = normalizeIssueCategory(bracketed[1] ?? bracketed[2]);
    return categories.includes(category) ? category : "";
  }
  const uppercase = heading.toUpperCase();
  return [...categories].sort((a, b) => b.length - a.length).find(category => {
    if (!uppercase.startsWith(category.toUpperCase())) return false;
    const next = heading.charAt(category.length);
    return !next || /[\s:：.,，。·–—/|（(\-]/.test(next) ||
      (/^[a-z][a-z0-9]*$/i.test(category) && /[\u3400-\u9fff]/.test(next));
  }) || "";
}
