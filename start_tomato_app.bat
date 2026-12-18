@echo off
start "" powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0tomato_app\serve.ps1" -Port 8080
timeout /t 1 /nobreak >nul
start "" "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe" "http://localhost:8080/tomato_app/index.html"
