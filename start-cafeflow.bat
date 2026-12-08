@echo off
rem Starts the CafeFlow system in production mode on http://localhost:3410 and opens the launcher.
rem Safe to double-click again: a healthy server is reused, and it rebuilds only after changes.
setlocal
cd /d "%~dp0"
title CafeFlow - starting
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install Node 22 from https://nodejs.org and try again.
  pause
  exit /b 1
)
node scripts\cafeflow.mjs start %*
if errorlevel 1 (
  echo.
  echo CafeFlow did not start. Read the message above, and logs\cafeflow-server.log.
  pause
  exit /b 1
)
echo.
echo This window closes by itself. The server keeps running in the background.
echo To stop it, double-click stop-cafeflow.bat.
timeout /t 6 >nul
