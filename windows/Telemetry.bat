@echo off
setlocal
title F1 Telemetry
cd /d "%~dp0.."

rem --- Node.js (po swiezej instalacji PATH moze byc jeszcze nieodswiezony)
where node >nul 2>nul
if not errorlevel 1 goto have_node
if exist "%ProgramFiles%\nodejs\node.exe" goto add_node_path
echo.
echo  Nie znaleziono Node.js. Uruchom najpierw plik Zainstaluj.bat
echo.
pause
exit /b 1

:add_node_path
set "PATH=%ProgramFiles%\nodejs;%PATH%"

:have_node
rem --- adres komputera w sieci domowej
set "LANIP="
for /f "delims=" %%i in ('node tools\lanip.js') do set "LANIP=%%i"
if not defined LANIP set "LANIP=ADRES-KOMPUTERA"

echo.
echo  ==========================================
echo    F1 25 TELEMETRIA
echo  ==========================================
echo.
echo   Na iPadzie otworz:   http://%LANIP%:8080
echo   Lub (bez numerow):   http://%COMPUTERNAME%.local:8080
echo   Na tym komputerze:   http://localhost:8080
echo.
echo   W grze (Ustawienia - Telemetria):
echo     UDP IP = 127.0.0.1  (gra na tym komputerze)
echo     UDP IP = %LANIP%  (gra na konsoli)
echo     Port = 20777, Format = 2025
echo.
echo   Zamkniecie tego okna wylacza telemetrie.
echo  ==========================================
echo.

rem --- czy telemetria juz dziala? Pytamy serwer, a nie tylko port (8080 bywa zajety przez inne programy)
node -e "fetch('http://127.0.0.1:8080/api/status').then(r=>r.json()).then(j=>process.exit('pps' in j?0:1)).catch(()=>process.exit(1))" >nul 2>nul
if errorlevel 1 goto start_server
echo  Telemetria juz dziala w innym oknie. Mozesz ja uzywac.
echo.
timeout /t 8 >nul
exit /b 0

:start_server
node server.js
echo.
echo  Serwer zatrzymal sie. Jesli to blad, przepisz komunikat powyzej.
pause
