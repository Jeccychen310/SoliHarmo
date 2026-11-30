@echo off
cd /d "%~dp0"
where py >nul 2>&1
if errorlevel 1 (
    python start-studio.py
) else (
    py start-studio.py
)
pause
