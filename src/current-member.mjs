// 本地角色演示没有正式账号；按项目成员推断当前操作人。
// PM 优先取项目 pm_id；同角色只有一名在岗成员时取该成员；否则按演示姓名唯一匹配。
const DEMO_NAMES = { 项目经理: "张经理", 技术实施: "李工" };

export function currentMember(data, role) {
  const roleMembers = (data.members || []).filter(m => m.role === role && m.active !== "否");
  if (role === "项目经理") {
    const pm = roleMembers.find(m => m.member_id === data.project?.pm_id);
    if (pm) return pm;
  }
  if (roleMembers.length === 1) return roleMembers[0];
  const demoMatches = roleMembers.filter(m => m.name === DEMO_NAMES[role]);
  return demoMatches.length === 1 ? demoMatches[0] : null;
}

// 写入操作日志的人名：未能识别具体成员时如实记录角色，不冒用演示姓名。
export function journalUser(data, role) {
  return currentMember(data, role)?.name || role;
}

export const ROLE_INITIAL = { 项目经理: "PM", 技术实施: "技", 项目总监: "总" };
