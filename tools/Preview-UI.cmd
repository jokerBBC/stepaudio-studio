@echo off
setlocal
cd /d "%~dp0.."
node scripts\preview-ui.mjs %*
if errorlevel 1 pause
endlocal
