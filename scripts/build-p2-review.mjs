import fs from "node:fs/promises";
import { makeDemo, TODAY } from "../src/data.mjs";
import { migrateProject } from "../src/project-config.mjs";
import { seedDeploymentDemo, recordDeployment, finishDeployment } from "../src/deployment.mjs";
import { snapshot, dailyTaskLabels, completedTaskList, assertDailyArchiveSize } from "../src/domain.mjs";
import { saveIssue } from "../src/linked-work.mjs";

function createSeed() {
  const data = migrateProject(seedDeploymentDemo(makeDemo(), TODAY));
  data.project.name = "P2 现场复查 · 100 台机器人";
  const rack = data.tasks.find(task => task.scope_id === "RACK-A");
  recordDeployment(data, rack.task_id, { date: TODAY, performer: "U2", quantity: 18 }, TODAY);
  finishDeployment(data, rack.task_id, TODAY, TODAY);
  saveIssue(data, {
    title: "AGV-007 入网复测时连接中断", description: "测试样本：现场复测时短暂掉线，需核对漫游记录。",
    proposer_name: "李工", owner_name: "李工", environment: "生产环境", issue_type: "机器人",
    status: "待处理", occurred_at: TODAY, severity: "P2", _originTaskId: "A2", _taskIds: ["A2"], _deviceIds: ["D7"],
  });

  const payload = snapshot(data);
  const confirmedTasks = completedTaskList(data, TODAY);
  data.reports.push({
    id: "P2-REVIEW-DAILY", date: TODAY, revision: 1, reason: "现场复查样本 · 入网执行与 A 区货架完成",
    payload, size: assertDailyArchiveSize(payload), confirmedTasks, taskLabels: dailyTaskLabels(data, payload, confirmedTasks),
  });
  return data;
}

// An isolated storage namespace keeps both the seed and subsequent edits away from the normal prototype.
const mainKey = "hik-project-B-prototype-v1";
const sampleKey = "hik-review-p2-v0449";
const source = await fs.readFile(new URL("../打开原型.html", import.meta.url), "utf8");
if (!source.includes(mainKey)) throw Error("请先构建当前版本的本地原型");
const output = new URL("../../P2现场复查_v0.4.49_含测试数据.html", import.meta.url);
// Keep the same file URL, storage key and object IDs when refreshing the review copy.
async function readSeed() {
  let previous;
  try {
    previous = await fs.readFile(output, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return createSeed();
    throw error;
  }
  const prefix = `localStorage.setItem("${sampleKey}", JSON.stringify(`;
  const seedLine = previous.split("\n").map(line => line.trim()).find(line => line.startsWith(prefix));
  if (!seedLine?.endsWith("));")) throw Error("无法识别已有复查样本，已保留原文件");
  return JSON.parse(seedLine.slice(prefix.length, -3));
}
const seed = JSON.stringify(await readSeed()).replace(/</g, "\\u003c");
const bootstrap = `<script>
  if (localStorage.getItem("${sampleKey}") === null) {
    localStorage.setItem("${sampleKey}", JSON.stringify(${seed}));
    localStorage.setItem("${sampleKey}:gantt-window", JSON.stringify({start:"2026-11-01",days:20,scale:"day",fit:false,compact:false}));
  }
</script>`;
const html = source.replaceAll(mainKey, sampleKey).replace("<body>", () => "<body>" + bootstrap);
await fs.writeFile(output, html);
console.log(output.href);
