// Carga em lote de projetos, notas e tarefas (usado na migração do Notion).
// Idempotente: projeto com a mesma `chave` (ex.: URL do Notion) não é
// duplicado, só atualizado; notas e tarefas usam `chave` própria.
//
// Uso: node scripts/importar.mjs <arquivo.json> [--simular]
// Formato:
//   { "projetos": [ { "chave": "...", "nome": "...", ...campos do projeto } ],
//     "notas":    [ { "chave": "...", "projetoChave": "...", "titulo": "...", "data": "AAAA-MM-DD", "texto": "..." } ],
//     "tarefas":  [ { "chave": "...", "projetoChave": "...", "titulo": "...", "status": "A fazer" } ] }

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { criarArmazem } from "../server/armazem.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const DADOS = process.env.CENTRAL_DADOS ?? path.resolve(AQUI, "..", "dados")

export async function importar(armazem, entrada, simular = false) {
  const relatorio = { criados: 0, atualizados: 0 }
  const idPorChave = new Map()

  async function aplicar(colecao, itens, montar) {
    const { registros } = await armazem.listar(colecao)
    const porChave = new Map(registros.filter(r => r.chaveImportacao).map(r => [r.chaveImportacao, r]))
    for (const item of itens ?? []) {
      const { chave, projetoChave, ...resto } = item
      const dados = { ...montar(resto, projetoChave), chaveImportacao: chave }
      const atual = chave ? porChave.get(chave) : undefined
      if (simular) {
        relatorio[atual ? "atualizados" : "criados"]++
        if (colecao === "projetos") idPorChave.set(chave, atual?.id ?? `p_simulado${idPorChave.size}`)
        continue
      }
      const salvo = await armazem.salvar(colecao, atual ? { ...atual, ...dados } : dados)
      relatorio[atual ? "atualizados" : "criados"]++
      if (colecao === "projetos") idPorChave.set(chave, salvo.id)
    }
  }

  const vinculo = chave => {
    if (!chave) return undefined
    const id = idPorChave.get(chave)
    if (!id) throw new Error(`projetoChave sem projeto correspondente: ${chave}`)
    return id
  }

  await aplicar("projetos", entrada.projetos, d => d)
  await aplicar("notas", entrada.notas, (d, pc) => ({ tipo: "Nota", ...d, projetoId: vinculo(pc) }))
  await aplicar("tarefas", entrada.tarefas, (d, pc) => ({ status: "A fazer", origem: "manual", ...d, projetoId: vinculo(pc) }))
  return relatorio
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [arquivo, ...flags] = process.argv.slice(2)
  const entrada = JSON.parse((await fs.readFile(arquivo, "utf8")).replace(/^﻿/, ""))
  const r = await importar(criarArmazem(DADOS), entrada, flags.includes("--simular"))
  console.log(`${flags.includes("--simular") ? "[simulação] " : ""}${r.criados} criados, ${r.atualizados} atualizados em ${DADOS}`)
}
