@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-meetily-dev-cuda-custom.ps1" %*
exit /b %ERRORLEVEL%
