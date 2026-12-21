@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Push Cabinet Studio to GitHub
set "GHUSER=2b84mkcxrv-rgb"
set "REPO=https://github.com/%GHUSER%/cabinet-studio.git"
set "GIT=C:/Users/15548/.workbuddy/binaries/PortableGit/versions/1.3.0/cmd/git.exe"
if not exist "%GIT%" set "GIT=git"

echo ============================================================
echo  Push Cabinet Studio to GitHub Pages
echo  Target repository: %REPO%
echo ============================================================
echo.
echo If a GitHub sign-in window pops up, sign in and authorize first.
echo.
"%GIT%" ls-remote "%REPO%" >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Cannot access %REPO%
  echo.
  echo Please open https://github.com/new and create a PUBLIC repository named cabinet-studio
  echo with NO README, NO .gitignore and NO license, then run this script again.
  echo.
  pause
  exit /b 1
)
"%GIT%" remote remove origin >nul 2>nul
"%GIT%" remote add origin "%REPO%"
echo.
echo Pushing main branch to GitHub...
"%GIT%" push -u origin main
if errorlevel 1 (
  echo.
  echo [ERROR] Push failed. Read the message above.
  echo If it says "rejected" or "fetch first", the GitHub repository is not empty.
  echo Delete that repository and create a new empty one, then run this script again.
) else (
  echo.
  echo Push succeeded! GitHub Actions is now testing, building and deploying.
  echo Wait 1-2 minutes, then open: https://github.com/%GHUSER%/cabinet-studio/actions
)
echo.
pause
