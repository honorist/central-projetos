// Grava o resultado de uma consulta única do Rainbow (tela Terceiros, 07/12/2026): um contrato ou uma pessoa,
// fora do snapshot dos contratos acompanhados. Fica em dados/rainbow-consultas.json, as últimas MAX_CONSULTAS.
// O CPF nunca é gravado: a busca por CPF aparece mascarada ("CPF ***.***.***-12").
//
// Uso: node scripts/rainbow-consulta-gravar.mjs <saida-do-coletor.json> <pedido.json>

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { gravarAtomico } from "../server/armazem.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const DADOS = process.env.CENTRAL_DADOS ?? path.resolve(AQUI, "..", "dados")
export const ARQ_CONSULTAS = () => path.join(DADOS, "rainbow-consultas.json")
export const MAX_CONSULTAS = 20

const digitos = v => String(v ?? "").replace(/\D/g, "")
export const ehCpfBusca = v => digitos(v).length === 11 && !/[a-z]/i.test(String(v ?? ""))

/** O que a tela mostra como "o que foi buscado": contrato, nome ou o CPF mascarado. Exportado para teste. */
export function rotuloDaBusca(tipo, valor) {
  if (tipo === "contrato") return `Contrato ${digitos(valor)}`
  if (ehCpfBusca(valor)) return `CPF ***.***.***-${digitos(valor).slice(-2)}`
  return String(valor ?? "").trim().slice(0, 80)
}

/** Lista nova: a consulta no topo (substitui a de mesmo id), no máximo MAX_CONSULTAS. Exportado para teste. */
export function juntarConsulta(lista, consulta, max = MAX_CONSULTAS) {
  return [consulta, ...(Array.isArray(lista) ? lista : []).filter(c => c.id !== consulta.id)].slice(0, max)
}

/** Tira qualquer sequência de 11 dígitos (CPF) de um texto: alerta de erro pode repetir a busca. Exportado para teste. */
export const semCpf = t => String(t ?? "").replace(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/g, "***")

export async function lerConsultas(arq = ARQ_CONSULTAS()) {
  try { const l = JSON.parse(await fs.readFile(arq, "utf8")); return Array.isArray(l) ? l : [] } catch { return [] }
}

async function main([saida, pedidoArq]) {
  const pedido = JSON.parse(await fs.readFile(pedidoArq, "utf8"))
  const { consulta } = JSON.parse((await fs.readFile(saida, "utf8")).replace(/^﻿/, ""))
  if (!consulta || consulta.id !== pedido.id) throw new Error("a saída do coletor não é desta consulta")
  const item = {
    id: pedido.id, tipo: pedido.tipo, busca: rotuloDaBusca(pedido.tipo, pedido.valor), feitaEm: new Date().toISOString(),
    ...(consulta.contratos ? { contratos: consulta.contratos } : {}),
    ...(consulta.pessoas ? { pessoas: consulta.pessoas } : {}),
    ...(consulta.alertas?.length ? { alertas: consulta.alertas.map(semCpf) } : {}),
  }
  await gravarAtomico(ARQ_CONSULTAS(), juntarConsulta(await lerConsultas(), item))
  await fs.rm(pedidoArq, { force: true })
  const n = item.pessoas ? `${item.pessoas.length} pessoa(s)` : `${item.contratos?.length ?? 0} contrato(s)`
  console.log(`Rainbow: consulta gravada (${item.busca}): ${n}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(e => { console.log(`ALERTA: ${e.message}`); process.exit(1) })
}
