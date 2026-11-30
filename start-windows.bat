@echo off
cd /d "%~dp0"
where py >nul 2>&1
if errorlevel 1 (
    python local\start-studio.py
) else (
    py local\start-studio.py
)
pause
