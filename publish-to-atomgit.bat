@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"
title Publish Cabinet Studio to AtomGit Pages

set "REPO_NAME=cabinet-studio"
set "CFG=%LOCALAPPDATA%\CabinetStudio"

rem ---------- locate node.exe ----------
set "NODE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set "NODE=%%i"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE for /d %%d in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if exist "%%~d\node.exe" set "NODE=%%~d\node.exe"
if not defined NODE for /d %%d in ("%APPDATA%\nvm\v*") do if exist "%%~d\node.exe" set "NODE=%%~d\node.exe"
if not defined NODE for /d %%d in ("%LOCALAPPDATA%\Volta\tools\image\node\*") do if exist "%%~d\node.exe" set "NODE=%%~d\node.exe"
if not defined NODE goto :no_node
if not exist "node_modules\vite\bin\vite.js" goto :no_deps

rem ---------- locate git.exe ----------
set "GIT="
for /f "delims=" %%i in ('where git 2^>nul') do if not defined GIT set "GIT=%%i"
if not defined GIT if exist "%ProgramFiles%\Git\cmd\git.exe" set "GIT=%ProgramFiles%\Git\cmd\git.exe"
if not defined GIT if exist "%ProgramFiles(x86)%\Git\cmd\git.exe" set "GIT=%ProgramFiles(x86)%\Git\cmd\git.exe"
if not defined GIT for /d %%d in ("%USERPROFILE%\.workbuddy\binaries\PortableGit\versions\*") do if exist "%%~d\cmd\git.exe" set "GIT=%%~d\cmd\git.exe"
if not defined GIT goto :no_git

echo ============================================================
echo  Publish Cabinet Studio to AtomGit Pages
echo  Repository: https://atomgit.com/^<username^>/%REPO_NAME%
echo ============================================================
echo.

echo [1/3] Building the website...
call "%NODE%" "node_modules\vite\bin\vite.js" build
if errorlevel 1 goto :build_failed
if not exist "dist\index.html" goto :build_failed
echo.

echo [2/3] Preparing the publish folder ^(dist -^> pages branch^)...
set "PUB=%~dp0.publish"
if exist "%PUB%" rmdir /s /q "%PUB%"
mkdir "%PUB%"
xcopy "dist\*" "%PUB%\" /E /I /Q /Y >nul
if exist "dist\.nojekyll" copy /y "dist\.nojekyll" "%PUB%\.nojekyll" >nul
if not exist "%PUB%\index.html" goto :publish_failed
"%GIT%" -C "%PUB%" init -q -b pages
if errorlevel 1 goto :publish_failed
if exist "%PUB%\.git\config" "%GIT%" -C "%PUB%" config core.autocrlf false
if exist "%PUB%\.git\config" "%GIT%" -C "%PUB%" config core.safecrlf false
"%GIT%" -C "%PUB%" -c user.name="Cabinet Studio" -c user.email="cabinet-studio@local" add -A
"%GIT%" -C "%PUB%" -c user.name="Cabinet Studio" -c user.email="cabinet-studio@local" commit -q -m "deploy: built site"
if errorlevel 1 goto :publish_failed
echo      Publish folder ready: %PUB%

if /i "%~1"=="prepare" goto :prepared

echo.
echo [3/3] Pushing to AtomGit...
echo.

rem ---------- AtomGit account ----------
set "ATOM_USER="
if exist "%CFG%\atomgit-user.txt" set /p ATOM_USER=<"%CFG%\atomgit-user.txt"
if not defined ATOM_USER goto :ask_user
goto :have_user

:ask_user
echo.
echo Enter your AtomGit username (the part after atomgit.com/ in your repo address).
echo.
set /p "ATOM_USER=Username: "
if not defined ATOM_USER goto :no_user
if not exist "%CFG%" mkdir "%CFG%"
>"%CFG%\atomgit-user.txt" echo %ATOM_USER%

