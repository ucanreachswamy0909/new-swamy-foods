@echo off
setlocal
cd /d "%~dp0"
title Swamy Foods - Setup and Build Check

echo ============================================================
echo SWAMY FOODS - FIRST TIME SETUP
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js is not installed or is not available in PATH.
  echo Install Node.js LTS from https://nodejs.org/en/download
  echo Then close and reopen this window and run this file again.
  echo.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo ERROR: npm was not found. Reinstall Node.js LTS and ensure npm is selected.
  echo.
  pause
  exit /b 1
)

echo Installed versions:
node --version
npm --version
echo.
echo This step needs an internet connection to download packages.
echo Your .env.local is not created or modified by this script.
echo.
echo [1/4] Installing exact dependencies from package-lock.json...
call npm ci --no-audit --no-fund
if errorlevel 1 goto install_failed

echo.
echo [2/4] Running TypeScript type-check...
call npm run typecheck
if errorlevel 1 goto check_failed

echo.
echo [3/4] Running project smoke tests...
call npm test
if errorlevel 1 goto check_failed

echo.
echo [4/4] Running production build...
call npm run build
if errorlevel 1 goto check_failed

echo.
echo ============================================================
echo SUCCESS: dependency installation and all listed checks passed.
echo To start the local website, run: npm run dev
echo Then open: http://localhost:3000
echo ============================================================
echo.
pause
exit /b 0

:install_failed
echo.
echo ERROR: npm ci failed. Common causes are no internet, DNS/network restrictions,
or an incompatible Node.js version. The project source was not deleted.
echo Check your internet connection and retry this file. Do not delete package-lock.json.
echo.
pause
exit /b 1

:check_failed
echo.
echo ERROR: A check failed. Read the first error above and keep the original ZIP as backup.
echo Do not deploy until the error has been reviewed.
echo.
pause
exit /b 1
