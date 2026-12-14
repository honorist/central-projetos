# Fumaca da imagem da Central (Dockerfile na raiz): constroi a imagem central-rs e confere o que a nuvem exige,
# com dados inventados (a semente do contrato e tests/fixtures/central-minima.json) num volume temporario.
# Nada real (nem a config nem os dados da pasta do app) e nada de rede alem do localhost.
# Uso: powershell -File servidor-rs/ferramentas/fumaca-imagem.ps1 [-SemBuild]
#   (a) sem CENTRAL_CONFIG, CENTRAL_LOCAL ou CENTRAL_DADOS o conteiner sai com 1 e a mensagem
#   (b) com config e dados sobe, importado.json tem as contagens da semente, /api/acesso/estado 200 por localhost
#   (c) dentro do conteiner, com o token-interno, /api/saude e /api/series/sap 200 (o ajudante Node roda)
#   (d) /proc/1/comm e tini e date +%z da -0300
#   (e) depois de um ajudante, nenhum processo em estado Z
#   (f) segunda subida com o mesmo volume nao importa de novo
#   (g) importado.json ausente e usuarios.json quebrado: sai com 1, servidor nao sobe
#   (h) docker stop termina em menos de 10 s com codigo 0
#   (j) volume com banco e sem importado.json (retentativa depois de um rollback): sai com 1 dizendo como
#       recuperar (mover central.db* de lado), sem --substituir; o banco fica como estava
#   (k) a previa do Report: soffice e pdftoppm no PATH e a Calibri cai na Carlito (mesmas medidas)
#   (i) a imagem nao leva dados, config/central.json, config/marca, .git nem o resto do .gitignore privado (.env,
#       scripts/_local, *.tgz, _lixeira...): arquivos de isca entram no contexto so durante o build
param([switch]$SemBuild)
$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8

$ferramentas = $PSScriptRoot
$raiz = Split-Path (Split-Path $ferramentas -Parent) -Parent
$imagem = "central-rs"
$id = [Guid]::NewGuid().ToString("N").Substring(0, 8)
$tmp = Join-Path ([IO.Path]::GetTempPath()) "central-fumaca-$id"
$vol = "central-fumaca-$id"
$volQuebrado = "central-fumaca-$id-quebrado"
$porta = Get-Random -Minimum 20000 -Maximum 29000
$c1 = "central-fumaca-$id-1"; $c2 = "central-fumaca-$id-2"; $c3 = "central-fumaca-$id-3"; $c4 = "central-fumaca-$id-4"
$resultados = [System.Collections.ArrayList]::new()

function Conferir([string]$nome, [bool]$ok, [string]$detalhe) {
  [void]$resultados.Add([pscustomobject]@{ Item = $nome; Ok = $ok; Detalhe = $detalhe })
  $marca = if ($ok) { "OK  " } else { "FALHOU" }
  Write-Host "$marca $nome  $detalhe"
}

function Ambiente {
  return @("-e", "CENTRAL_CONFIG=/vol/config/central.json", "-e", "CENTRAL_DADOS=/vol/dados",
    "-e", "CENTRAL_LOCAL=/vol/local", "-e", "CENTRAL_HOST=0.0.0.0", "-e", "PORT=4310")
}

# espera /api/acesso/estado responder 200 pelo localhost (ate $segundos); devolve o ultimo codigo
function Esperar-Pronto([string]$nome, [int]$segundos) {
  $codigo = "000"
  for ($i = 0; $i -lt $segundos; $i++) {
    $codigo = curl.exe -s --noproxy "*" -o NUL -w "%{http_code}" "http://127.0.0.1:$porta/api/acesso/estado"
    if ($codigo -eq "200") { return $codigo }
    if ((docker inspect -f "{{.State.Running}}" $nome) -ne "true") { return "parou" }
    Start-Sleep -Seconds 1
  }
  return $codigo
}

# espera o conteiner parar sozinho (ate $segundos); devolve o codigo de saida ou "rodando"
function Esperar-Saida([string]$nome, [int]$segundos) {
  for ($i = 0; $i -lt $segundos; $i++) {
    if ((docker inspect -f "{{.State.Running}}" $nome) -ne "true") { return (docker inspect -f "{{.State.ExitCode}}" $nome) }
    Start-Sleep -Seconds 1
  }
  return "rodando"
}

function Semear-Volume([string]$volume, [string]$extra) {
  $script = "mkdir -p /vol/dados /vol/local /vol/config && cp -r /origem/semente/. /vol/dados/ && cp /origem/central.json /vol/config/central.json $extra"
  docker run --rm --entrypoint bash -v "${volume}:/vol" -v "${tmp}:/origem:ro" $imagem -c $script | Out-Null
  return $LASTEXITCODE
}

