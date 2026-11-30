@echo off
rem Abre a Central de Projetos: sobe o servidor local (se ainda nao estiver
rem rodando) e abre o navegador em http://127.0.0.1:4310
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Instale em https://nodejs.org e tente de novo.
  pause
  exit /b 1
)

rem node_modules e dist ficam FORA do OneDrive (sao 21 mil arquivos que ele nao precisa sincronizar; o disco
rem dele e o que deixava a Central lenta, 25/10/2026). As dependencias sao instaladas em
rem %LOCALAPPDATA%\CentralProjetos\deps (copia do package.json e do lock) e node_modules aqui e uma junction
rem para la; o npm install feito direto numa junction vazia apagava a junction. dist tambem e junction.
set DEPS=%LOCALAPPDATA%\CentralProjetos\deps
if not exist "%DEPS%\node_modules\.package-lock.json" (
  echo Instalando dependencias, so na primeira vez...
  if not exist "%DEPS%" mkdir "%DEPS%"
  copy /y package.json "%DEPS%\" >nul
  copy /y package-lock.json "%DEPS%\" >nul
  pushd "%DEPS%"
  call npm install --no-audit --no-fund
  popd
)
if not exist node_modules\.package-lock.json (
  if exist node_modules rmdir node_modules >nul 2>nul
  if not exist node_modules mklink /J node_modules "%DEPS%\node_modules" >nul
)

if not exist dist\index.html (
  if exist dist rmdir dist >nul 2>nul
  if not exist "%LOCALAPPDATA%\CentralProjetos\dist" mkdir "%LOCALAPPDATA%\CentralProjetos\dist"
  if not exist dist mklink /J dist "%LOCALAPPDATA%\CentralProjetos\dist" >nul
  echo Compilando a tela...
  call npm run build
)

rem um "Parar Central.bat" anterior pode ter deixado o pedido de parada: limpa, senao o vigia nao sobe
if exist "%TEMP%\central-entrada\parar" del "%TEMP%\central-entrada\parar"

rem sobe o VIGIA (scripts\servico.mjs), sem janela: ele sobe o servidor e o reergue se cair, e o que o
rem servidor escreve vai para %TEMP%\central-entrada\servico.log (um lugar so, o mesmo da tarefa do Windows)
rem (so sobe se ainda nao estiver rodando na porta 4310). Para parar: "Parar Central.bat"
powershell -NoProfile -WindowStyle Hidden -Command "if (-not (Get-NetTCPConnection -LocalPort 4310 -State Listen -ErrorAction SilentlyContinue)) { Start-Process node -ArgumentList 'scripts\servico.mjs' -WorkingDirectory '%~dp0.' -WindowStyle Hidden }"
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:4310
