@echo off
rem Stops the CafeFlow server on port 3410. The database (Docker container cafeflow-pg) keeps running.
setlocal
cd /d "%~dp0"
title CafeFlow - stopping
node scripts\cafeflow.mjs stop
if errorlevel 1 (
  pause
  exit /b 1
)
timeout /t 3 >nul
