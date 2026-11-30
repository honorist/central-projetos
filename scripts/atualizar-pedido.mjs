// Atualiza a situação de UM pedido (aberto, concluído, encerrado com saldo) no snapshot do SAP
// (botão da linha do pedido na Central), sem refazer a coleta inteira, e recalcula o saldo do
// contrato do pedido (a sobra de pedido encerrado volta ao contrato).
//
// Uso: node scripts/atualizar-pedido.mjs <entrada.json>
// Entrada: a saída de "sap-coletar.mjs <arq> --pedido N": { pedido, moeda, itens: [{ item, valor,
//   eliminado, remessaFinal, faturaFinal, entregue }], situacao, sobra, conferidoEm }

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { criarArmazem } from "../server/armazem.mjs"
import { recalcularContrato } from "./pedido-situacao.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const DADOS = process.env.CENTRAL_DADOS ?? path.resolve(AQUI, "..", "dados")

export function aplicarPedido(snap, st) {
  snap.statusPedidos = { ...(snap.statusPedidos ?? {}), [st.pedido]: st }
  if (snap.contratos) snap.contratos = snap.contratos.map(c => (c.itens.some(i => i.pedido === st.pedido) ? recalcularContrato(c, snap.statusPedidos) : c))
  return snap
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const st = JSON.parse((await fs.readFile(process.argv[2], "utf8")).replace(/^﻿/, ""))
  const armazem = criarArmazem(DADOS)
  const snap = await armazem.snapshot("sap")
  if (!snap) throw new Error("Não há snapshot do SAP para atualizar. Rode a coleta do SAP primeiro.")
  aplicarPedido(snap, st)
  await armazem.gravarSnapshot("sap", snap.data, snap)
  console.log(`Pedido ${st.pedido}: ${st.situacao}${st.sobra ? ` (sobra de ${st.sobra.toLocaleString("pt-BR")} ${st.moeda ?? ""} devolvida ao contrato)` : ""} no SAP de ${snap.data}`)
}
