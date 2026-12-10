// Valor do pedido x valor da RC (10/12/2026, pedido do usuário): quando a RC vira pedido, o valor que vale é o
// do pedido (pode sair diferente da RC). A coleta lê o pedido na ME2N e aqui se compara com as RCs dele.

import type { StatusPedido } from "./tipos"

export interface ValorComparado {
  pedido: { valor: number; moeda?: string }
  rc: { valor: number; moeda?: string }
  /** pedido - RC, só quando as moedas batem */
  diferenca?: number
  /** diferença / valor da RC */
  pct?: number
}

const r2 = (n: number) => Math.round(n * 100) / 100

/** Soma dos itens não eliminados do pedido; sem itens lidos, undefined. */
export function valorDoPedido(st?: StatusPedido): { valor: number; moeda?: string } | undefined {
  const itens = (st?.itens ?? []).filter(i => !i.eliminado)
  if (!itens.length) return undefined
  return { valor: r2(itens.reduce((s, i) => s + (i.valor ?? 0), 0)), moeda: st?.moeda }
}

/** Compara o pedido com a soma das RCs dele (as RCs que têm valor). */
export function compararRcPedido(rcs: { valor?: number; moeda?: string }[], st?: StatusPedido): ValorComparado | undefined {
  const pedido = valorDoPedido(st)
  const comValor = rcs.filter(r => r.valor !== undefined)
  if (!pedido || !comValor.length) return undefined
  const moedaRc = comValor[0].moeda
  const rc = { valor: r2(comValor.reduce((s, r) => s + (r.valor ?? 0), 0)), moeda: moedaRc }
  const mesmaMoeda = comValor.every(r => (r.moeda ?? "BRL") === (moedaRc ?? "BRL")) && (moedaRc ?? "BRL") === (pedido.moeda ?? "BRL")
  if (!mesmaMoeda) return { pedido, rc }
  const diferenca = r2(pedido.valor - rc.valor)
  return { pedido, rc, diferenca, ...(rc.valor ? { pct: diferenca / rc.valor } : {}) }
}

/** Diferença que vale mostrar: mais de 1 unidade da moeda. */
export const valorMudou = (c?: ValorComparado) => !!c && c.diferenca !== undefined && Math.abs(c.diferenca) >= 1
