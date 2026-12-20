@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Starting Cabinet Studio local server...
start "Cabinet Studio Server" cmd /c "npm run dev -- --host 127.0.0.1 --port 5173 --strictPort"
timeout /t 4 >nul
start "" "http://127.0.0.1:5173/cabinet-studio/"
echo.
echo Cabinet Studio is open at http://127.0.0.1:5173/cabinet-studio/
echo To stop the site, close the "Cabinet Studio Server" window.
echo.
pause
