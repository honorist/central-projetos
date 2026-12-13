// Configuração do vitest só da suíte de contrato (vite.config.ts não inclui contrato/).
// Mesmo ambiente dos testes do servidor: logs numa pasta temporária e a configuração de exemplo (valores inventados).
import os from "node:os"
import path from "node:path"
import { defineConfig } from "vitest/config"

const RAIZ = path.resolve(import.meta.dirname, "..")

export default defineConfig({
  root: RAIZ,
  test: {
    environment: "node",
    env: {
      CENTRAL_LOGS: path.join(os.tmpdir(), "central-testes-logs"),
      CENTRAL_CONFIG: path.resolve(RAIZ, "config", "central.exemplo.json"),
    },
    include: ["contrato/**/*.test.mjs"],
    // Estabilidade sob carga: cada arquivo sobe um servidor Node, então limita a 4 em paralelo e dá folga de tempo.
    testTimeout: 120000,
    hookTimeout: 120000,
    maxWorkers: 4,
    minWorkers: 1,
  },
})
