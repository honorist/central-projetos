// O SAP no tempo (um ponto por coleta): curva de real + compromisso do projeto, RC parada
// na liberação (há quantos dias com o mesmo liberador) e previsão de quando o saldo zera.

import type { DiaSap, Projeto } from "./tipos"
import { diasEntre, normalizarPep, pepPertence, raizesDoProjeto, rcAberta } from "./vinculos"

export interface PontoCurva { data: string; budget: number; real: number; compromisso: number; saldo: number; cambio?: number }

/** Um ponto por dia, com a mesma regra do financeiroDoProjeto (linha do PEP pai, se vier; filho debaixo do pai não soma de novo). */
export function curvaDoProjeto(serie: DiaSap[], p: Projeto): PontoCurva[] {
  const raizes = raizesDoProjeto(p)
  return serie.map(d => {
    const peps = d.peps.filter(x => pepPertence(x.pep, p))
    const topo = peps.filter(x => raizes.includes(normalizarPep(x.pep)))
    const base = topo.length ? topo : peps
    const budget = p.budget ?? base.reduce((s, x) => s + (x.budget ?? 0), 0)
    const real = base.reduce((s, x) => s + (x.real ?? 0), 0)
    const compromisso = base.reduce((s, x) => s + (x.compromisso ?? 0), 0)
    return { data: d.data, budget, real, compromisso, saldo: budget - real - compromisso, cambio: d.cambio?.usdBrl }
  }).filter(x => x.real || x.compromisso || x.budget)
}

/**
 * A curva para o gráfico em US$ (30/11/2026): carteira ou contrato em R$ converte cada ponto pela PTAX
 * daquela coleta (sem ela, a do dia). Se faltar câmbio em algum ponto, a curva fica em R$ (emUsd false),
 * sem inventar taxa. Em US$ (ou sem moeda, a carteira do SAP) fica como está.
 */
export function curvaEmUsd(curva: PontoCurva[], moeda: string | undefined, cambioAtual?: number): { pontos: PontoCurva[]; emUsd: boolean } {
  if (moeda !== "BRL") return { pontos: curva, emUsd: true }
  const taxa = (c: PontoCurva) => (c.cambio && c.cambio > 0 ? c.cambio : cambioAtual && cambioAtual > 0 ? cambioAtual : undefined)
  if (!curva.every(c => taxa(c))) return { pontos: curva, emUsd: false }
  return {
    pontos: curva.map(c => {
      const t = taxa(c)!
      return { ...c, budget: c.budget / t, real: c.real / t, compromisso: c.compromisso / t, saldo: c.saldo / t, cambio: t }
    }),
    emUsd: true,
  }
}

/**
 * A curva de medição do contrato, um ponto por coleta, no mesmo formato da curva do projeto (então o
 * previsaoEstouro serve igual): budget = valor do contrato, real = medido, compromisso = falta medir.
 * Dias sem valor do contrato usam o valor mais recente conhecido (o Val.fixado só passou a vir em 28/10/2026).
 */
export function curvaDoContrato(serie: DiaSap[], contrato: string, valorAtual?: number): PontoCurva[] {
  return serie.flatMap(d => {
    const c = d.contratos?.find(x => x.contrato === contrato)
    if (!c || !(c.totalPedidos > 0 || c.aFornecer > 0)) return []
    const budget = valorAtual ?? c.valor ?? 0
    const real = Math.round((c.totalPedidos - c.aFornecer) * 100) / 100
    return [{ data: d.data, budget, real, compromisso: c.aFornecer, saldo: budget - c.totalPedidos, cambio: d.cambio?.usdBrl }]
  })
}

/**
 * Quando o saldo zera no ritmo atual: inclinação de (real + compromisso) nos últimos 60 dias.
 * Sem ritmo (parado ou caindo) ou com menos de 2 pontos, não há previsão.
 */
export function previsaoEstouro(curva: PontoCurva[], janelaDias = 60) {
  if (curva.length < 2) return null
  const ultimo = curva.at(-1)!
  const inicio = curva.find(c => diasEntre(c.data, ultimo.data) <= janelaDias) ?? curva[0]
  const dias = diasEntre(inicio.data, ultimo.data)
  if (dias <= 0) return null
  const porDia = ((ultimo.real + ultimo.compromisso) - (inicio.real + inicio.compromisso)) / dias
  if (ultimo.saldo <= 0) return { porDia, data: ultimo.data as string | null, jaEstourou: true }
  if (porDia <= 0) return { porDia, data: null as string | null, jaEstourou: false }
  const emDias = Math.ceil(ultimo.saldo / porDia)
  // ritmo quase zero dá uma data de milênios à frente (e o toISOString quebra): é o mesmo que sem previsão
  if (!Number.isFinite(emDias) || emDias > 36500) return { porDia, data: null as string | null, jaEstourou: false }
  const data = new Date(Date.parse(ultimo.data) + emDias * 86400000).toISOString().slice(0, 10)
  return { porDia, data: data as string | null, jaEstourou: false, emDias }
}

export interface RcParada { rc: string; item?: string; pep?: string; descricao?: string; com: string; desde: string; dias: number; valorUsd?: number }

/**
 * RC aberta e com liberação pendente: há quantos dias seguidos (nas coletas) está com o mesmo
 * liberador. "com" é o "aguardando" do SAP (ex.: "GE com Fulano") ou as etapas pendentes.
 */
export function rcsParadas(serie: DiaSap[], hoje: string): RcParada[] {
  const ultimo = serie.at(-1)
  if (!ultimo) return []
  const quem = (r: DiaSap["rcs"][number]) => r.aguardando || (r.pendentes?.length ? r.pendentes.join(", ") : "")
  const chave = (r: DiaSap["rcs"][number]) => `${r.rc}|${r.item ?? ""}`
  return ultimo.rcs
    .filter(r => rcAberta({ ...r, valor: 0 }) && quem(r))
    .map(r => {
      let desde = ultimo.data
      for (let i = serie.length - 2; i >= 0; i--) {
        const antes = serie[i].rcs.find(x => chave(x) === chave(r))
        if (!antes || quem(antes) !== quem(r)) break
        desde = serie[i].data
      }
      return { rc: r.rc, item: r.item, pep: r.pep, descricao: r.descricao, com: quem(r), desde, dias: diasEntre(desde, hoje), valorUsd: r.valorUsd }
    })
    .sort((a, b) => b.dias - a.dias)
}

/** RCs paradas somadas por liberador: quem segura mais e há quanto tempo. */
export function paradasPorLiberador(paradas: RcParada[]) {
  const m = new Map<string, { com: string; rcs: number; maxDias: number; valorUsd: number }>()
  for (const p of paradas) {
    const nome = p.com.replace(/^(GE|GC|GT|DC)\s+com\s+/i, "") || p.com
    const g = m.get(nome) ?? { com: nome, rcs: 0, maxDias: 0, valorUsd: 0 }
    g.rcs++
    g.maxDias = Math.max(g.maxDias, p.dias)
    g.valorUsd += p.valorUsd ?? 0
    m.set(nome, g)
  }
  return [...m.values()].sort((a, b) => b.maxDias - a.maxDias || b.rcs - a.rcs)
}
