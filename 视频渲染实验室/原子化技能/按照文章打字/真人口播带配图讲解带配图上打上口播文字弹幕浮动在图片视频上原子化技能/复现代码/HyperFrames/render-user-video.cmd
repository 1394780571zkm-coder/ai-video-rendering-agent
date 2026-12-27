@echo off
setlocal
cd /d "%~dp0"
call npm.cmd run render:user
exit /b %errorlevel%
