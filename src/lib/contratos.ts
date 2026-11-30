// Contrato acabando: saldo quase no fim, validade perto de vencer ou o ritmo de pedidos zerando o saldo
// antes da hora. A aba Contratos mostra no cartão; a Hoje lista os que pedem aditivo. Puro, para teste.

import type { SapContrato } from "./tipos"
import { previsaoEstouro, type PontoCurva } from "./sap-serie"
import { diasEntre, hojeISO } from "./vinculos"
import { dinheiroNaMoeda, textoUsd } from "./format"

/** Saldo abaixo disto (fração do valor): amarelo; a metade disto: vermelho. Validade a menos de X dias. */
export const LIMITES_CONTRATO = { saldoPct: 0.1, validadeDias: 60, validadeUrgente: 30, previsaoDias: 90 }

export interface AlertaContrato { nivel: "amarelo" | "vermelho"; motivos: string[] }

const isoDeBR = (s?: string) => (s && /^\d{2}\/\d{2}\/\d{4}$/.test(s) ? `${s.slice(6)}-${s.slice(3, 5)}-${s.slice(0, 2)}` : undefined)
const ddmmaaaa = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ")

/** O valor que vale para o contrato: o Val.fixado do SAP; senão o digitado; senão o limite da OS do Zeev. */
export const valorDoContrato = (c: SapContrato, digitado?: number) => c.valorFixado ?? digitado ?? c.limite

/**
 * emUsd (30/11/2026): na tela os valores saem em US$ pela PTAX do dia (usdBrl; sem ela, o R$ com "sem câmbio").
 * Sem emUsd o texto fica em R$, a moeda do contrato (é o que vai no rascunho do aditivo para o fornecedor).
 */
export function alertaContrato(c: SapContrato, { curva = [], digitado, hoje = hojeISO(), emUsd = false, usdBrl }: { curva?: PontoCurva[]; digitado?: number; hoje?: string; emUsd?: boolean; usdBrl?: number } = {}): AlertaContrato | null {
  const L = LIMITES_CONTRATO
  const dinheiro = (v: number) => (emUsd ? textoUsd(dinheiroNaMoeda(v, c.moeda ?? "BRL", usdBrl)) : brl(v))
  const motivos: string[] = []
  let vermelho = false
  const valor = valorDoContrato(c, digitado)
  if (valor !== undefined && valor > 0) {
    const saldo = valor - c.totalPedidos
    const pct = saldo / valor
    if (saldo < 0) { motivos.push(`Pedidos passaram do valor do contrato em ${dinheiro(-saldo)}`); vermelho = true }
    else if (pct <= L.saldoPct) { motivos.push(`Saldo de ${dinheiro(saldo)} (${Math.round(pct * 100)}% do contrato)`); vermelho ||= pct <= L.saldoPct / 2 }
  }
  const fim = isoDeBR(c.validadeFim)
  if (fim) {
    const dias = diasEntre(hoje, fim)
    if (dias < 0) { motivos.push(`Validade venceu em ${c.validadeFim}`); vermelho = true }
    else if (dias <= L.validadeDias) { motivos.push(`Validade vence em ${c.validadeFim} (${dias} dias)`); vermelho ||= dias <= L.validadeUrgente }
  }
  // no ritmo dos pedidos dos últimos 60 dias, quando o saldo zera
  const prev = previsaoEstouro(curva)
  if (prev?.data && !prev.jaEstourou && prev.emDias !== undefined) {
    const antesDoFim = fim && prev.data < fim
    if (prev.emDias <= L.previsaoDias || antesDoFim) motivos.push(`No ritmo dos pedidos, o saldo acaba por volta de ${ddmmaaaa(prev.data)}${antesDoFim ? " (antes do fim da validade)" : ""}`)
  }
  return motivos.length ? { nivel: vermelho ? "vermelho" : "amarelo", motivos } : null
}
