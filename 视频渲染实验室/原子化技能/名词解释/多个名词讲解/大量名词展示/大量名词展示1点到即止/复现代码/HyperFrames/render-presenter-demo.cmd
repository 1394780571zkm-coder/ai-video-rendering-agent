@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
node scripts\build-input.mjs "示例输入\中国大模型厂商_真人透明.json"
if errorlevel 1 exit /b 1
npx.cmd --yes hyperframes@0.7.64 check --snapshots
if errorlevel 1 exit /b 1
npx.cmd --yes hyperframes@0.7.64 render --quality high --format webm --output "..\..\最终渲染\中国大模型厂商_真人透明叠加.webm"
