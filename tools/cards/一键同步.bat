@echo off
setlocal
title BloodyMurder Content Tests
cd /d "%~dp0..\.."

where python >nul 2>nul
if errorlevel 1 (
  echo ERROR: Python was not found in PATH.
  goto :failed
)

echo [1/6] Building card data...
python tools\cards\cards_tool.py build
if errorlevel 1 goto :failed

echo.
echo [2/6] Validating content references...
python tools\content_pipeline.py validate
if errorlevel 1 goto :failed

echo.
echo [3/6] Testing content pipeline...
python tests\test_content_pipeline.py
if errorlevel 1 goto :failed

echo.
echo [4/6] Testing natural-language card parser...
python tools\cards\test_nl.py
if errorlevel 1 goto :failed

set "GODOT=G:\游戏制作\Godot_v4.7.2-stable_win64.exe"
if not exist "%GODOT%" (
  echo WARNING: Godot executable was not found:
  echo %GODOT%
  echo Python checks passed. Godot smoke tests were skipped.
  pause
  echo RESULT: PARTIAL (exit code 2), not a full test pass.
  pause
  exit /b 2
)

echo.
echo [5/6] Running Godot smoke tests...
"%GODOT%" --headless --path "%~dp0..\.." -s res://tools/validate_content.gd
if errorlevel 1 goto :failed
"%GODOT%" --headless --path "%~dp0..\.." -s res://tests/BattleSmoke.gd
if errorlevel 1 goto :failed
"%GODOT%" --headless --path "%~dp0..\.." -s res://tests/KeywordSmoke.gd
if errorlevel 1 goto :failed
"%GODOT%" --headless --path "%~dp0..\.." -s res://tests/ResolutionSmoke.gd
if errorlevel 1 goto :failed
"%GODOT%" --headless --path "%~dp0..\.." -s res://tests/UiPickSmoke.gd
if errorlevel 1 goto :failed

echo.
echo [6/6] ALL CHECKS PASSED.
pause
exit /b 0

:failed
echo.
echo CHECK FAILED. Read the error messages above.
pause
exit /b 1
