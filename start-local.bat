@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PORT=5180
:findport
netstat -ano | findstr /R /C:":%PORT% .*LISTENING" >nul
if not errorlevel 1 (
  set /a PORT+=1
  goto findport
)
echo Starting Cabinet Studio local server on port %PORT% ...
start "Cabinet Studio Server" cmd /c "npm run dev -- --host 127.0.0.1 --port %PORT% --strictPort"
timeout /t 4 >nul
start "" "http://127.0.0.1:%PORT%/cabinet-studio/"
echo.
echo Cabinet Studio is open at http://127.0.0.1:%PORT%/cabinet-studio/
echo To stop the site, close the "Cabinet Studio Server" window.
echo.
pause
