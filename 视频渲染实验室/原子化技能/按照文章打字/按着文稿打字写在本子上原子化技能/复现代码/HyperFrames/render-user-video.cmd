@echo off
setlocal
cd /d "%~dp0"

rem 双击入口与 package.json 中的正式流程保持一致：
rem 解析文稿 -> 同步视频时长 -> 渲染视频。
call npm.cmd run render:user
exit /b %errorlevel%