:have_user
set "ATOM_TOKEN="
if exist "%CFG%\atomgit-token.txt" set /p ATOM_TOKEN=<"%CFG%\atomgit-token.txt"
if defined ATOM_TOKEN goto :have_token

echo.
echo Paste your AtomGit personal access token and press Enter.
echo Tip: right-click inside this black window pastes the clipboard.
echo.
set /p "ATOM_TOKEN=Token: "
if not defined ATOM_TOKEN goto :no_token

:have_token
set "REMOTE_URL=https://atomgit.com/%ATOM_USER%/%REPO_NAME%.git"
set "AUTH_URL=https://%ATOM_USER%:%ATOM_TOKEN%@atomgit.com/%ATOM_USER%/%REPO_NAME%.git"

echo Checking access to %REMOTE_URL% ...
"%GIT%" ls-remote "%AUTH_URL%" >nul 2>nul
if errorlevel 1 goto :access_failed
if not exist "%CFG%" mkdir "%CFG%"
>"%CFG%\atomgit-token.txt" echo %ATOM_TOKEN%

echo Pushing "main" branch (source code)...
"%GIT%" push "%AUTH_URL%" refs/heads/main:refs/heads/main
if not errorlevel 1 goto :main_ok
echo.
echo Remote already has an initial commit (for example README).
echo Replacing it with the local code...
"%GIT%" push --force "%AUTH_URL%" refs/heads/main:refs/heads/main
if errorlevel 1 goto :push_failed

:main_ok
echo Pushing "pages" branch (built website)...
"%GIT%" -C "%PUB%" push --force "%AUTH_URL%" pages:pages
if errorlevel 1 goto :push_failed

"%GIT%" remote remove atomgit >nul 2>nul
"%GIT%" remote add atomgit "%REMOTE_URL%"
rmdir /s /q "%PUB%"

echo.
echo ============================================================
echo  Success! Both branches are now on AtomGit:
echo    main  = source code
echo    pages = built website (this is what Pages serves)
echo.
echo  Do this once in your browser:
echo    1. Open %REMOTE_URL%
echo    2. Click Settings -^> Pages
echo    3. Enable / install Pages, choose branch "pages", save
echo    4. Visit: https://%ATOM_USER%.atomgit.net/%REPO_NAME%/
echo.
echo  Next time you change the app, just run this script again.
echo  See DEPLOY.md for the full guide.
echo ============================================================
echo.
pause
exit /b 0

:prepared
echo.
echo Prepare-only run finished. Folder "%PUB%" contains the built website.
echo Run this script without arguments (just double-click) to push to AtomGit.
echo.
pause
exit /b 0

:no_node
echo [ERROR] Node.js was not found on this computer.
echo Install Node.js from https://nodejs.org or run the project from WorkBuddy once.
goto :done

:no_deps
echo [ERROR] Dependencies are missing: node_modules\vite not found.
echo Run "npm install" in this folder first.
goto :done

:no_git
echo [ERROR] Git was not found on this computer.
echo Install Git for Windows from https://git-scm.com/download/win first.
goto :done

:build_failed
echo.
echo [ERROR] Build failed. Read the messages above.
goto :done

:publish_failed
echo.
echo [ERROR] Could not prepare the publish folder. Read the messages above.
goto :done

:no_user
echo.
echo [ERROR] Username is empty.
goto :done

:no_token
echo.
echo [ERROR] Token is empty.
goto :done

:access_failed
echo.
echo [ERROR] Cannot access %REMOTE_URL%
echo.
echo Please check:
echo   1. The repository %REPO_NAME% exists on https://atomgit.com/%ATOM_USER% and is PUBLIC
echo   2. The username is exactly the one in your repository address
echo   3. The token has Repository read/write permission and is not expired
echo.
echo To enter the username and token again, delete this folder:
echo   %CFG%
goto :done

:push_failed
echo.
echo [ERROR] Push failed. Read the messages above.
echo If it mentions rejected / fetch first / auth, check DEPLOY.md.
goto :done

:done
echo.
pause
exit /b 1
