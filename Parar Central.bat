@echo off
rem Para o servidor da Central de Projetos (o que roda escondido na porta 4310).
rem Os dados ficam todos salvos; para abrir de novo, "Abrir Central.bat".
rem Primeiro avisa o vigia (scripts/servico.mjs) com o arquivo "parar": sem ele, o vigia
rem subia o servidor de novo 5 segundos depois e este Parar nao parava nada.
if not exist "%TEMP%\central-entrada" mkdir "%TEMP%\central-entrada"
echo parar> "%TEMP%\central-entrada\parar"
powershell -NoProfile -Command "$c = Get-NetTCPConnection -LocalPort 4310 -State Listen -ErrorAction SilentlyContinue; if ($c) { Stop-Process -Id ($c.OwningProcess | Select-Object -Unique) -Force; 'Central parada.' } else { 'A Central nao estava rodando.' }"
timeout /t 3 /nobreak >nul
rem sem servidor rodando o vigia nao chega a ler o pedido: tira o arquivo para o proximo Abrir nao ficar bloqueado
if exist "%TEMP%\central-entrada\parar" del "%TEMP%\central-entrada\parar"
