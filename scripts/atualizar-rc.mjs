// Atualiza UMA RC dentro do snapshot do SAP (botão da linha da RC na Central),
// sem refazer a coleta inteira. Mantém o que não vier na entrada (PEP,
// descrição, US$) e recalcula "liberada desde a última coleta".
//
// Uso: node scripts/atualizar-rc.mjs <entrada.json>
// Entrada: { "rc": "10xxxxxxx", "itens": [ { "item": "1", "valor": "0,00", "statusMe5a": "A",
//   "liberadas": ["GE"], "pendentes": ["GC"], "aguardando": "GC com Fulano", "eliminada": false,
//   "pedido": "", "fornecedor": "" } ], "erro": "opcional: motivo se não conseguiu ler" }

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { criarArmazem } from "../server/armazem.mjs"
import { numeroBR } from "./gravar-snapshot.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const DADOS = process.env.CENTRAL_DADOS ?? path.resolve(AQUI, "..", "dados")

const lista = v => (Array.isArray(v) ? v.map(String).map(s => s.trim()).filter(Boolean) : v ? String(v).split(/[,;\s]+/).filter(Boolean) : [])

export function aplicar(snap, entrada, agora = new Date().toISOString()) {
  const rc = String(entrada.rc).trim()
  const existentes = snap.rcs.filter(r => r.rc === rc)
  if (entrada.erro) {
    for (const r of existentes) r.aguardando = `não verificado: ${entrada.erro}`
    return { snap, alteradas: 0 }
  }
  let alteradas = 0
  for (const it of entrada.itens ?? []) {
    // a Central guarda RC de vários itens numa linha só (sem item) ou por item
    const alvo = existentes.find(r => (r.item ?? "") === String(it.item ?? "")) ?? (existentes.length === 1 ? existentes[0] : undefined)
    const pendentes = it.pendentes === undefined ? alvo?.pendentes ?? [] : lista(it.pendentes)
    const novo = {
      ...(alvo ?? { rc, pep: entrada.pep, descricao: entrada.descricao }),
      ...(it.valor !== undefined && { valor: numeroBR(it.valor) }),
      ...(it.statusMe5a && { statusMe5a: it.statusMe5a }),
      ...(it.liberadas !== undefined && { liberadas: lista(it.liberadas) }),
      pendentes,
      ...(it.aguardando !== undefined && { aguardando: it.aguardando || undefined }),
      ...(it.eliminada !== undefined && { eliminada: !!it.eliminada }),
      ...(it.pedido && { pedido: String(it.pedido) }),
      ...(it.fornecedor && { fornecedor: it.fornecedor }),
      atualizadaEm: agora,
    }
    novo.liberadaDesdeOntem = (alvo?.pendentes?.length ?? 0) > 0 && pendentes.length === 0 && !novo.eliminada
    if (alvo) Object.assign(alvo, novo)
    else snap.rcs.push(novo)
    alteradas++
  }
  return { snap, alteradas }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const entrada = JSON.parse((await fs.readFile(process.argv[2], "utf8")).replace(/^﻿/, ""))
  const armazem = criarArmazem(DADOS)
  const snap = await armazem.snapshot("sap")
  if (!snap) throw new Error("Não há snapshot do SAP para atualizar. Rode a coleta do SAP primeiro.")
  const { alteradas } = aplicar(snap, entrada)
  await armazem.gravarSnapshot("sap", snap.data, snap)
  console.log(`RC ${entrada.rc}: ${entrada.erro ? `não verificada (${entrada.erro})` : `${alteradas} item(ns) atualizado(s)`} no SAP de ${snap.data}`)
}
