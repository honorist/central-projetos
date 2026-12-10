// Leitura da lista clássica da ME2N com "Abrangência da lista" = ALLES (exportada "não convertida").
// Uma consulta com vários pedidos (seleção múltipla) traz, por item: valor, eliminação, as entradas de
// mercadoria (WE), as faturas (RE-L), o "a ser fornecido" e o registro de modificações com a remessa
// final (ELIKZ) e a fatura final (EREKZ). Substitui a ME23N item a item (06/11/2026: 114 pedidos em
// 37 s, contra ~1 min por pedido). Sem SAP aqui: só o texto. Mesmo formato de situacaoPedido.

import { numSap } from "./sap-motor.mjs"
import { situacaoPedido } from "./pedido-situacao.mjs"

const r2 = v => Math.round(v * 100) / 100
const semZeros = s => String(Number(s))
const NUM = String.raw`\d[\d.]*(?:,\d+)?-?`

/**
 * texto: a lista exportada. Devolve Map pedido -> { pedido, moeda, itens: [{ item, texto, eliminado,
 * quantidade, preco, por, valor, entregue, faturado, aSerFornecido, remessaFinal, faturaFinal, elikzMudou,
 * erekzMudou }] }. Lança erro se a lista não tiver a forma esperada (aí a coleta volta para a ME23N).
 */
