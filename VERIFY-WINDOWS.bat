@echo off
setlocal
cd /d "%~dp0"
title Swamy Foods - Verify Build

echo SWAMY FOODS - VERIFY EXISTING INSTALLATION
echo.
if not exist "node_modules\next\package.json" (
  echo Next.js is not installed in node_modules.
  echo First run SETUP-WINDOWS.bat while connected to the internet.
  echo.
  pause
  exit /b 1
)

echo [1/3] TypeScript type-check...
call npm run typecheck
if errorlevel 1 goto failed

echo.
echo [2/3] Smoke tests...
call npm test
if errorlevel 1 goto failed

echo.
echo [3/3] Production build...
call npm run build
if errorlevel 1 goto failed

echo.
echo All verification commands passed.
echo.
pause
exit /b 0

:failed
echo.
echo Verification failed. Save the full error text before making changes.
echo.
pause
exit /b 1
