@echo off
setlocal
cd /d "%~dp0"
title API Central Studio
set "runtime=%~dp0runtime\node.exe"
if not exist "%runtime%" set "runtime=%ProgramFiles%\nodejs\node.exe"
if not exist "%runtime%" set "runtime=node.exe"
"%runtime%" "%~dp0launch.cjs" --stop
if errorlevel 1 pause
