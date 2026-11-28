# 项目实施App 桌面版

Windows 安装版：独立窗口运行 App，云文档读写内置（不需要篡改猴）。

- `npm i`（首次；Electron 包可用 `ELECTRON_MIRROR=https://registry.npmmirror.com/-/binary/electron/` 加速）
- `npm start`：用当前 `../打开原型.html` 启动桌面版（`node scripts/prepare.mjs --build-app` 先重新构建 App）
- `npm run dist`：生成 `release/ProjectImplementationApp-Setup-x.y.z.exe`（英文文件名：GitHub 会去掉附件名里的中文）

结构：`main.cjs` 主进程（App 窗口、云文档窗口、读写调度）；`preload-app.cjs` 在 App 页面应答与篡改猴桥接相同的消息协议；
`preload-docs.cjs` 让云文档以「在线编辑」方式打开；`editor-ops-entry.mjs` 打包进 `build/editor-ops.js`，注入云文档编辑页执行读写（`src/cloud-editor-ops.mjs`）。

打包报 winCodeSign 无法创建符号链接时：把缓存里的 winCodeSign 7z 用 `7za x -xr!darwin` 解到
`%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\winCodeSign-2.6.0`（并建空的 `darwin` 目录）后重打。

## 发布新版本（App 内「新版本」提示）

App 每次启动（之后每小时）读取公开仓库 `DingwenGuo68/project-implementation-app-releases` 的最新 Release；
版本更高时右下角弹出「发现新版本」，顶栏也显示「新版本」。桌面版点「立即更新」：在 App 内下载安装包（只接受该仓库的
Release 附件，核对大小），然后静默安装（`/S --force-run`）并自动重新打开；浏览器版点「下载安装包」直接下载。

1. `node scripts/set-version.mjs 0.4.70`（在 app-latest 目录；同时改 package.json、desktop/package.json、APP_VERSION）
2. `npm run build`，再在 desktop 目录 `npm run dist`
3. 在公开仓库新建 Release：Tag 填 `v<版本>`，说明里写更新内容，附上 `release/ProjectImplementationApp-Setup-x.y.z.exe`（等上传完成再发布），发布（不要勾选 pre-release）。没有附件时 App 只提示、不能一键更新
