import os from "node:os"
import path from "node:path"
import { defineConfig } from "vitest/config"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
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
