@echo off
chcp 65001 >nul
title 项目实施 App（关闭此窗口即停止）
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js，请先安装 Node.js（https://nodejs.org）后再双击本文件。
  pause
  exit /b 1
)
if not exist "打开原型.html" (
  echo 未找到 打开原型.html，请先在本目录运行 npm run build。
  pause
  exit /b 1
)
echo 正在启动项目实施 App：http://127.0.0.1:5174/
echo 云文档桥接脚本安装 / 更新：http://127.0.0.1:5174/userscripts/bridge.user.js
echo 使用期间请保持此窗口打开，关闭窗口即停止 App。
start "" "http://127.0.0.1:5174/"
node scripts\serve.mjs
pause
