import { isDeployment } from "./deployment.mjs";
import { availableActions, related, upgradeVerificationState, versionField } from "./linked-work.mjs";

export const verificationTargets = (data, row) => [
  ...related(data, "upgrades", row.record_id, "tasks", "验证").map(task => ({ type: "tasks", id: task.task_id, name: task.name, task })),
  ...related(data, "upgrades", row.record_id, "tests", "验证").map(test => ({
    type: "tests", id: test.record_id, name: test.content,
    task: data.tasks.find(task => task.task_id === test.task_id), active: test.active === "是",
  })),
];

export function releaseVerificationQueue(data, releaseId, environment) {
  const latest = new Map();
  for (const upgrade of data.upgrades) {
    if (upgrade.release_id !== releaseId || upgrade.environment !== environment) continue;
    const objectType = upgrade.device_id ? "devices" : "systems";
    const objectId = upgrade.device_id || upgrade.system_id || upgrade.record_id;
    const field = upgrade.version_field || versionField(objectType, upgrade.kind);
    latest.set(JSON.stringify([objectType, objectId, field]), upgrade);
  }
  if (!latest.size) return [];

  const actionIds = new Set(availableActions(data).filter(task => !isDeployment(task)).map(task => task.task_id));
  return [...latest.values()].flatMap(upgrade => {
    const linked = verificationTargets(data, upgrade);
    const targets = linked.filter(target => actionIds.has(target.task?.task_id) &&
      (target.type === "tests" ? target.active : target.task.measure === "完成确认"));
    if (!["成功", "已回退"].includes(upgrade.result) || !upgrade.after_version) {
      const status = upgrade.result === "失败" ? "待验证 · 部署失败"
        : !upgrade.after_version && ["成功", "已回退"].includes(upgrade.result) ? "待验证 · 实际版本待核对"
        : "待验证 · 尚未登记部署结果";
      const items = targets.length ? targets.map(target => ({ key: `deployment:${target.type}:${target.id}`, status, target, deploymentPending: true }))
        : [{ key: "deployment", status, deploymentPending: true }];
      return [{ upgrade, items }];
    }

    if (!targets.length) {
      const status = linked.length ? "待验证 · 原验证项已不可用" : "待验证 · 尚未关联验证项";
      return [{ upgrade, items: [{ key: "association", status }] }];
    }

    const items = targets.flatMap(target => {
      const state = upgradeVerificationState(data, upgrade.record_id, target.type, target.id);
      if (state.result === "通过" && state.completed) return [];
      const status = state.result === "失败" ? "验证失败"
        : state.result === "受阻" ? "待验证 · 验证受阻"
        : state.result === "通过" ? "待确认 · 已记录通过"
        : "待验证";
      return [{ key: `${target.type}:${target.id}`, target, state, status }];
    });
    return items.length ? [{ upgrade, items }] : [];
  });
}

export function productionReview(data, releases = data.releases || []) {
  return releases.flatMap(release => {
    const objects = releaseVerificationQueue(data, release.id, "生产环境");
    if (!objects.length && !data.upgrades.some(row => row.release_id === release.id && row.environment === "生产环境")) {
      return [{ release, key: release.id, status: "待验证 · 尚未登记生产部署" }];
    }
    return objects.flatMap(({ upgrade, items }) => items.map(item => ({
      ...item, release, upgrade, key: `${upgrade.record_id}:${item.key}`,
    })));
  });
}

export function productionReviewCounts(items) {
  const failed = items.filter(item => item.state?.result === "失败").length;
  return { failed, pending: items.length - failed };
}
