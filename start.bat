@echo off
title NeoView VR
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed. Get the LTS version from https://nodejs.org , install it, then run start.bat again.
  echo.
  start https://nodejs.org
  pause
  exit /b 1
)
if not exist node_modules (
  echo   Installing (first run only^)...
  call npm install --no-audit --no-fund
)
if not exist .env copy .env.example .env >nul
node server.js
pause
