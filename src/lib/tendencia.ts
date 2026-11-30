// Tendência de 8 semanas na Hoje (29/11/2026): documentos parados (série do servidor), RCs abertas e
// Realizado + Compromissado da carteira (da série do SAP), um ponto por semana, só projetos ativos.
// Cada ponto traz o detalhe por projeto (o que aparece ao passar o mouse na barra), do maior para o menor.

import type { DiaSap, Projeto, SapRc } from "./tipos"
import { curvaDoProjeto } from "./sap-serie"
import { emUsd } from "./format"
import { projetoAtivo } from "./projetoAtivo"
import { pepPertence, rcAberta } from "./vinculos"

/** Uma linha do resumo da barra: o projeto, o total dele e as partes (etapas, liberação/pedido, Realizado/Compromissado). */
export interface DetalheTendencia { rotulo: string; valor: number; itens?: string[]; partes?: { rotulo: string; valor: number }[] }
/** pilha = as 2 ou 3 partes da barra, sempre na mesma ordem (a 1ª embaixo), uma cor cada */
export interface PontoTendencia { data: string; valor: number; pilha?: { rotulo: string; valor: number }[]; detalhe?: DetalheTendencia[] }

/** Um ponto por semana, voltando 7 dias de cada vez a partir de hoje: o mais recente até cada data, sem repetir. */
export function porSemana<T extends { data: string }>(pontos: T[], semanas: number, hoje: string): T[] {
  const ordem = [...pontos].sort((a, b) => a.data.localeCompare(b.data))
  const out: T[] = []
  for (let i = semanas - 1; i >= 0; i--) {
    const alvo = new Date(Date.parse(hoje) - i * 7 * 86400000).toISOString().slice(0, 10)
    const p = ordem.filter(x => x.data <= alvo).at(-1)
    if (p && !out.includes(p)) out.push(p)
  }
  return out
}

const maiorPrimeiro = (d: DetalheTendencia[]) => d.filter(x => x.valor).sort((a, b) => b.valor - a.valor || a.rotulo.localeCompare(b.rotulo, "pt-BR"))

/** RCs abertas (sem pedido, não eliminadas) dos projetos ativos, por dia; detalhe = por projeto, com os números das RCs. */
export function serieRcsAbertas(serie: DiaSap[], projetos: Projeto[]): PontoTendencia[] {
  const ativos = projetos.filter(projetoAtivo)
  return serie.map(d => {
    const porProjeto = new Map<string, { itens: string[]; liberacao: number; pedido: number }>()
    for (const r of d.rcs) {
      if (!rcAberta(r as SapRc)) continue
      const p = ativos.find(x => pepPertence(r.pep, x))
      if (!p) continue
      const g = porProjeto.get(p.nome) ?? { itens: [], liberacao: 0, pedido: 0 }
      g.itens.push(r.rc)
      if (r.pendentes?.length) g.liberacao++; else g.pedido++
      porProjeto.set(p.nome, g)
    }
    const detalhe = maiorPrimeiro([...porProjeto].map(([rotulo, g]) => ({
      rotulo, valor: g.itens.length, itens: g.itens,
      partes: [{ rotulo: "em liberação", valor: g.liberacao }, { rotulo: "esperando pedido", valor: g.pedido }].filter(x => x.valor),
    })))
    const soma = (k: "liberacao" | "pedido") => [...porProjeto.values()].reduce((s, g) => s + g[k], 0)
    return { data: d.data, valor: detalhe.reduce((s, x) => s + x.valor, 0), pilha: [{ rotulo: "Em liberação", valor: soma("liberacao") }, { rotulo: "Esperando pedido", valor: soma("pedido") }], detalhe }
  })
}

/** Realizado + Compromissado da carteira ativa, em US$ (projeto em R$ convertido pela PTAX daquele dia), por dia; detalhe = por projeto. */
export function serieGastoCarteira(serie: DiaSap[], projetos: Projeto[]): PontoTendencia[] {
  const ativos = projetos.filter(projetoAtivo)
  const curvas = ativos.map(p => ({ p, curva: new Map(curvaDoProjeto(serie, p).map(c => [c.data, c])) }))
  return serie.map(d => {
    const detalhe: DetalheTendencia[] = []
    for (const { p, curva } of curvas) {
      const c = curva.get(d.data)
      if (!c) continue
      const moeda = d.peps.find(x => pepPertence(x.pep, p))?.moeda ?? "USD"
      const fator = emUsd(1, moeda, d.cambio?.usdBrl)
      if (fator === null) continue
      const r2 = (v: number) => Math.round(v * fator * 100) / 100
      detalhe.push({ rotulo: p.nome, valor: r2(c.real + c.compromisso), partes: [{ rotulo: "Realizado", valor: r2(c.real) }, { rotulo: "Compromissado", valor: r2(c.compromisso) }].filter(x => x.valor) })
    }
    const ord = maiorPrimeiro(detalhe)
    const parte = (r: string) => Math.round(ord.reduce((s, x) => s + (x.partes?.find(y => y.rotulo === r)?.valor ?? 0), 0) * 100) / 100
    return { data: d.data, valor: Math.round(ord.reduce((s, x) => s + x.valor, 0) * 100) / 100, pilha: [{ rotulo: "Realizado", valor: parte("Realizado") }, { rotulo: "Compromissado", valor: parte("Compromissado") }], detalhe: ord }
  })
}
