// Físico x financeiro (29/11/2026, decisões do usuário): os dois lado a lado. Realizado % e
// (Realizado + Compromissado) % do Orçamento, cada um contra o % físico realizado do cronograma; alerta a
// partir de 10 pontos de diferença, para mais ou para menos, em cada barra.

import type { AvancoFisico } from "./tipos"

export const LIMITE_ALERTA_PONTOS = 10

export type FisicoFinanceiro =
  | { estado: "ok"; fisicoPct: number; realizadoPct: number; comprometidoPct: number; alertaRealizado: boolean; alertaComprometido: boolean }
  | { estado: "sem-orcamento" | "sem-cronograma" }

const r1 = (v: number) => Math.round(v * 10) / 10

export function fisicoFinanceiro(fisico: AvancoFisico | null, fin: { orcamento: number; realizado: number; compromisso: number }): FisicoFinanceiro {
  if (!fisico || "erro" in fisico || fisico.realizado === undefined) return { estado: "sem-cronograma" }
  if (!(fin.orcamento > 0)) return { estado: "sem-orcamento" }
  const fisicoPct = fisico.realizado
  const realizadoPct = r1((fin.realizado / fin.orcamento) * 100)
  const comprometidoPct = r1(((fin.realizado + fin.compromisso) / fin.orcamento) * 100)
  return {
    estado: "ok", fisicoPct, realizadoPct, comprometidoPct,
    alertaRealizado: Math.abs(realizadoPct - fisicoPct) >= LIMITE_ALERTA_PONTOS,
    alertaComprometido: Math.abs(comprometidoPct - fisicoPct) >= LIMITE_ALERTA_PONTOS,
  }
}
