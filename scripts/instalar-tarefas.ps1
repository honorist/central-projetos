# Registra (ou atualiza) as tarefas da Central no Agendador do Windows, no usuário atual:
#   "Central de Projetos - servidor": ao entrar no Windows, sobe a Central e a mantém no ar
#   "Central de Projetos - coleta":   às 8h e às 13h, atualiza todos os sistemas
# Remover: powershell -File instalar-tarefas.ps1 -Remover
# -SemColeta: só a tarefa do servidor (PC que não deve coletar nada). PC sem SAP GUI NÃO precisa disto
#             (29/11/2026): a coleta-agendada pede só as fontes web nele e deixa o SAP para o PC com SAP GUI
#             (travas dados/_pcs/coletor.json e coletor-sap.json)
# -StatusNoturno: terceira tarefa, às 06:30, só a varredura da equipe (Status Engenharia) no GreenDocs
param([switch]$Remover, [switch]$SemColeta, [switch]$StatusNoturno)

$pasta = $PSScriptRoot
$vbs = Join-Path $pasta "sem-janela.vbs"
$nomes = "Central de Projetos - servidor", "Central de Projetos - coleta"
$nomeStatus = "Central de Projetos - status da equipe"

if ($Remover) {
  foreach ($n in ($nomes + $nomeStatus)) { Unregister-ScheduledTask -TaskName $n -Confirm:$false -ErrorAction SilentlyContinue }
  "Tarefas removidas."
  return
}

# RestartCount/RestartInterval: se o proprio vigia (ou a coleta) morrer, o Agendador tenta de novo 3x a cada minuto
$conf = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
$usuario = "$env:USERDOMAIN\$env:USERNAME"

$servidor = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbs`" servico.mjs" -WorkingDirectory $pasta
Register-ScheduledTask -TaskName $nomes[0] -Action $servidor -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $usuario) -Settings $conf -Description "Sobe a Central de Projetos ao entrar no Windows e a mantém no ar." -Force | Out-Null

if ($SemColeta) {
  Unregister-ScheduledTask -TaskName $nomes[1] -Confirm:$false -ErrorAction SilentlyContinue
  "Tarefa de coleta nao registrada neste PC (-SemColeta)."
  $nomes = @($nomes[0])
} else {
  $coleta = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbs`" coleta-agendada.mjs" -WorkingDirectory $pasta
  $horarios = @((New-ScheduledTaskTrigger -Daily -At "08:00"), (New-ScheduledTaskTrigger -Daily -At "13:00"))
  Register-ScheduledTask -TaskName $nomes[1] -Action $coleta -Trigger $horarios -Settings $conf -Description "Atualiza todos os sistemas da Central de Projetos às 8h e às 13h." -Force | Out-Null
}

if ($StatusNoturno) {
  $status = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbs`" coleta-agendada.mjs status" -WorkingDirectory $pasta
  Register-ScheduledTask -TaskName $nomeStatus -Action $status -Trigger (New-ScheduledTaskTrigger -Daily -At "06:30") -Settings $conf -Description "Varre a equipe no GreenDocs (Status Engenharia) às 6h30, antes da coleta das 8h." -Force | Out-Null
  $nomes += $nomeStatus
} else {
  Unregister-ScheduledTask -TaskName $nomeStatus -Confirm:$false -ErrorAction SilentlyContinue
}

foreach ($n in $nomes) { $t = Get-ScheduledTask -TaskName $n; "{0}: {1}" -f $n, $t.State }
