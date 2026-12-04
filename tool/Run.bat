@echo off
setlocal
cd /d "%~dp0"
call npm run dev
if errorlevel 1 (
  echo Build failed.
  pause
  exit /b 1
)
call npm start -- %*
