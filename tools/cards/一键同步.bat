@echo off
chcp 65001 >nul
title 卡牌同步
cd /d "%~dp0..\.."

where python >nul 2>nul
if errorlevel 1 (
  echo 没找到 python，请先安装 Python 并勾选 Add Python to PATH
  pause
  exit /b 1
)

echo [1/3] 表格 -^> 卡牌数据
python tools\cards\cards_tool.py build
if errorlevel 1 (
  echo.
  echo 表格有问题，已停止。上面的行号就是出错的位置。
  pause
  exit /b 1
)

echo.
echo [2/3] 检查内容
set GODOT=G:\游戏制作\Godot_v4.7.2-stable_win64.exe
if not exist "%GODOT%" (
  echo 没找到 Godot：%GODOT%
  echo 数据已经写好，可以跳过检查。
  pause
  exit /b 0
)
"%GODOT%" --headless --path "%~dp0..\.." -s res://tools/validate_content.gd

echo.
echo [3/3] 冒烟测试
"%GODOT%" --headless --path "%~dp0..\.." -s res://tests/BattleSmoke.gd

echo.
echo 完成。有失败项就把上面的内容发给我。
pause
