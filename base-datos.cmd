@echo off
rem D22 - Copias de seguridad y estado inicial de la base (doble clic). Usa el .env de esta carpeta.
cd /d "%~dp0"
call npm run base
echo.
pause
