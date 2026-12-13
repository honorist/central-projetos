# Imagem do contrato em Linux: Node 24 mais Rust estável (perfil mínimo , clippy e rustfmt).
FROM node:24-bookworm
ENV RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo PATH=/usr/local/cargo/bin:$PATH
RUN curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable \
 && rustup component add clippy rustfmt \
 && chmod -R a+rwX /usr/local/rustup /usr/local/cargo
