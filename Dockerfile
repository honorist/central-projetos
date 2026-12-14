# Imagem da Central na nuvem: servidor em Rust, ajudantes e coletores em Node 24, tini no PID 1, fuso de São Paulo
# e Chromium para os coletores. Dados, config e local ficam no volume (CENTRAL_DADOS, CENTRAL_CONFIG, CENTRAL_LOCAL).

# 1. o servidor Rust (release); dois jobs para caber na memória da máquina que constrói
FROM rust:1-bookworm AS rust
ENV CARGO_BUILD_JOBS=2
WORKDIR /build/servidor-rs
# as dependências primeiro, numa camada própria: mexer só no código não recompila tudo
COPY servidor-rs/Cargo.toml servidor-rs/Cargo.lock ./
RUN mkdir src && echo "fn main() {}" > src/main.rs && cargo build --release --locked && rm -rf src
COPY servidor-rs/src ./src
COPY servidor-rs/ajudante ./ajudante
RUN touch src/main.rs && cargo build --release --locked

# 2. o front (dist) e o node_modules que server/ e os ajudantes importam
FROM node:24-bookworm AS front
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# 3. execução
FROM node:24-bookworm-slim
# LibreOffice (só o Impress, sem interface gráfica) e o pdftoppm: a prévia do Report em imagem na nuvem. Fontes:
# Carlito tem as medidas da Calibri (a fonte do Report), DejaVu cobre o resto. Chromium: Rainbow e a renovação da
# Cloudflare das demandas.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini tzdata chromium ca-certificates \
    libreoffice-impress-nogui poppler-utils fonts-crosextra-carlito fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/*
# sem tzdata e TZ o chrono::Local cai em UTC calado e a agenda roda 3 h fora
ENV TZ=America/Sao_Paulo CENTRAL_CHROMIUM=/usr/bin/chromium CENTRAL_DIST=/app/dist CENTRAL_FEL_DIST=/app/dist-fel
# a raiz do app: server/, scripts/, src/regras e servidor-rs/ajudante vêm do repositório (dist-fel entra se existir)
WORKDIR /app
COPY . .
COPY --from=front /app/node_modules ./node_modules
COPY --from=front /app/dist ./dist
COPY --from=rust /build/servidor-rs/target/release/central ./central
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["bash", "/app/servidor-rs/ferramentas/subir.sh"]
