@echo off
setlocal EnableExtensions
cd /d "%~dp0"
set "SELF_MEDIA_PORT=17944"
set "PYTHONHOME="
set "PYTHONPATH=%~dp0teleprompter;%~dp0"
set "PYTHONUTF8=1"
set "PYTHONNOUSERSITE=1"
set "APP_PY=%~dp0.venv\Scripts\python.exe"
if not exist "%APP_PY%" (
  echo [Launcher error] Local Python environment is missing.
  echo "%APP_PY%"
  pause
  exit /b 1
)
echo Starting the local desktop application...
echo It only listens on 127.0.0.1 and will not open a browser.
"%APP_PY%" -u "%~dp0desktop.py"
set "APP_EXIT=%ERRORLEVEL%"
if not "%APP_EXIT%"=="0" (
  echo.
  echo [Launcher error] Application exited with code %APP_EXIT%.
  pause
)
exit /b %APP_EXIT%
