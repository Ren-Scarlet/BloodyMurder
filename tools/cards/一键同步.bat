@echo off
chcp 65001 >nul
title 卡牌与内容同步
cd /d "%~dp0..\.."

where python >nul 2>nul
if errorlevel 1 (
  echo 没找到 python，请先安装 Python 并勾选 Add Python to PATH
  pause
  exit /b 1
)

echo [1/6] 中文表格 -^> 卡牌数据
python tools\cards\cards_tool.py build
if errorlevel 1 goto :failed

echo.
echo [2/6] 内容引用与结构校验
python tools\content_pipeline.py validate
if errorlevel 1 goto :failed

echo.
echo [3/6] 内容批处理工具自动测试
python tests\test_content_pipeline.py
if errorlevel 1 goto :failed

echo.
echo [4/6] 中文卡面解析器自动测试
python tools\cards\test_nl.py
if errorlevel 1 goto :failed

set GODOT=G:\游戏制作\Godot_v4.7.2-stable_win64.exe
if not exist "%GODOT%" (
  echo 没找到 Godot：%GODOT%
  echo Python 检查已通过；Godot 冒烟测试未运行。
  pause
  exit /b 0
)

echo.
echo [5/6] Godot 内容校验与战斗测试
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
echo [6/6] 全部检查通过。
pause
exit /b 0

:failed
echo.
echo 检查失败，已停止。请把上面的完整错误输出发回。
pause
exit /b 1
