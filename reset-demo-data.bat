@echo off
rem Wipes the database and reloads the demo data (menu, tables, staff, stock), then starts CafeFlow.
setlocal
cd /d "%~dp0"
title CafeFlow - reset demo data
echo.
echo   This DELETES every order, payment, shift and stock change
echo   and reloads the CafeFlow demo data from scratch.
echo.
set "CONFIRM="
set /p "CONFIRM=Type YES and press Enter to continue: "
if /I not "%CONFIRM%"=="YES" (
  echo Cancelled. Nothing was changed.
  timeout /t 4 >nul
  exit /b 0
)
node scripts\cafeflow.mjs reset --yes %*
if errorlevel 1 (
  echo.
  echo The reset failed. Read the message above.
  pause
  exit /b 1
)
timeout /t 6 >nul
