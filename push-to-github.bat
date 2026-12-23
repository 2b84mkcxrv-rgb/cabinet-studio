@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"
title Push Cabinet Studio to GitHub

set "GHUSER=2b84mkcxrv-rgb"
set "REPO_NAME=cabinet-studio"
set "REPO=https://github.com/%GHUSER%/%REPO_NAME%.git"

rem ---------- locate git.exe ----------
set "GIT="
for /f "delims=" %%i in ('where git 2^>nul') do if not defined GIT set "GIT=%%i"
if not defined GIT if exist "%ProgramFiles%\Git\cmd\git.exe" set "GIT=%ProgramFiles%\Git\cmd\git.exe"
if not defined GIT if exist "%ProgramFiles(x86)%\Git\cmd\git.exe" set "GIT=%ProgramFiles(x86)%\Git\cmd\git.exe"
if not defined GIT for /d %%d in ("%USERPROFILE%\.workbuddy\binaries\PortableGit\versions\*") do if exist "%%~d\cmd\git.exe" set "GIT=%%~d\cmd\git.exe"
if not defined GIT goto :no_git

echo ============================================================
echo  Push Cabinet Studio to GitHub Pages
echo  Target repository: %REPO%
echo ============================================================
echo.
echo If a GitHub sign-in window pops up, sign in and authorize first.
echo.

"%GIT%" ls-remote "%REPO%" >nul 2>nul
if errorlevel 1 goto :not_accessible

"%GIT%" remote remove origin >nul 2>nul
"%GIT%" remote add origin "%REPO%"
echo Pushing main branch to GitHub...
"%GIT%" push -u origin main
if errorlevel 1 goto :push_failed

echo.
echo Push succeeded! GitHub Actions is now testing, building and deploying.
echo Wait 1-2 minutes, then open:
echo   https://github.com/%GHUSER%/%REPO_NAME%/actions
echo and make sure Settings -^> Pages -^> Source is set to "GitHub Actions".
echo Your site: https://%GHUSER%.github.io/%REPO_NAME%/
echo.
pause
exit /b 0

:not_accessible
echo [ERROR] Cannot access %REPO%
echo.
echo Please check:
echo   1. The repository %REPO_NAME% exists on https://github.com/%GHUSER% and is PUBLIC
echo   2. The repository was created EMPTY (no README, no .gitignore, no license)
echo      If it is not empty, delete it and create a new empty one, then run this script again.
echo   3. The GitHub sign-in was completed when the window popped up
echo.
pause
exit /b 1

:push_failed
echo.
echo [ERROR] Push failed. Read the message above.
echo If it says "rejected" or "fetch first", the GitHub repository is not empty.
echo Delete that repository, create a new empty one, and run this script again.
echo.
pause
exit /b 1

:no_git
echo [ERROR] Git was not found on this computer.
echo Install Git for Windows from https://git-scm.com/download/win first.
echo.
pause
exit /b 1
