@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem WorkBuddy bundled Python (this machine). Fall back to system python if missing.
set "PY=C:\Users\Administrator\.workbuddy\binaries\python\versions\3.13.12\python.exe"
if not exist "%PY%" set "PY=python"

echo Starting ACG character admin...
echo Python: %PY%
echo URL:    http://127.0.0.1:8765
echo.
"%PY%" server.py
if errorlevel 1 (
  echo.
  echo [ERROR] Server failed to start. Check the message above.
)
echo.
pause
