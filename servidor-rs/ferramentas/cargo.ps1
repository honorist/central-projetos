# Roda `cargo <args>` num contêiner Linux com a pasta servidor-rs montada.
# Uso: powershell -File servidor-rs/ferramentas/cargo.ps1 test
#      powershell -File servidor-rs/ferramentas/cargo.ps1 clippy -- -D warnings
$ErrorActionPreference = "Stop"
$ferramentas = $PSScriptRoot
$servidor = Split-Path $ferramentas -Parent
$raiz = Split-Path $servidor -Parent
$imagem = "central-contrato"

if (-not (docker images -q $imagem)) {
  docker build -t $imagem $ferramentas
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# server/, scripts/ e src/ (as regras .ts que server/ importa) entram somente leitura ao lado de /work: os testes que rodam um ajudante de verdade
# (servidor-rs/ajudante/*.mjs importa ../../server) acham o codigo do Node. Do config/ entra so o exemplo do
# repositorio: o central.json de verdade (na pasta do app) nunca fica visivel no conteiner. O node_modules do Linux
# (volume que o contrato-linux.ps1 enche) entra em /node_modules: /server/*.mjs acha o pptxgenjs e o exceljs ali.
docker run --rm `
  -v "${servidor}:/work" `
  -v "${raiz}/server:/server:ro" `
  -v "${raiz}/scripts:/scripts:ro" `
  -v "${raiz}/src:/src:ro" `
  -v "${raiz}/config/central.exemplo.json:/config/central.exemplo.json:ro" `
  -v "central-node-modules:/node_modules:ro" `
  -v "central-cargo:/usr/local/cargo/registry" `
  -v "central-rs-target:/work/target" `
  -w /work `
  $imagem cargo @args
exit $LASTEXITCODE
