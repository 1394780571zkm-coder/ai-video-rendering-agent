@echo off
setlocal
cd /d "%~dp0"

node scripts\parse-metric-brief.mjs --file user-input.txt --out variables.generated.json
if errorlevel 1 exit /b %errorlevel%

call npx.cmd --yes hyperframes@0.7.52 render . --variables-file variables.generated.json --strict-variables --quality high --output renders\user-data-report.mp4 --skill motion-graphics
exit /b %errorlevel%
