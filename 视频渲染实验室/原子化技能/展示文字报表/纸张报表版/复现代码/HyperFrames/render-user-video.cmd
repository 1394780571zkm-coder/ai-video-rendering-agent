@echo off
setlocal
cd /d "%~dp0"

node scripts\parse-paper-brief.mjs --file user-input.txt --out variables.generated.json
if errorlevel 1 exit /b %errorlevel%

call npx.cmd --yes hyperframes@0.7.52 render . --variables-file variables.generated.json --strict-variables --quality high --output renders\user-paper-report.mp4 --skill motion-graphics --no-browser-gpu --low-memory-mode --browser-timeout 180 --player-ready-timeout 120000
exit /b %errorlevel%
