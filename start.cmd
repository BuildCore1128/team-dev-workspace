@echo off
setlocal
cd /d "%~dp0" || goto failed
where node >nul 2>&1
if errorlevel 1 (
    echo Node.js 22.9+ is required. Install: winget install OpenJS.NodeJS.LTS
    goto failed
)
node scripts\setup.js || goto failed
node scripts\serve.js --open || goto failed
exit /b 0

:failed
pause
exit /b 1
