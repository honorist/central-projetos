# Ferramentas de build em contêiner

Rust e compilador C não existem no Windows desta máquina; tudo roda em Linux via Docker Desktop.
A imagem `central-contrato` (Node 24 + Rust estável + clippy) é construída sozinha na primeira vez.

- `powershell -File servidor-rs/ferramentas/cargo.ps1 test` roda `cargo <args>` em servidor-rs
  (cache em volumes nomeados `central-cargo` e `central-rs-target`).
- `powershell -File servidor-rs/ferramentas/cargo.ps1 clippy -- -D warnings` idem para clippy.
- `powershell -File servidor-rs/ferramentas/contrato-linux.ps1 -Servidor node -Etapa 9` roda o contrato contra o Node em Linux.
- `... contrato-linux.ps1 -Servidor rust -Etapa 2` compila o Rust (release) e roda o contrato contra ele.
- Argumentos extras vão ao vitest, por exemplo um arquivo de caso.
- `node_modules` do Linux fica no volume `central-node-modules`; `npm ci` só roda quando o lockfile muda.

## Imagem da nuvem

- `Dockerfile` (na raiz) monta a imagem `central-rs`: o binário Rust em `/app/central`, o front em `/app/dist`, o
  `node_modules` e o repositório em `/app` (server/, scripts/, src/regras e os ajudantes), com tini no PID 1,
  `TZ=America/Sao_Paulo` (pacote tzdata) e o Chromium em `/usr/bin/chromium`. O `.dockerignore` deixa de fora
  `dados`, `config/central.json`, `config/marca` e `.git`. A compilação do Rust usa dois jobs (memória curta).
- `subir.sh` é o comando da imagem: sem `CENTRAL_CONFIG` sai com 1; sem `<CENTRAL_LOCAL>/importado.json` roda
  `central importar "$CENTRAL_DADOS"` e grava a marca com o relatório e a data (falhou: sai com 1, o servidor não
  sobe); depois `exec /app/central`.
- `powershell -File servidor-rs/ferramentas/fumaca-imagem.ps1` constrói a imagem e confere, com a semente inventada
  do contrato e `tests/fixtures/central-minima.json` num volume temporário: a recusa sem config, a importação, o
  ajudante Node, tini e fuso, zumbis, a segunda subida sem importar, a importação quebrada e o `docker stop`.
  `-SemBuild` reaproveita a imagem já construída. Nada real e nada de rede além do localhost.
- O deploy (`node scripts/frente.mjs publicar`) sobe a pasta temporária do `git archive main` mais o `dist-fel` da
  pasta principal (`pastaDeDeploy`), com `railway up <pasta> --path-as-root --ci` (o `.railwayignore` libera o
  dist-fel). Cópias de conflito do OneDrive (`nome-<PC>[-n].ext`) ficam fora; os nomes dos PCs são o deste PC mais
  os de `CENTRAL_PCS_ONEDRIVE` (separados por vírgula, fora do repositório).
- `subir.sh` também exige `CENTRAL_LOCAL` e `CENTRAL_DADOS` (sem eles o banco ficaria fora do volume e cada deploy
  reimportaria os JSON antigos).

## Cópia diária do banco

- O servidor copia o SQLite com `VACUUM INTO` para `<CENTRAL_LOCAL>/copias-banco/central-AAAA-MM-DD.db` uma vez por
  dia, a partir das 03:00 da hora local do processo (na imagem, `TZ=America/Sao_Paulo`). Se a cópia do dia ainda não
  existe, também copia uns 2 minutos depois da subida (um deploy não faz perder a cópia do dia). A conferência roda a
  cada 10 minutos; com a cópia do dia já feita, não faz nada.
- A cópia vai primeiro para `central-AAAA-MM-DD.db.tmp` e só depois é renomeada: uma queda no meio nunca deixa
  arquivo pela metade com o nome final. Ficam as 7 cópias mais novas; só os arquivos `central-AAAA-MM-DD.db` entram
  no rodízio, o resto da pasta não é tocado.
- Sucesso (arquivo, bytes e ms) e falha vão ao log do servidor com a origem `copia-banco`. Falha não derruba o
  servidor; a conferência seguinte tenta de novo.
- Para restaurar: pare o serviço; mova `central.db`, `central.db-wal` e `central.db-shm` de lado, para
  `central-AAAA-MM-DD.db*` na mesma pasta (`CENTRAL_LOCAL`), como no rollback do `subir.sh`; copie a cópia escolhida de
  `copias-banco/` para `<CENTRAL_LOCAL>/central.db` e suba de novo. Apague `importado.json` só se quiser reimportar
  os JSON de `CENTRAL_DADOS` (a importação recusa banco com dados: reimportar é para um banco vazio, não para a cópia
  restaurada).
