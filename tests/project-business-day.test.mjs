import test from "node:test";
import assert from "node:assert/strict";
import { TODAY, makeDemo } from "../src/data.mjs";
import { blankProject } from "../src/project-config.mjs";
import { projectBusinessDay } from "../src/project-time.mjs";
import { snapshot } from "../src/domain.mjs";

test("project business day and archive use the same instant in the configured timezone", () => {
  const now = new Date("2026-11-15T23:30:00Z");
  const d = blankProject();
  d.project.timezone = "Europe/Lisbon";
  const portugal = snapshot(d, now);
  assert.equal(portugal.date, "2026-11-15");
  assert.equal(portugal.timezone, "Europe/Lisbon");
  assert.equal(portugal.cutoff, now.toISOString());
  d.project.timezone = "Europe/Amsterdam";
  assert.equal(snapshot(d, now).date, "2026-11-16");
  assert.equal(portugal.date, "2026-11-15");
  assert.equal(projectBusinessDay(makeDemo(), now), TODAY);
});
