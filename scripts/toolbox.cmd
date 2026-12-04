@echo off
setlocal
title a2swe toolbox
set "TOOLBOX_EXIT_CODE=2"
set "TOOLBOX_PWSH="
for /f "delims=" %%P in ('where.exe pwsh.exe 2^>nul') do if not defined TOOLBOX_PWSH set "TOOLBOX_PWSH=%%P"
if not defined TOOLBOX_PWSH if exist "%ProgramFiles%\PowerShell\7\pwsh.exe" set "TOOLBOX_PWSH=%ProgramFiles%\PowerShell\7\pwsh.exe"
if not defined TOOLBOX_PWSH (
    echo PowerShell 7.2 or newer is required. Install it, then run this launcher again.
    goto :done
)
pushd "%~dp0"
if errorlevel 1 goto :done
echo Starting the a2swe toolbox full release workflow.
echo With no arguments this cleans, bumps the version, builds, installs and launches the app.
"%TOOLBOX_PWSH%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0toolbox.ps1" %*
set "TOOLBOX_EXIT_CODE=%ERRORLEVEL%"
popd
:done
echo.
echo Toolbox exited with code %TOOLBOX_EXIT_CODE%.
pause
exit /b %TOOLBOX_EXIT_CODE%
