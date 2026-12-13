#!/bin/bash
# Roda dentro do conteiner. /host e o projeto (somente leitura); /repo e uma copia local ao conteiner.
set -e
tar -C /host --exclude=./node_modules --exclude=./servidor-rs/target --exclude=./.git --exclude=./dist \
  -cf - . | tar -C /repo -xf -
cd /repo
h=$(sha256sum package-lock.json | cut -d' ' -f1)
if [ "$(cat node_modules/.lock-hash 2>/dev/null)" != "$h" ]; then
  npm ci --no-audit --no-fund
  echo "$h" > node_modules/.lock-hash
fi
if [ "$CENTRAL_SERVIDOR" = "rust" ]; then
  if [ ! -f servidor-rs/Cargo.toml ]; then echo "servidor-rs/Cargo.toml nao existe"; exit 1; fi
  (cd servidor-rs && cargo build --release)
fi
npm run contrato -- "$@"
