import test from "node:test";
import assert from "node:assert/strict";
import { makeDemo, TODAY } from "../src/data.mjs";
import { allChoices, projectChoices, changeChoice } from "../src/project-options.mjs";
import { related, saveIssue } from "../src/linked-work.mjs";

test("role rename updates current members and disable preserves the value only for existing rows", () => {
  const data = makeDemo();
  changeChoice(data,"memberRoles","add","","现场协调");
  data.members.push({member_id:"CONTACT",role:"现场协调"});
  changeChoice(data,"memberRoles","rename","现场协调","联合协调");
  assert.equal(data.members.at(-1).role,"联合协调");
  changeChoice(data,"memberRoles","disable","联合协调");
  assert.ok(!projectChoices(data,"memberRoles").includes("联合协调"));
  assert.ok(projectChoices(data,"memberRoles","联合协调").includes("联合协调"));
  changeChoice(data,"memberRoles","enable","联合协调");
  assert.ok(projectChoices(data,"memberRoles").includes("联合协调"));
  assert.throws(()=>changeChoice(data,"memberRoles","rename","项目经理","管理员"));
});
test("legacy levels, duplicate options and project isolation", () => {
  const data=makeDemo();
  data.risks.push({level:"项目旧等级"});
  assert.ok(allChoices(data,"riskLevels").includes("项目旧等级"));
  changeChoice(data,"riskLevels","add","","评审级");
  assert.throws(()=>changeChoice(data,"riskLevels","add",""," 评审级 "),/同名/);
  assert.ok(!allChoices(makeDemo(),"riskLevels").includes("评审级"));
  changeChoice(data,"riskLevels","rename","高","紧急风险");
  assert.ok(!projectChoices(data,"riskLevels").includes("高"));
});
test("issue keeps one link to its original failed round across edits and retests", () => {
  const data=makeDemo();
  const fail={record_id:"FAIL",task_id:"TAPI",execution_kind:"用例执行",test_result:"失败",attempt:1,uat_steps:[{observed:"未到站"}]};
  data.quantities.push(fail);
  const input={...data.issues[0],issue_id:"ISSUE-UAT",_sourceRunId:"FAIL",occurred_at:TODAY};
  saveIssue(data,input);
  saveIssue(data,input);
  data.quantities.push({...fail,record_id:"PASS",test_result:"通过",attempt:2,uat_steps:[{observed:"到站"}]});
  const sources=related(data,"issues",input.issue_id,"quantities","来源执行");
  assert.deepEqual(sources,[fail]);
  assert.equal(data.links.filter(l=>l.source_id===input.issue_id&&l.relation==="来源执行").length,1);
  assert.throws(()=>saveIssue(data,{...input,_sourceRunId:"PASS"}),/原执行轮次/);
});
