// Registro do que a Central faz fora dela (status no portal dos Alocados, rascunho no
// Outlook) e nas senhas: um JSON por linha, um arquivo por mês, em dados/auditoria.

import fs from "node:fs/promises"
import path from "node:path"
import { usuarioAtual } from "./acesso-contexto.mjs"

export function criarAuditoria(dados) {
  const dir = path.join(dados, "auditoria")
  return {
    async registrar(acao, detalhe = {}) {
      const agora = new Date()
      // quem fez: o usuário do pedido em andamento (lido antes do primeiro await); fora de pedido fica sem
      const por = usuarioAtual()?.email
      await fs.mkdir(dir, { recursive: true })
      await fs.appendFile(path.join(dir, `${agora.toISOString().slice(0, 7)}.jsonl`), JSON.stringify({ quando: agora.toISOString(), acao, ...detalhe, por }) + "\n", "utf8")
    },
    /** Os mais recentes primeiro, dos últimos meses. */
    async listar(limite = 200) {
      let nomes = []
      try { nomes = (await fs.readdir(dir)).filter(n => n.endsWith(".jsonl")).sort().reverse() } catch { return [] }
      const out = []
      for (const n of nomes) {
        const linhas = (await fs.readFile(path.join(dir, n), "utf8")).split("\n").filter(Boolean).reverse()
        for (const l of linhas) {
          try { out.push(JSON.parse(l)) } catch { /* linha quebrada */ }
          if (out.length >= limite) return out
        }
      }
      return out
    },
  }
}
