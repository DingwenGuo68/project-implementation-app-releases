import { makeDemo, TODAY } from '../src/data.mjs';
import { seedDeploymentDemo } from '../src/deployment.mjs';
import { migrateProject } from '../src/project-config.mjs';
import packageInfo from '../package.json' with { type: 'json' };

export function makeSiteDemo(source = migrateProject(seedDeploymentDemo(makeDemo(), TODAY))) {
  const d = structuredClone(source);
  d.workspace_kind = 'demo';
  d.project.name = '千台设备功能演示';
  d.project.notes = `v${packageInfo.version} 功能预览，1000 台设备均为合成演示数据。业务演示日期：${TODAY}。`;
  const sourceScope = d.scopes.find(s => s.scope_id === 'SC1');
  d.scopes.push({ ...sourceScope, scope_id: 'SITE-DEMO-SCALE', name: '千台检索演示扩展设备', planned_quantity: 900, batch_name: '演示扩展批次' });
  for (let i = 0; i < 1000; i++) {
    const n = i + 1;
    let device = d.devices[i];
    if (!device) {
      device = {
        device_id: 'SITE-DEMO-DEVICE-' + n, scope_id: 'SITE-DEMO-SCALE', kind: 'AGV',
        nameplate: 'Q1P', mobility: '移动设备', vehicle_no: 'AGV-' + String(n).padStart(3, '0'),
        implementation_batch: '演示扩展批次' + Math.ceil((n - 100) / 100),
      };
      d.devices.push(device);
    }
    device.equipment_no = 'DEMO-EQ-' + String(n).padStart(4, '0');
    device.sn = 'DEMO-SN-' + String(n).padStart(4, '0');
  }
  d.issues.push({
    issue_id: 'SITE-DEMO-ISSUE-1000', sequence: 5, title: 'AGV-1000 网络参数待核对',
    description: '合成演示问题：可按车号 AGV-1000、设备编号 DEMO-EQ-1000 或 SN DEMO-SN-1000 检索。本条仅关联设备，不阻隔计划。',
    issue_type: '机器人', severity: 'P2', owner_name: '李工', owner_id: 'U2',
    proposer_name: '张经理', proposer_id: 'U1', status: '处理中', occurred_at: TODAY,
    registered_at: TODAY, phase: '现场安装与调试', next_action: '核对设备网络参数并复测', expected_release: '2026-09-30',
  });
  d.links.push({
    link_id: 'SITE-DEMO-LINK-1000', source_type: 'issues', source_id: 'SITE-DEMO-ISSUE-1000',
    target_type: 'devices', target_id: 'SITE-DEMO-DEVICE-1000', relation: '关联', status: '有效', description: '合成演示设备关联',
  });
  return d;
}

export function siteBootstrap(data) {
  const seed = JSON.stringify(data).replace(/</g, '\\u003c');
  return `(() => {
    try {
      const key = 'hik-project-B-prototype-v1';
      const active = localStorage.getItem(key + '-active');
      if ((active && localStorage.getItem(active)) || localStorage.getItem(key)) return;
      const demoKey = key + '-site-demo-v0410';
      localStorage.setItem(demoKey, JSON.stringify(${seed}));
      localStorage.setItem(key + '-projects', JSON.stringify([{ key: demoKey, name: '千台设备功能演示（合成数据）' }]));
      localStorage.setItem(key + '-active', demoKey);
    } catch (e) { console.warn('演示数据无法写入浏览器本地存储。'); }
  })();`;
}