export function pedidosDaListaMe2n(texto) {
  const pedidos = new Map()
  let ped = null, item = null, esperaDetalhe = false
  // registro de modificações, depois do histórico de cada item: "CabeçDoc. <chave>" (a chave nem sempre é
  // o número do pedido: 3699990003 vem com "00106201YB"), "Item 00001" e os campos com "Ant:"/"Nov:"
  let emLog = false, itemMod = null, campoMod = null
  for (const bruta of texto.replace(/^﻿/, "").split(/\r?\n/)) {
    const l = bruta.replace(/\|\s*$/, "")
    let m
    if ((m = /^\|(\d{10}) +\S+ +\S+ /.exec(l))) {
      ped = { pedido: m[1], moeda: undefined, itens: [] }
      if (pedidos.has(m[1])) ped = pedidos.get(m[1]); else pedidos.set(m[1], ped)
      // "|3600000001 ZPSK 90000      FORNECEDOR TESTE LTDA                G31 16.07.2024": código e nome do
      // fornecedor (07/12/2026: as partidas de realizado da S_ALR vêm sem fornecedor)
      const f = /^\|\d{10} +\S+ +(\S+) +(.+?)\s{2,}\S+ +\d{2}\.\d{2}\.\d{4}/.exec(l)
      if (f && /^\d+$/.test(f[1])) { ped.fornecedorCodigo ??= f[1]; ped.fornecedor ??= f[2].trim() }
      // data do pedido (10/12/2026: a aba Pedidos abertos mostra há quantos dias está aberto)
      const d = / (\d{2})\.(\d{2})\.(\d{4})\b/.exec(l)
      if (d) ped.data ??= `${d[3]}-${d[2]}-${d[1]}`
      item = null; esperaDetalhe = false; emLog = false; itemMod = null
      continue
    }
    if (!ped) continue
    // "| 00001                    Serviços SEDE EMPRESA   5120" ou "| 00001 54335943   ESTACAO ...   0012100" (com material)
    if ((m = /^\| (\d{5}) (.*)$/.exec(l))) {
      // o código do material vem logo depois do número do item; serviço não tem
      item = { item: semZeros(m[1]), material: /^\S/.test(m[2]) ? m[2].split(/\s+/)[0] : undefined, texto: m[2].trim().replace(/\s{2,}\S+$/, "").replace(/\s{2,}/g, " "), eliminado: false, entregue: 0, faturado: 0, we: 0, re: 0, remessaFinal: false, faturaFinal: false }
      ped.itens.push(item); esperaDetalhe = true; emLog = false; itemMod = null
      continue
    }
    if (esperaDetalhe && item) {
      // "|  L D P 4901    1,000  LE   23.685,60  BRL   1 LE": E (eliminação) na coluna 3
      m = new RegExp(String.raw`(${NUM})\s+(\S+)\s+(${NUM})\s+([A-Z]{3})\s+(${NUM})\s+(\S+)\s*$`).exec(l)
      if (!m) throw new Error(`ME2N: linha de item do pedido ${ped.pedido} item ${item.item} fora do formato: ${l.trim()}`)
      // L = eliminado, S = bloqueado (3699990004): a ME2N em grade dá o LOEKZ preenchido nos dois e a
      // coleta sempre tratou os dois como eliminado
      item.eliminado = /[A-Z]/.test(l[3] ?? "")
      item.quantidade = numSap(m[1]); item.preco = numSap(m[3]); item.por = numSap(m[5]) || 1
      item.valor = r2(item.quantidade * item.preco / item.por)
      ped.moeda ??= m[4]
      esperaDetalhe = false
      continue
    }
    // "a ser fornecido   0  PC   0,00  BRL": o valor é o número com centavos antes da moeda (a quantidade pode vir antes)
    if (item && (m = /^\|\s+a ser fornecido\b.*?(\d[\d.]*,\d{2}-?)\s+[A-Z]{3}\b/.exec(l))) { item.aSerFornecido = numSap(m[1]); continue }
    // histórico: só as linhas de documento (WE = entrada de mercadoria, RE-L = fatura), com o valor
    // o histórico vem na moeda interna (BRL): pedido em outra moeda não dá para comparar e vai à ME23N
    if (item && (m = new RegExp(String.raw`^\|(WE|RE-L)\s*\|\d+\|.*\|\s*(${NUM})\s+([A-Z]{3})`).exec(l))) {
      if (m[1] === "WE") item.we += numSap(m[2]); else item.re += numSap(m[2])
      if (m[3] !== ped.moeda) ped.outraMoeda = m[3]
      continue
    }
    if (/^\|CabeçDoc\. \S+/.test(l)) { emLog = true; itemMod = null; campoMod = null; continue }
    if (emLog && (m = /^\|Item +(\d{5})\s*$/.exec(l))) { itemMod = ped.itens.find(i => i.item === semZeros(m[1])) ?? item; campoMod = null; continue }
    // divisão de remessa e classificação contábil são outros objetos: ELIKZ/EREKZ não vêm neles
    if (emLog && /^\|(DivisRem|ClassCont)\./.test(l)) { itemMod = null; campoMod = null; continue }
    if (emLog && itemMod) {
      if ((m = /^\|([A-Z_]+) {2,}\S/.exec(l))) { campoMod = m[1]; continue }
      if ((m = /^\|Nov:(.*)$/.exec(l)) && (campoMod === "ELIKZ" || campoMod === "EREKZ")) {
        const marca = m[1].trim() === "X"
        if (campoMod === "ELIKZ") { itemMod.remessaFinal = marca; itemMod.elikzMudou = true } else { itemMod.faturaFinal = marca; itemMod.erekzMudou = true }
      }
    }
  }
  for (const p of pedidos.values()) for (const i of p.itens) {
    if (i.valor === undefined) throw new Error(`ME2N: item ${i.item} do pedido ${p.pedido} sem a linha de valor`)
    // o entregue como a ME23N conta (entregueDoHistorico): as entradas de mercadoria; sem nenhuma, o faturado
    i.entregue = r2(i.we || i.re); i.faturado = r2(i.re)
    // a remessa final marcada na própria entrada de mercadoria (o "remessa final" da MIGO numa entrega parcial)
    // não entra no registro de modificações: com entrada abaixo do valor e nada mais "a ser fornecido", está
    // marcada. Sem entrada nenhuma (mensalidade sem WE, 3599990001) "a ser fornecido" 0 não diz nada.
    // Material entregue por inteiro: o SAP marca a remessa final sozinho na entrada (3799990001 e 3799990002
    // na ME23N); serviço entregue por inteiro não (a ME23N mostra sem marca). Na entrega total não há sobra.
    if (!i.eliminado && i.we > 0 && i.aSerFornecido === 0 && (i.valor - i.entregue > 0.01 || i.material)) i.remessaFinal = true
    delete i.we; delete i.re
  }
  return pedidos
}

/** statusPedidos[pedido] (o formato de lerStatusPedido) a partir de um pedido da lista. */
export function statusDaLista(p, hojeISO = new Date().toISOString().slice(0, 10)) {
  // faturado (10/12/2026): fatura lançada no SAP; o pagamento em si fica na FBL1N (sem acesso)
  const itens = p.itens.map(i => ({ item: i.item, valor: i.valor, eliminado: i.eliminado, remessaFinal: i.remessaFinal, faturaFinal: i.faturaFinal, entregue: i.entregue, faturado: i.faturado ?? 0 }))
  return { pedido: p.pedido, moeda: p.moeda, ...(p.data ? { data: p.data } : {}), itens, ...situacaoPedido(itens), conferidoEm: hojeISO, fonte: "ME2N-ALLES" }
}
