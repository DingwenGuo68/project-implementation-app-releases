# 项目管理工具（项目实施App）

Windows 桌面版的源代码、打包流程和发布版本。

## 安装与更新

- 下载：打开 [Releases](https://github.com/DingwenGuo68/project-implementation-app-releases/releases/latest)，下载 `ProjectImplementationApp-Setup-x.y.z.exe`，双击安装
- Windows 提示「未知发布者」时，点「更多信息 → 仍要运行」
- 0.4.72 起：有新版本时 App 右下角弹出提示，点「立即更新」自动下载、安装并重新打开

## 发布新版本

1. `node scripts/set-version.mjs x.y.z`，提交
2. 写更新说明 `release-notes/vx.y.z.md`（可选）
3. 推送到 main：GitHub Actions（`.github/workflows/release.yml`）发现该版本还没有安装包时，自动测试、打包并发布 Release（约 10 分钟）

## 开发

- `npm ci`，`npm test`，`npm run build`（生成单文件 `打开原型.html`）
- 桌面版：`cd desktop && npm ci && npm start`；打包 `npm run dist`（见 `desktop/README.md`）
