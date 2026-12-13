#!/usr/bin/env bash
# Subida da Central na imagem (CMD do Dockerfile; o tini é o PID 1 e repassa o SIGTERM ao servidor).
# Na primeira subida num volume importa os JSON do Node (CENTRAL_DADOS) no SQLite e grava a marca
# <CENTRAL_LOCAL>/importado.json com o relatório e a data; nas seguintes só sobe. Importação que falha deixa o
# contêiner parado (sai com 1), nunca um banco vazio servindo a tela de login.
set -uo pipefail

# as três apontam para o volume: sem CENTRAL_LOCAL o banco ficaria na camada do contêiner (cada deploy perderia o que
# foi gravado e reimportaria os JSON antigos); sem CENTRAL_DADOS a importação leria /app/dados
for var in CENTRAL_CONFIG CENTRAL_LOCAL CENTRAL_DADOS; do
  if [ -z "${!var:-}" ]; then
    echo "$var é obrigatório na nuvem" >&2
    exit 1
  fi
done

LOCAL="$CENTRAL_LOCAL"
DADOS="$CENTRAL_DADOS"
MARCA="$LOCAL/importado.json"

if [ ! -e "$MARCA" ]; then
  echo "importando $DADOS no banco (primeira subida neste volume)"
  mkdir -p "$LOCAL" || exit 1
  erros="$(mktemp)" || exit 1
  relatorio="$(/app/central importar "$DADOS" 2>"$erros")"
  codigo=$?
  if [ "$codigo" -ne 0 ] || [ -z "$relatorio" ]; then
    # banco com dados e sem a marca (retentativa depois de um rollback, ou a marca não foi gravada): nunca
    # --substituir, que apagaria o que o Rust gravou; quem sobe move o banco de lado e tenta de novo
    if grep -q "O banco já tem dados" "$erros"; then
      banco="${CENTRAL_BANCO:-$LOCAL/central.db}"
      echo "o banco $banco já tem dados e falta a marca $MARCA: o servidor não sobe." >&2
      echo "Para recuperar: mova $banco, $banco-wal e $banco-shm para central-$(date -u +%Y-%m-%d).db* na mesma pasta (é a cópia do que o servidor gravou) e suba de novo; a importação refaz o banco a partir de $DADOS. Nunca use --substituir." >&2
    else
      cat "$erros" >&2
      echo "a importação falhou: o servidor não sobe" >&2
    fi
    rm -f "$erros"
    exit 1
  fi
  # os avisos do importar (JSON inválido ou fora do padrão, ignorados)
  cat "$erros" >&2
  rm -f "$erros"
  data="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if ! { printf '{"data":"%s","relatorio":%s}\n' "$data" "$relatorio" > "$MARCA.tmp" && mv "$MARCA.tmp" "$MARCA"; }; then
    echo "não gravou $MARCA: o servidor não sobe" >&2
    exit 1
  fi
  echo "importado: $relatorio"
fi

exec /app/central
