// Primeira coisa que o servidor faz: lê a configuração (config/central.json) uma vez. Fica num módulo à
// parte e é importado antes dos outros para que nenhum módulo leia a configuração antes desta conferência.
// Sem o arquivo, JSON quebrado ou campo faltando: mostra a mensagem clara (o vigia grava o que sai no
// stderr), registra no log persistente e sai com código 1, nunca com a pilha crua.

import { definirConfig, lerConfig } from "./config.mjs"
import { logar } from "./log.mjs"

try {
  definirConfig(lerConfig())
} catch (e) {
  logar("fatal", "servidor", e.message)
  console.error(e.message)
  process.exit(1)
}