# iscas: arquivos inventados nos caminhos privados do .gitignore; so os criados aqui sao apagados depois
$iscas = @(".env", ".env.local", "segredo.env", "scripts/_local/isca.txt", "isca.tgz", "scripts/isca.tgz",
  "_lixeira/isca.json", "3.4.5/isca.txt", "distribuir/isca.txt", "status-app/web/isca.txt", "dados/isca.json",
  "config/central.json", "config/marca/isca.txt", "isca.log", "isca.tmp", "Thumbs.db", ".DS_Store")
$criados = [System.Collections.ArrayList]::new()

function Plantar-Iscas {
  foreach ($rel in $iscas) {
    $arq = Join-Path $raiz $rel
    if (Test-Path $arq) { continue }
    $pasta = Split-Path $arq -Parent
    $p = $pasta
    $novas = @()
    while (-not (Test-Path $p)) { $novas += $p; $p = Split-Path $p -Parent }
    New-Item -ItemType Directory -Force $pasta | Out-Null
    Set-Content -Path $arq -Value "isca da fumaca" -Encoding ascii
    [void]$criados.Add($arq)
    foreach ($n in $novas) { [void]$criados.Add($n) }
  }
}

function Tirar-Iscas {
  foreach ($c in $criados) { Remove-Item -Recurse -Force $c -ErrorAction SilentlyContinue }
  $criados.Clear()
}

