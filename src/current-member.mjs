// 本地角色演示没有正式账号；按项目成员推断当前操作人。
// PM 优先取项目 pm_id；同角色只有一名在岗成员时取该成员；否则按演示姓名唯一匹配。
const DEMO_NAMES = { 项目经理: "张经理", 技术实施: "李工" };

// The account signed in to the cloud docs (set by the cloud connection when it is known). When a
// project member is bound to it, that member is the one working, whatever role is shown.
let signedIn = '';
export const setSignedInAccount = uid => { signedIn = uid ? String(uid) : ''; };
export const signedInAccount = () => signedIn;
const sameAccount = (a, b) => !!a && !!b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
export const accountMember = (data, uid = signedIn) => (uid ? (data?.members || []).find(m => sameAccount(m.platform_uid, uid)) || null : null);
// A member not bound yet whose e-mail name is the account (dingwen.guo ↔ dingwen.guo@…), if exactly one.
export function accountCandidate(data, uid = signedIn) {
  if (!uid || accountMember(data, uid)) return null;
  const hits = (data?.members || []).filter(m => !m.platform_uid && m.active !== '否' && sameAccount(String(m.email || '').split('@')[0], uid));
  return hits.length === 1 ? hits[0] : null;
}

export function currentMember(data, role) {
  const bound = accountMember(data);
  if (bound) return bound;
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
// With a signed-in account the log names that account's member, or the account itself when no
// member is bound to it yet (never a guessed member of the role shown).
export function journalUser(data, role) {
  if (signedIn) return accountMember(data)?.name || signedIn;
  return currentMember(data, role)?.name || role;
}

export const ROLE_INITIAL = { 项目经理: "PM", 技术实施: "技", 项目总监: "总" };
