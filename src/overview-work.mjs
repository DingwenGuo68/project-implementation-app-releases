import { leafTasks, testProgress } from "./domain.mjs";
import { deploymentProgress, isDeployment } from "./deployment.mjs";
import { taskAreaLabel } from "./hardware.mjs";
import { percentProgress } from "./percent-progress.mjs";
import { activeModules } from "./project-config.mjs";
import { currentTaskStatus } from "./progress-impact.mjs";

// 总览趋势图：以项目业务日为终点的连续自然日。
export function progressChartDates(endDay, count = 8) {
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(endDay + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() - (count - 1 - i));
    return date.toISOString().slice(0, 10);
  });
}

export function overviewWork(data, today) {
  const modules = activeModules(data);
  return leafTasks(data).flatMap(task => {
    const status = currentTaskStatus(task, data, today);
    if (status === "已完成") return [];
    const type = isDeployment(task) ? "devices" : task.measure === "数量" ? "tests" : "plan";
    const progress = isDeployment(task) ? deploymentProgress(data, task) : null;
    const due = !!task.planned_finish && task.planned_finish <= today;
    const measured = progress || (type === "tests" ? testProgress(task, data) : null);
    const ready = measured ? measured.completed >= measured.planned : percentProgress(data, task)?.ready;
    const pending = task.status !== "已完成" && !ready;
    return [{
      task, type, status, due, progress, priority: due && pending ? 0 : 1,
      route: modules.find(module => module.capability === type)?.module_id,
      area: taskAreaLabel(data, task),
    }];
  }).sort((a, b) => a.priority - b.priority ||
    (a.task.planned_finish || "9999").localeCompare(b.task.planned_finish || "9999") ||
    String(a.task.wbs || "").localeCompare(String(b.task.wbs || ""), "zh-CN", { numeric: true }));
}

// Areas where actual completion is below plan, as polygons in (index, value) space.
// A segment that crosses is cut at the crossing so only the shortfall is shaded.
export function shortfallBands(points, planKey = 'planned', actualKey = 'completed') {
  const bands = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    const da = a[planKey] - a[actualKey], db = b[planKey] - b[actualKey];
    if (da <= 0 && db <= 0) continue;
    if (da > 0 && db > 0) {
      bands.push([[i, a[planKey]], [i + 1, b[planKey]], [i + 1, b[actualKey]], [i, a[actualKey]]]);
      continue;
    }
    const t = da / (da - db), at = i + t, v = a[planKey] + t * (b[planKey] - a[planKey]);
    bands.push(da > 0 ? [[i, a[planKey]], [at, v], [i, a[actualKey]]] : [[at, v], [i + 1, b[planKey]], [i + 1, b[actualKey]]]);
  }
  return bands;
}
