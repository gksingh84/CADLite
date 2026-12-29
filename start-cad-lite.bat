@echo off
setlocal
cd /d "%~dp0"

echo ============================================
echo   CAD Lite - Offline 2D CAD Viewer (Stage 1)
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo Please install Node.js LTS and try again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing local dependencies...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

if not exist "public\workers\libredwg-web.wasm" (
  echo Copying local worker and WASM assets...
  call npm run copy:workers
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo Building offline production bundle...
  call npm run build
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

echo Starting local offline server at http://localhost:4174 ...
echo Close this window to stop CAD Lite.
echo.
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:4174"
call npm run preview -- --port 4174 --strictPort
