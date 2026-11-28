import React from "react";
import { Field } from "./ui.jsx";
import { issuePeople, issueMemberFor, memberNameKey } from "./issue-members.mjs";
import { projectChoices } from "./project-options.mjs";

export function IssueMemberField({ field, data, draft, setDraft, canCreate }) {
  const { id, label } = issuePeople[field];
  const name = draft[field] || "";
  const newRole = draft._newMemberRoles?.[field];
  const creating = newRole !== undefined;
  const existing = issueMemberFor(data.members, draft[id], name);
  const legacy = !creating && !existing && (name || draft[id]);
  const selectValue = creating ? "new" : existing ? "member:" + existing.member_id : legacy ? "legacy" : "";
  const otherField = field === "proposer_name" ? "owner_name" : "proposer_name";
  const otherRole = draft._newMemberRoles?.[otherField];
  const otherName = String(draft[otherField] || "").trim();
  const counts = new Map();
  for (const person of data.members) {
    const key = memberNameKey(person.name);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const matchedMember = creating && issueMemberFor(data.members, null, name);
  const multipleMatches = creating && counts.get(memberNameKey(name)) > 1;
  const roles = canCreate ? projectChoices(data, "memberRoles") : [];

  function select(value) {
    const person = value.startsWith("member:")
      ? data.members.find((member) => member.member_id === value.slice(7))
      : undefined;
    setDraft((current) => {
      const newRoles = { ...current._newMemberRoles };
      if (value === "new") newRoles[field] = roles.includes("其他联系人") ? "其他联系人" : "";
      else if (value === "pending") newRoles[field] = otherRole;
      else delete newRoles[field];
      return {
        ...current,
        [field]: value === "pending" ? otherName : person?.name || "",
        [id]: person?.member_id || "",
        _newMemberRoles: newRoles,
      };
    });
  }

  return <div className="issue-person-field">
    <Field label={label} required={field === "proposer_name"}>
      <select aria-label={label} value={selectValue} onChange={(event) => select(event.target.value)}>
        <option value="">请选择</option>
        {canCreate && <option value="new">＋ 新建项目成员</option>}
        {canCreate && otherRole !== undefined && otherName && !counts.has(memberNameKey(otherName)) &&
          <option value="pending">{otherName}（待添加）</option>}
        {legacy && <option value="legacy">{name || draft[id]}（历史记录）</option>}
        {data.members.map((person) => <option key={person.member_id} value={"member:" + person.member_id}>
          {person.name}{counts.get(memberNameKey(person.name)) > 1 && " · " +
            [person.organization, person.role, person.member_id].filter(Boolean).join(" · ")}
          {person.active === "否" ? "（已停用）" : ""}
        </option>)}
      </select>
    </Field>
    {creating && <>
      <Field label={`新${label}姓名`}>
        <input required autoComplete="off" value={name} placeholder="输入姓名"
          onChange={(event) => {
            const value = event.target.value;
            setDraft((current) => ({ ...current, [field]: value }));
          }} />
      </Field>
      {matchedMember ? <small className="section-footnote" role="status">
        {matchedMember.active === "否" ? "同名成员已停用，请从名单核对人员。" :
          `将使用已有成员 ${matchedMember.name} · ${matchedMember.role}`}
      </small> : multipleMatches ? <small className="section-footnote" role="status">
        有多位同名成员，请在上方名单中选择。
      </small> : <Field label={`新${label}的项目角色`} hint="保存问题时同步到项目成员。">
        <select value={newRole} onChange={(event) => {
          const value = event.target.value;
          setDraft((current) => ({ ...current, _newMemberRoles: { ...current._newMemberRoles, [field]: value } }));
        }}>
          <option value="">请选择</option>
          {roles.map((role) => <option key={role}>{role}</option>)}
        </select>
      </Field>}
    </>}
  </div>;
}
