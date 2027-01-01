@echo off
setlocal
cd /d "%~dp0.."
node scripts\preview-ui.mjs --no-open %*
if errorlevel 1 pause
endlocal
