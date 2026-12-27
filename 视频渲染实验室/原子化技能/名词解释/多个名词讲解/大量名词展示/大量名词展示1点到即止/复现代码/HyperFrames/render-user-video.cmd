@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
node scripts\build-input.mjs "用户输入.json"
if errorlevel 1 exit /b 1
npx.cmd --yes hyperframes@0.7.64 check --snapshots
if errorlevel 1 exit /b 1
npx.cmd --yes hyperframes@0.7.64 render --quality high --format mp4 --output "..\..\最终渲染\中国大模型厂商_无人满屏.mp4"
