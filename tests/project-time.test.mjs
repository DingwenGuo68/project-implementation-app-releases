import test from "node:test";
import assert from "node:assert/strict";
import { makeDemo, TODAY, schema } from "../src/data.mjs";
import { validateIssue } from "../data-model/engineering/rules.mjs";
import { saveIssue } from "../src/linked-work.mjs";
import {
  projectDateTimeInput,
  projectDateTimeValue,
  formatProjectDateTime,
  projectDateTimeNow,
} from "../src/project-time.mjs";

const amsterdam = { project: { timezone: "Europe/Amsterdam" } };

test("project minute conversion uses the project zone independently of the runtime zone", () => {
  const previousZone = process.env.TZ;
  process.env.TZ = "Asia/Shanghai";
  try {
    const winter = projectDateTimeValue("2026-11-18T17:32", amsterdam);
    assert.equal(winter, "2026-11-18T16:32:00.000Z");
    assert.equal(projectDateTimeInput(winter, amsterdam), "2026-11-18T17:32");
    assert.equal(projectDateTimeInput("2026-11-18T17:32", amsterdam), "2026-11-18T17:32");
    assert.equal(projectDateTimeValue(winter, amsterdam), winter);
    assert.equal(formatProjectDateTime(winter, amsterdam), "2026-11-18 17:32");
    assert.equal(projectDateTimeValue("2026-07-18T17:32", amsterdam), "2026-07-18T15:32:00.000Z");
    const india = { project: { timezone: "Asia/Kolkata" } };
    assert.equal(projectDateTimeValue("2026-11-18T17:32", india), "2026-11-18T12:02:00.000Z");
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});

test("project time rejects clock gaps and invalid dates and preserves an existing repeated minute", () => {
  assert.throws(() => projectDateTimeValue("2026-03-29T02:30", amsterdam), /不存在/);
  assert.throws(() => projectDateTimeValue("2026-02-30T10:00", amsterdam), /有效的日期和时间/);
  assert.throws(() => projectDateTimeValue("2026-11-18T25:00", amsterdam), /有效的日期和时间/);
  assert.equal(projectDateTimeValue("2026-10-25T02:30", amsterdam), "2026-10-25T00:30:00.000Z");
  const later = "2026-10-25T02:30:21+01:00";
  assert.equal(projectDateTimeValue("2026-10-25T02:30", amsterdam, later), later);
  assert.equal(projectDateTimeNow(amsterdam, new Date("2026-10-25T01:30:47Z")), "2026-10-25T01:30:00.000Z");
  assert.equal(projectDateTimeValue("2026-11-18T17:32", amsterdam, "2026-11-18T16:32:59Z"), "2026-11-18T16:32:59Z");
});

test("date-only issue fields retain their precision and new fault details persist independently", () => {
  const data = makeDemo();
  const original = data.issues[0];
  original.occurred_at = TODAY;
  original.discovered_at = TODAY;
  original.resolution = "原记录现场处理说明";
  delete original.reported_at;
  const originalRegisteredAt = original.registered_at;
  assert.equal(projectDateTimeInput(TODAY, data), "");
  assert.equal(projectDateTimeValue(TODAY, data), TODAY);
  assert.equal(formatProjectDateTime(TODAY, data), TODAY);
  assert.equal(projectDateTimeInput("", data), "");
  assert.equal(projectDateTimeValue("", data), "");
  const unchanged = saveIssue(data, { ...original, notes: "补充交接记录" });
  assert.equal(unchanged.occurred_at, TODAY);
  assert.equal(unchanged.discovered_at, TODAY);
  assert.equal(unchanged.reported_at, undefined);
  assert.equal(unchanged.permanent_solution, undefined);
  assert.equal(unchanged.resolution, original.resolution);
  const saved = saveIssue(data, {
    ...unchanged,
    reported_at: projectDateTimeValue(`${TODAY}T15:26`, data),
    root_cause: "接口重试触发重复队列",
    temporary_solution: "人工清空异常队列",
    permanent_solution: "升级后验证幂等处理",
  });
  const reloaded = JSON.parse(JSON.stringify(data)).issues.find((issue) => issue.issue_id === saved.issue_id);
  assert.equal(formatProjectDateTime(reloaded.reported_at, data), `${TODAY} 15:26`);
  assert.equal(reloaded.registered_at, originalRegisteredAt);
  assert.equal(reloaded.root_cause, "接口重试触发重复队列");
  assert.equal(reloaded.temporary_solution, "人工清空异常队列");
  assert.equal(reloaded.permanent_solution, "升级后验证幂等处理");
  assert.equal(reloaded.resolution, original.resolution);
  const fields = schema.tables.find((table) => table.key === "issues").fields;
  for (const key of ["reported_at", "root_cause", "temporary_solution", "permanent_solution"]) {
    assert.equal(fields.find((field) => field.key === key).required, false);
  }
  const before = structuredClone(data);
  for (const field of ["reported_at", "discovered_at"]) {
    assert.throws(() => saveIssue(data, { ...saved, [field]: "2026-02-30T10:00Z" }), /无效/);
    assert.throws(() => saveIssue(data, { ...saved, [field]: "2026-09-28T10:00" }), /无效/);
  }
  assert.deepEqual(data, before);
});

test("mixed date and minute lifecycle facts compare on the project day while timed facts retain ordering", () => {
  const data = makeDemo();
  const input = { description: "历史日期记录", proposer_name: "李工", severity: "P2",
    status: "已解决", occurred_at: TODAY, resolved_at: `${TODAY}T00:10:00+02:00` };
  const saved = saveIssue(data, input);
  assert.equal(saved.occurred_at, TODAY);
  assert.equal(saved.resolved_at, input.resolved_at);
  assert.doesNotThrow(() => saveIssue(data, { ...saved, status: "已关闭",
    resolved_at: TODAY, closed_at: `${TODAY}T00:10:00+02:00` }));
  assert.doesNotThrow(() => saveIssue(data, { ...saved,
    occurred_at: `${TODAY}T23:10:00+02:00`, resolved_at: TODAY }));
  const before = structuredClone(data);
  assert.throws(() => saveIssue(data, { ...saved,
    occurred_at: `${TODAY}T00:11:00+02:00` }), /解决时间不合法/);
  assert.throws(() => saveIssue(data, { ...saved, status: "已关闭",
    closed_at: `${TODAY}T00:09:00+02:00` }), /关闭时间不合法/);
  assert.throws(() => saveIssue(data, { ...saved,
    resolved_at: "2026-09-27T23:59:00+02:00" }), /解决时间不合法/);
  assert.throws(() => saveIssue(data, { ...saved, status: "已关闭",
    resolved_at: TODAY, closed_at: "2026-09-27T23:59:00+02:00" }), /关闭时间不合法/);
  assert.deepEqual(data, before);
  assert.throws(() => validateIssue(input), /解决时间不合法/);
  assert.doesNotThrow(() => validateIssue({ ...input, resolved_at: `${TODAY}T00:10:00Z` }));
});
