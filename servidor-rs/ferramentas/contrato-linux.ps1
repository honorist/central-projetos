# Roda a suite de contrato dentro de um conteiner Linux (Node 24 + Rust).
# Uso: powershell -File servidor-rs/ferramentas/contrato-linux.ps1 -Servidor rust -Etapa 2 (padrão 10 = tudo)
#      powershell -File servidor-rs/ferramentas/contrato-linux.ps1 -Servidor node -Etapa 9 contrato/casos/algum.test.mjs
# A pasta do projeto entra no conteiner SOMENTE LEITURA (/host); o script copia o codigo para /repo, dentro do
# conteiner, e so os volumes nomeados recebem escrita. Nada de Linux (node_modules, target) toca o disco do Windows.
param(
  [ValidateSet("node", "rust")][string]$Servidor = "node",
  [int]$Etapa = 10,
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$ArgsVitest
)
$ErrorActionPreference = "Stop"
$ferramentas = $PSScriptRoot
$raiz = Split-Path (Split-Path $ferramentas -Parent) -Parent
$imagem = "central-contrato"

if (-not (docker images -q $imagem)) {
  docker build -t $imagem $ferramentas
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# Em um worktree, .git e um arquivo que aponta para um caminho do Windows. Monta o .git principal (somente leitura)
# e define GIT_DIR, para o git ls-files do inventario funcionar.
$gitArgs = @()
$gitFile = Join-Path $raiz ".git"
if (Test-Path -PathType Leaf $gitFile) {
  $gitdir = ((Get-Content $gitFile -Raw) -replace "^gitdir:\s*", "").Trim()
  $nome = Split-Path $gitdir -Leaf
  $comum = Split-Path (Split-Path $gitdir -Parent) -Parent
  $gitArgs = @("-v", "${comum}:/gitmain:ro", "-e", "GIT_DIR=/gitmain/worktrees/$nome", "-e", "GIT_WORK_TREE=/repo")
}

# O passo a passo (copia, npm ci so quando o lockfile mudou, cargo build, npm run contrato) fica em contrato-linux.sh.
docker run --rm `
  @gitArgs `
  -v "${raiz}:/host:ro" `
  -v "central-node-modules:/repo/node_modules" `
  -v "central-cargo:/usr/local/cargo/registry" `
  -v "central-rs-target:/repo/servidor-rs/target" `
  -e "CENTRAL_SERVIDOR=$Servidor" `
  -e "CONTRATO_ETAPA=$Etapa" `
  -w /repo `
  $imagem bash /host/servidor-rs/ferramentas/contrato-linux.sh @ArgsVitest
exit $LASTEXITCODE
