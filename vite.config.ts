import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { defineConfig } from "vitest/config"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

// versão do package.json no canto de cima (ao lado do nome): sobe a cada atualização (02/12/2026)
const VERSAO = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "package.json"), "utf8")).version

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __VERSAO__: JSON.stringify(VERSAO) },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  // duas entradas: o app da Central e a página pública de orientação (/orientacoes/<slug>, sem login), que
  // compila só o que ela importa (página, formulário de visita e o CSS), nunca o app
  build: {
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, "index.html"),
        orientacoes: path.resolve(import.meta.dirname, "orientacoes.html"),
      },
    },
  },
  server: {
    port: 5310,
    proxy: { "/api": "http://127.0.0.1:4310" },
  },
  test: {
    environment: "node",
    // o log dos testes vai para uma pasta temporária: o teste do teto de disco (armazem) não pode escrever "disco lento" no log real
    // e a configuração é a de exemplo (valores inventados), nunca a real de config/central.json
    env: { CENTRAL_LOGS: path.join(os.tmpdir(), "central-testes-logs"), CENTRAL_CONFIG: path.resolve(import.meta.dirname, "config", "central.exemplo.json") },
    setupFiles: ["./vitest.setup.mjs"],
    include: ["src/**/*.test.ts", "server/**/*.test.mjs", "scripts/**/*.test.mjs", "status-app/**/*.test.mjs"],
  },
})
