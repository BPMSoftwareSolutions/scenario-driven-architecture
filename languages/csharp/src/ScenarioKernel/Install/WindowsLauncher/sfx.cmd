@echo off
setlocal
set "SFX_CLI_START_TIME=%TIME%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0sfx.ps1" %*
exit /b %ERRORLEVEL%
