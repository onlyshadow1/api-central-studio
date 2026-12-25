@echo off
setlocal
cd /d "%~dp0"
title API Central Studio - iPhone
set "runtime=%~dp0runtime\node.exe"
if not exist "%runtime%" set "runtime=%ProgramFiles%\nodejs\node.exe"
if not exist "%runtime%" set "runtime=node.exe"
echo Start API Central Studio first. Keep it running while using the iPhone.
echo Sign in to Tailscale on both devices with the same personal account.
echo.
echo   1  Enable private iPhone access and pair
echo   2  Check status
echo   3  Create a new pairing link
echo   4  Disable and revoke access
echo   5  Exit
choice /c 12345 /n /m "Select an option (1-5) "
if errorlevel 5 exit /b
if errorlevel 4 (set "action=disable") else if errorlevel 3 (set "action=pair") else if errorlevel 2 (set "action=status") else if errorlevel 1 (set "action=enable") else (exit /b)
"%runtime%" "%~dp0lab-phone.cjs" %action%
pause

