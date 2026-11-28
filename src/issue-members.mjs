import { uid } from "./data.mjs";
import { validateRow } from "./domain.mjs";
import { projectChoices } from "./project-options.mjs";

export const issuePeople = {
  proposer_name: { id: "proposer_id", label: "问题提出人" },
  owner_name: { id: "owner_id", label: "责任人" },
};

export const memberNameKey = (name) => String(name ?? "").trim().normalize("NFC").toLowerCase();

export function issueMemberFor(members, id, name) {
  if (id) return members.find((member) => member.member_id === id);
  const key = memberNameKey(name);
  if (!key) return undefined;
  const matches = members.filter((member) => memberNameKey(member.name) === key);
  return matches.length === 1 ? matches[0] : undefined;
}

// Resolve both identities before touching the roster. Pending people are
// published only after the issue and all its associations have been accepted.
export function prepareIssueMembers(data, issue, newRoles, editorRole, previous) {
  const added = [];
  for (const [field, { id, label }] of Object.entries(issuePeople)) {
    const role = newRoles?.[field];
    const name = String(issue[field] ?? "").trim();
    // A legacy caller can update just the name on a copy of an existing issue.
    if (previous && issue[id] === previous[id] && issue[field] !== previous[field]) {
      issue[id] = undefined;
    }
    let member;
    if (role !== undefined) {
      if (editorRole !== "项目经理") throw Error("新增项目成员由项目经理维护");
      if (!name) throw Error(`请填写新${label}的姓名`);
      const candidates = [...data.members, ...added];
      const matches = candidates.filter((person) => memberNameKey(person.name) === memberNameKey(name));
      if (matches.length > 1) throw Error(`${label}有多位同名成员，请从名单中选择`);
      member = matches[0];
      if (member?.active === "否") throw Error(`${label}的同名成员已停用，请从名单核对人员`);
      if (member && added.includes(member) && role !== member.role) {
        throw Error("同一位新成员请选择相同的项目角色");
      }
      if (!member) {
        if (!projectChoices(data, "memberRoles").includes(role)) {
          throw Error(`请为新${label}选择有效的项目角色`);
        }
        member = { member_id: uid("MEMBER"), name, role, active: "是" };
        validateRow("members", member, { ...data, members: candidates });
        added.push(member);
      }
    } else {
      member = issueMemberFor(data.members, issue[id], name);
    }
    if (member) {
      issue[id] = member.member_id;
      issue[field] = member.name;
    }
  }
  return added;
}
