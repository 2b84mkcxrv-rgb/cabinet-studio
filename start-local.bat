@echo off
setlocal
cd /d "%~dp0"
title Cabinet Studio Local Server

rem --- Locate node.exe: PATH first, then common install dirs and the bundled WorkBuddy node ---
set "NODE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set "NODE=%%i"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE for /d %%d in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if exist "%%~d\node.exe" set "NODE=%%~d\node.exe"
if not defined NODE for /d %%d in ("%APPDATA%\nvm\v*") do if exist "%%~d\node.exe" set "NODE=%%~d\node.exe"
if not defined NODE for /d %%d in ("%LOCALAPPDATA%\Volta\tools\image\node\*") do if exist "%%~d\node.exe" set "NODE=%%~d\node.exe"

if not defined NODE (
  echo [ERROR] Node.js was not found on this computer.
  echo Install Node.js from https://nodejs.org or run this project from WorkBuddy once.
  echo.
  pause
  exit /b 1
)
if not exist "node_modules\vite\bin\vite.js" (
  echo [ERROR] Dependencies are missing: node_modules\vite not found.
  echo Run "npm install" in this folder first.
  echo.
  pause
  exit /b 1
)

echo ============================================================
echo  Cabinet Studio local server is starting...
echo  The browser will open automatically when it is ready.
echo  If it does not open, copy the Local URL printed below.
echo  Keep this window open. Close it to stop the server.
echo ============================================================
echo  Node: %NODE%
echo.
"%NODE%" "node_modules\vite\bin\vite.js" --host 127.0.0.1 --port 5180 --open
echo.
echo Server stopped. If there are errors above, take a screenshot.
pause
