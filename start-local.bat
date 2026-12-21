@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Cabinet Studio Local Server
echo ============================================================
echo  Cabinet Studio local server is starting...
echo  The browser will open automatically when it is ready.
echo  If it does not open, copy the Local URL printed below.
echo  Keep this window open. Close it to stop the server.
echo ============================================================
echo.
call npm run dev -- --host 127.0.0.1 --port 5180 --open
echo.
echo Server stopped. If there are errors above, take a screenshot.
pause