try {
  # ---------------------------------------------------------------------------------------------- construir
  $antiga = docker images -q $imagem
  if (-not $SemBuild) {
    Plantar-Iscas
    $inicio = Get-Date
    docker build -t $imagem $raiz
    $ok = $LASTEXITCODE -eq 0
    Tirar-Iscas
    $minutos = [math]::Round(((Get-Date) - $inicio).TotalMinutes, 1)
    Conferir "build" $ok "imagem $imagem em $minutos min"
    if (-not $ok) { throw "a imagem nao construiu" }
    $nova = docker images -q $imagem
    # a imagem anterior com o mesmo nome fica solta: apaga so ela
    if ($antiga -and $nova -and ($antiga -ne $nova)) { docker rmi $antiga 2>$null | Out-Null }
  } elseif (-not $antiga) { throw "imagem $imagem inexistente (rode sem -SemBuild)" }
  $tamanho = docker images $imagem --format "{{.Size}}"
  Write-Host "Tamanho da imagem: $tamanho"

  # ---------------------------------------------------------------------------------------------- preparar
  New-Item -ItemType Directory -Force (Join-Path $tmp "semente") | Out-Null
  Copy-Item (Join-Path $raiz "servidor-rs/tests/fixtures/central-minima.json") (Join-Path $tmp "central.json")
  Push-Location $raiz
  # a pasta vai por variavel: com o script no stdin, process.argv[1] e o "-"
  $env:FUMACA_SEMENTE = Join-Path $tmp "semente"
  $esperado = "import * as s from './contrato/semente.mjs'; s.semear(process.env.FUMACA_SEMENTE); console.log(JSON.stringify({ projetos: s.PROJETOS.length, pessoas: s.PESSOAS.length, notas: s.NOTAS.length, orientacoes: s.ORIENTACOES.length }))" |
    node --input-type=module -
  Pop-Location
  if ($LASTEXITCODE -ne 0) { throw "a semente nao foi gravada" }
  $esperado = $esperado | ConvertFrom-Json
  if ((Semear-Volume $vol "") -ne 0) { throw "o volume nao foi preparado" }

  # ---------------------------------------------------------------------------------------------- (i)
  $privados = (@("/app/.git") + ($iscas | ForEach-Object { "/app/$_" }) + @("/app/dados", "/app/config/marca", "/app/scripts/_local", "/app/_lixeira")) -join " "
  $vazou = docker run --rm --entrypoint bash $imagem -c "ls -d $privados 2>/dev/null; true"
  $tem = docker run --rm --entrypoint bash $imagem -c "ls -d /app/central /app/dist/index.html /app/node_modules/exceljs /app/server /app/scripts /app/src/regras /app/servidor-rs/ajudante 2>&1 | grep -c 'No such'"
  Conferir "(i) nada privado na imagem" (-not $vazou -and $tem -eq "0") "vazou: [$($vazou -join ', ')]; faltam: $tem"

  # ---------------------------------------------------------------------------------------------- (a)
  $saida = docker run --rm $imagem 2>&1 | Out-String
  $codigo = $LASTEXITCODE
  Conferir "(a) sem CENTRAL_CONFIG sai com 1" ($codigo -eq 1 -and $saida -match "CENTRAL_CONFIG . obrigat.rio na nuvem") "codigo $codigo, saida: $($saida.Trim())"
  # sem a pasta local o banco ficaria na camada do conteiner; sem a de dados, a importacao leria /app/dados
  foreach ($falta in @("CENTRAL_LOCAL", "CENTRAL_DADOS")) {
    $args_ = @()
    $amb = Ambiente
    for ($k = 0; $k -lt $amb.Count; $k += 2) { if ($amb[$k + 1] -notlike "$falta=*") { $args_ += @("-e", $amb[$k + 1]) } }
    $cf = "central-fumaca-$id-sem-$falta"
    docker run -d --name $cf -v "${vol}:/vol" $args_ $imagem | Out-Null
    $codigo = Esperar-Saida $cf 30
    $saida = docker logs $cf 2>&1 | Out-String
    docker rm -f $cf 2>$null | Out-Null
    $marca0 = docker run --rm --entrypoint bash -v "${vol}:/vol" $imagem -c "ls /vol/local 2>/dev/null | wc -l"
    Conferir "(a) sem $falta sai com 1" ($codigo -eq "1" -and $saida -match "$falta . obrigat.rio na nuvem" -and $marca0 -eq "0") "codigo $codigo, arquivos em /vol/local: $marca0, saida: $($saida.Trim())"
  }

  # ---------------------------------------------------------------------------------------------- (b)
  docker run -d --name $c1 -p "127.0.0.1:${porta}:4310" -v "${vol}:/vol" (Ambiente) $imagem | Out-Null
  $pronto = Esperar-Pronto $c1 90
  $marca1 = docker exec $c1 cat /vol/local/importado.json
  $rel = $null
  try { $rel = ($marca1 | Out-String | ConvertFrom-Json).relatorio } catch {}
  $contagensOk = $rel -ne $null -and $rel.colecoes.projetos -eq $esperado.projetos -and $rel.colecoes.pessoas -eq $esperado.pessoas -and
    $rel.colecoes.notas -eq $esperado.notas -and $rel.colecoes.orientacoes -eq $esperado.orientacoes -and $rel.versoes -eq 1 -and $rel.lixeira -eq 1
  Conferir "(b) sobe e importa a semente" ($pronto -eq "200" -and $contagensOk) "acesso/estado: $pronto; importado.json: $(($marca1 | Out-String).Trim())"
  if ($pronto -ne "200") { docker logs $c1 }

  # ---------------------------------------------------------------------------------------------- (c)
  $js = "const fs = require('fs'); const t = fs.readFileSync('/vol/local/token-interno', 'utf8').trim(); (async () => { const o = {}; for (const r of ['/api/saude', '/api/series/sap']) { const x = await fetch('http://127.0.0.1:4310' + r, { headers: { 'X-Central-Interno': t } }); o[r] = x.status; if (x.status !== 200) o[r + ' corpo'] = (await x.text()).slice(0, 300) } console.log(JSON.stringify(o)) })()"
  $status = $js | docker exec -i $c1 node -
  $st = $null
  try { $st = $status | Out-String | ConvertFrom-Json } catch {}
  Conferir "(c) ajudante Node responde" ($st -ne $null -and $st.'/api/saude' -eq 200 -and $st.'/api/series/sap' -eq 200) "$status"

  # ---------------------------------------------------------------------------------------------- (d)
  $pid1 = docker exec $c1 cat /proc/1/comm
  $fuso = docker exec $c1 date +%z
  Conferir "(d) tini no PID 1 e fuso de Sao Paulo" ($pid1 -eq "tini" -and $fuso -eq "-0300") "PID 1: $pid1; fuso: $fuso"

  # ---------------------------------------------------------------------------------------------- (k)
  $previa = @(docker exec $c1 bash -c "command -v soffice; command -v pdftoppm; fc-match -f '%{family}' Calibri")
  Conferir "(k) LibreOffice, pdftoppm e Carlito para a previa" ($previa.Count -eq 3 -and $previa[0] -match "soffice$" -and $previa[1] -match "pdftoppm$" -and $previa[2] -match "Carlito") "$($previa -join '; ')"

  # ---------------------------------------------------------------------------------------------- (e)
  Start-Sleep -Seconds 2
  # o script vai como argumento (pelo stdin o PowerShell manda CRLF e o bash recusa)
  $estados = @(docker exec $c1 bash -c "for f in /proc/[0-9]*/stat; do sed 's/.*) //' `$f 2>/dev/null | cut -d' ' -f1; done")
  $zumbis = @($estados | Where-Object { $_ -eq "Z" }).Count
  Conferir "(e) nenhum zumbi" ($estados.Count -gt 0 -and $zumbis -eq 0) "estados: $($estados -join ' ')"

  # ---------------------------------------------------------------------------------------------- (h)
  $inicio = Get-Date
  docker stop $c1 | Out-Null
  $segundos = [math]::Round(((Get-Date) - $inicio).TotalSeconds, 1)
  $saiu = docker inspect -f "{{.State.ExitCode}}" $c1
  Conferir "(h) docker stop rapido e limpo" ($segundos -lt 10 -and $saiu -eq "0") "$segundos s, codigo $saiu"

  # ---------------------------------------------------------------------------------------------- (f)
  docker run -d --name $c2 -p "127.0.0.1:${porta}:4310" -v "${vol}:/vol" (Ambiente) $imagem | Out-Null
  $pronto = Esperar-Pronto $c2 90
  $marca2 = docker exec $c2 cat /vol/local/importado.json
  $logs2 = docker logs $c2 2>&1 | Out-String
  $naoImportou = (($marca1 | Out-String) -eq ($marca2 | Out-String)) -and ($logs2 -notmatch "importando")
  Conferir "(f) segunda subida nao importa" ($pronto -eq "200" -and $naoImportou) "acesso/estado: $pronto; marca igual: $(($marca1 | Out-String) -eq ($marca2 | Out-String))"
  docker stop $c2 | Out-Null

  # ---------------------------------------------------------------------------------------------- (j)
  docker run --rm --entrypoint bash -v "${vol}:/vol" $imagem -c "rm -f /vol/local/importado.json" | Out-Null
  docker run -d --name $c4 -v "${vol}:/vol" (Ambiente) $imagem | Out-Null
  $saiu = Esperar-Saida $c4 60
  $logs4 = docker logs $c4 2>&1 | Out-String
  $depois = @(docker run --rm --entrypoint bash -v "${vol}:/vol" $imagem -c "test -s /vol/local/central.db && echo banco || echo sem-banco; test -e /vol/local/importado.json && echo marca || echo sem-marca")
  $orienta = $logs4 -match "mova" -and $logs4 -match "central\.db-wal" -and $logs4 -notmatch "Central de Projetos em"
  Conferir "(j) banco com dados e sem marca: sai com 1 e diz como recuperar" ($saiu -eq "1" -and $orienta -and $depois[0] -eq "banco" -and $depois[1] -eq "sem-marca") "codigo $saiu; $($depois -join ', '); logs: $($logs4.Trim())"

  # ---------------------------------------------------------------------------------------------- (g)
  if ((Semear-Volume $volQuebrado "&& mkdir -p /vol/dados/acesso && printf '{quebrado' > /vol/dados/acesso/usuarios.json") -ne 0) { throw "o volume quebrado nao foi preparado" }
  docker run -d --name $c3 -v "${volQuebrado}:/vol" (Ambiente) $imagem | Out-Null
  $saiu = Esperar-Saida $c3 60
  $logs3 = docker logs $c3 2>&1 | Out-String
  $marca3 = docker run --rm --entrypoint bash -v "${volQuebrado}:/vol" $imagem -c "test -e /vol/local/importado.json && echo existe || echo ausente"
  Conferir "(g) importacao que falha nao sobe" ($saiu -eq "1" -and $logs3 -notmatch "Central de Projetos em" -and $marca3 -eq "ausente") "codigo $saiu; marca $marca3; logs: $($logs3.Trim())"
} catch {
  Conferir "execucao" $false "$_"
} finally {
  Tirar-Iscas
  foreach ($c in @($c1, $c2, $c3, $c4, "central-fumaca-$id-sem-CENTRAL_LOCAL", "central-fumaca-$id-sem-CENTRAL_DADOS")) { docker rm -f $c 2>$null | Out-Null }
  foreach ($v in @($vol, $volQuebrado)) { docker volume rm -f $v 2>$null | Out-Null }
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}

$falhas = @($resultados | Where-Object { -not $_.Ok })
Write-Host ""
Write-Host "$($resultados.Count - $falhas.Count) de $($resultados.Count) itens verdes"
if ($falhas.Count -gt 0) { exit 1 }
exit 0
