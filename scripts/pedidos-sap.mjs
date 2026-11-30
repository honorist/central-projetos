// Lê os CSVs de partidas individuais que o MCP do SAP salva em Exports (ao lado da pasta mcps.sap)
// (sap_carteira_pep com detalhe=true) e agrupa por pedido, em US$ e R$.
// Também devolve o valor em US$ das RCs que aparecem no compromisso (ReqC).
//
// Uso: node scripts/pedidos-sap.mjs <pep> [<pep> ...]   (imprime JSON)
// Para cada PEP usa o CSV mais recente NÃO vazio de real e de compromisso.

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { numeroBR } from "./gravar-snapshot.mjs"
import { obterConfig } from "../server/config.mjs"

const EXPORTS = process.env.SAP_EXPORTS ?? path.resolve(obterConfig().mcps.sap, "..", "Exports")

/** CSV do SAP: ";" com BOM, sem aspas. Devolve linhas como objetos pelo cabeçalho. */
export function lerCsv(texto) {
  const linhas = texto.replace(/^﻿/, "").split(/\r?\n/).filter(l => l.trim())
  if (!linhas.length) return []
  const cab = linhas[0].split(";")
  return linhas.slice(1).map(l => {
    const cols = l.split(";")
    const o = {}
    cab.forEach((c, i) => {
      // cabeçalhos repetidos (ex.: "Denom.") ficam com sufixo
      const chave = o[c] !== undefined ? `${c}#${i}` : c
      o[chave] = cols[i] ?? ""
    })
    return o
  })
}

async function maisRecente(pep, tipo) {
  const nomes = (await fs.readdir(EXPORTS).catch(() => []))
    .filter(n => n.startsWith(`PEP-${pep}-${tipo}-`) && n.endsWith(".csv"))
    .sort()
    .reverse()
  for (const n of nomes) {
    const texto = await fs.readFile(path.join(EXPORTS, n), "utf8")
    const linhas = lerCsv(texto)
    if (linhas.length) return { arquivo: n, linhas }
  }
  return null
}

const n = v => (v ? numeroBR(v) : 0)

export function agrupar(pep, real, compromisso) {
  const pedidos = new Map()
  const rcsUsd = {}
  const pegar = id => {
    if (!pedidos.has(id)) pedidos.set(id, { pedido: id, pep, realUsd: 0, realBrl: 0, compromissoUsd: 0, compromissoBrl: 0 })
    return pedidos.get(id)
  }
  for (const l of real ?? []) {
    const id = l["Doc.compras"]?.trim()
    if (!id) continue
    const pd = pegar(id)
    // Valor/Moeda obj = BRL; Val/MoeACC = USD. O layout novo traz MdObj/MdACC
    // dizendo a moeda; o antigo não traz e é sempre BRL/USD.
    const brl = (l["MdObj"] ?? "BRL") === "BRL" ? n(l["Valor/Moeda obj"]) : 0
    const usd = (l["MdACC"] ?? "USD") === "USD" ? n(l["Val/MoeACC"]) : 0
    pd.realBrl += brl
    pd.realUsd += usd
    const texto = [l["Texto do pedido"], l["Denominação"]].find(t => t && !t.startsWith("@"))
    if (texto) pd.descricao ??= texto
    const contra = l["Denomin.da conta de contrapartida"]
    if (contra && !/^Trans/i.test(contra)) pd.fornecedor ??= contra
    if (l["Nome"]) pd.fornecedor ??= l["Nome"]
  }
  for (const l of compromisso ?? []) {
    const id = l["Nº doc.ref"]?.trim()
    if (!id) continue
    const usd = l["MdRel"] === "USD" ? n(l["Valor/MR"]) : 0
    const brl = l["MdObj"] === "BRL" ? n(l["Valor/MObj"]) : 0
    if (l["Tp.ref."] === "ReqC") {
      rcsUsd[id] = (rcsUsd[id] ?? 0) + usd
      continue
    }
    const pd = pegar(id)
    pd.compromissoUsd += usd
    pd.compromissoBrl += brl
    pd.descricao ??= l["Denominação"]
    if (!pd.fornecedor && l["Fornecedor"]) pd.fornecedorCodigo = l["Fornecedor"]
  }
  const arred = x => Math.round(x * 100) / 100
  return {
    pedidos: [...pedidos.values()].map(pd => ({
      ...pd,
      realUsd: arred(pd.realUsd), realBrl: arred(pd.realBrl),
      compromissoUsd: arred(pd.compromissoUsd), compromissoBrl: arred(pd.compromissoBrl),
      fornecedor: pd.fornecedor ?? (pd.fornecedorCodigo ? `fornecedor ${pd.fornecedorCodigo}` : undefined),
    })),
    rcsUsd: Object.fromEntries(Object.entries(rcsUsd).map(([k, v]) => [k, arred(v)])),
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const saida = { pedidos: [], rcsUsd: {}, fontes: [] }
  for (const pep of process.argv.slice(2)) {
    const real = await maisRecente(pep, "real")
    const compr = await maisRecente(pep, "compromisso")
    const r = agrupar(pep, real?.linhas, compr?.linhas)
    saida.pedidos.push(...r.pedidos)
    Object.assign(saida.rcsUsd, r.rcsUsd)
    saida.fontes.push({ pep, real: real?.arquivo ?? null, compromisso: compr?.arquivo ?? null })
  }
  console.log(JSON.stringify(saida, null, 2))
}
