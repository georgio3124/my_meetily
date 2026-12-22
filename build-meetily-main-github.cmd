@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-meetily-main-github.ps1" %*
exit /b %ERRORLEVEL%
