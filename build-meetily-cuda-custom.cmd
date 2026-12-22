@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-meetily-cuda-custom.ps1" %*
exit /b %ERRORLEVEL%
