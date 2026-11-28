import test from "node:test";
import assert from "node:assert/strict";
import { makeDemo, TODAY } from "../src/data.mjs";
import { seedDeploymentDemo, registrationAction } from "../src/deployment.mjs";
import { migrateProject } from "../src/project-config.mjs";
import { overviewWork } from "../src/overview-work.mjs";

test("due field registration comes before later work regardless of task insertion order", () => {
  const project = migrateProject(seedDeploymentDemo(makeDemo(), TODAY));
  const due = project.tasks.find(task => task.task_id === "A2");
  project.tasks = [...project.tasks.filter(task => task !== due), due];
  const rows = overviewWork(project, TODAY);
  assert.equal(rows[0].task.task_id, due.task_id);
  assert.equal(rows[0].route, project.modules.find(module => module.capability === "devices").module_id);
  assert.equal(registrationAction(due, rows[0].progress), "继续登记 20 台");
  assert.ok(rows.every(row => row.status !== "已完成"));
  assert.ok(rows.some(row => row.task.planned_finish > TODAY));
});

test("fully registered equipment offers review and quantity work keeps its own units", () => {
  const pending = { status: "进行中", quantity_source: "逐项用例", unit: "套" };
  assert.equal(registrationAction(pending, { completed: 7, planned: 9 }), "继续登记 2 套");
  assert.equal(registrationAction(pending, { completed: 9, planned: 9 }), "核对完成情况");
  assert.equal(registrationAction({ ...pending, status: "已完成" }, { completed: 9, planned: 9 }), "查看进度");
  assert.equal(registrationAction({ ...pending, quantity_source: "手工数量" }, { completed: 7, planned: 9 }), "登记进度");
});
