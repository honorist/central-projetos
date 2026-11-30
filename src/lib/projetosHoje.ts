// Tela Hoje, painel executivo (redesenho de 28/11/2026): uma linha por projeto ativo e os números do topo.
// Puro, sobre as contas que a Central já faz (financeiroDoProjeto, docsDoProjeto, zeevDoProjeto, saudeProjeto,
// termosDoProjeto), para a mesma linha bater com a tela Projetos e o cabeçalho do projeto.

import type { AvancoFisico, DiaSap, GdItem, Projeto, Snapshots, Tarefa, TermoProjeto } from "./tipos"
import { ETAPAS } from "./cabecalhoProjeto"
import { memoUltima } from "./memo"
import { projetoAtivo } from "./projetoAtivo"
import { LIMITES_SAUDE, piorCor, saudeProjeto, type CorSaude, type SaudeProjeto } from "./saudeProjeto"
import { etapaEncerrada } from "./greendocs"
import { DIAS_DOC_PARADO, docsDoProjeto, financeiroDoProjeto, tarefaAtrasada, termosDoProjeto, zeevDoProjeto } from "./vinculos"
import { emUsd, somaUsd } from "./format"
import { curvaDoProjeto, previsaoEstouro } from "./sap-serie"

const PESO: Record<CorSaude, number> = { cinza: 0, verde: 1, amarelo: 2, vermelho: 3 }

export interface OrcamentoLinha {
  orcamento: number; realizado: number; compromissado: number; saldo: number
  /** Partes da barra (0 a 1) sobre o maior entre orçamento e realizado + compromissado. */
  barraRealizado: number; barraCompromissado: number
  /** (realizado + compromissado) / orçamento */
  pct: number
  acima: boolean
  moeda: string
}

export interface TermoLinha { sigla: "TAP" | "TRP" | "TRD" | "TEP"; nome: string; situacao: "ok" | "andamento" | "nao"; termos: TermoProjeto[] }
/** O que a janela do termo mostra: uma etapa do ciclo ou as solicitações de mudança. */
export type SiglaJanela = TermoLinha["sigla"] | "SM"

/** As SMs juntas: nenhuma = não emitido; alguma em andamento = andamento; todas aprovadas = ok. */
export function situacaoDasSms(sms: TermoProjeto[]): TermoLinha["situacao"] {
  return !sms.length ? "nao" : sms.every(termoAprovado) ? "ok" : "andamento"
}

export interface LinhaProjeto {
  projeto: Projeto
  saude: SaudeProjeto
  cor: CorSaude
  /** quando o saldo zera no ritmo atual (série do SAP); null sem série */
  previsao: ReturnType<typeof previsaoEstouro>
  /** Saldo em US$ menos as RCs do projeto ainda sem pedido (em US$ pela PTAX); null sem dado do SAP ou sem câmbio para as RCs */
  saldoMenosRcs: number | null
  /** Motivo do item que deu a pior cor (o "passar o mouse" da bolinha). */
  motivo: string
  fisico: AvancoFisico | null
  orcamento: OrcamentoLinha | null
  termos: TermoLinha[]
  /** Solicitações de mudança do projeto (não são etapa do ciclo; podem ser várias). */
  sms: TermoProjeto[]
  rcsAbertas: number; docsParados: number; zeev: number; tarefasAtrasadas: number
}

export interface IndicadoresHoje {
  ativos: number; rcsAbertas: number; docsParados: number
  /** Soma dos projetos com orçamento em USD; os de outra moeda ficam fora e são contados. */
  carteira: { orcamento: number; realizado: number; compromissado: number; foraDaSoma: number }
}

/** Termo aprovado: marcado concluído ou etapa Finalizado/Aprovado/Concluído (e Liberado/Migrado para o Meridian, fim de fluxo dos termos antigos). */
export const termoAprovado = (t: Pick<TermoProjeto, "concluido" | "etapa">) => !!t.concluido || /Finaliz|Aprovad|Conclu|Liberad|Migrad/i.test(t.etapa ?? "")

export { projetoAtivo }

/** Data em que o saldo zera (AAAA-MM-DD), "já estourou" ou null sem previsão (29/11/2026). */
export function saldoAcabaEm(previsao: ReturnType<typeof previsaoEstouro>): string | null {
  if (!previsao) return null
  if (previsao.jaEstourou) return "já estourou"
  return previsao.data
}

/** Vermelho em "saldo acaba em": a mesma condição do semáforo (saudeProjeto): com fim, acaba antes do fim; sem fim, dentro de diasPrevisao. */
export function saldoPerto(previsao: ReturnType<typeof previsaoEstouro>, fim?: string): boolean {
  if (!previsao) return false
  if (previsao.jaEstourou) return true
  if (!previsao.data) return false
  return fim ? previsao.data < fim : (previsao.emDias ?? Infinity) <= LIMITES_SAUDE.diasPrevisao
}

/** Saldo do projeto em US$ menos as RCs ainda em liberação (as liberadas já estão no Compromissado), em US$; null se faltar dado ou câmbio. */
function saldoDepoisDasRcs(fin: ReturnType<typeof financeiroDoProjeto>, usdBrl?: number): number | null {
  if (!fin.temDados) return null
  const saldo = emUsd(fin.saldo, fin.moeda ?? "USD", usdBrl)
  // só as RCs ainda com liberação pendente: as liberadas já estão no Compromissado do SAP (revisão 29/11: contava em dobro)
  const rcs = somaUsd(fin.rcs.filter(r => !r.pedido && !r.eliminada && (r.pendentes?.length ?? 0) > 0).map(r => ({ valor: r.valor ?? 0, moeda: r.moeda ?? "BRL" })), usdBrl)
  if (saldo === null || !rcs.completa) return null
  return saldo - rcs.usd
}

/** Documentos parados: não concluídos e parados há DIAS_DOC_PARADO dias ou mais (a mesma regra em toda tela, 29/11/2026). */
export const docsParados = (docs: GdItem[]) => docs.filter(d => !d.concluido && !etapaEncerrada(d.etapa) && (d.diasParado ?? 0) >= DIAS_DOC_PARADO)

function termosDaLinha(termos: TermoProjeto[]): TermoLinha[] {
  return ETAPAS.map(({ sigla, nome, tipos }) => {
    const doTipo = termos.filter(t => (tipos as readonly string[]).includes(t.tipo))
    const situacao = !doTipo.length ? "nao" as const : doTipo.every(termoAprovado) ? "ok" as const : "andamento" as const
    return { sigla, nome, situacao, termos: doTipo }
  })
}

export const linhasProjetosHoje = memoUltima(function linhasProjetosHoje(
  projetos: Projeto[], snaps: Snapshots, tarefas: Tarefa[], fisicos: Record<string, AvancoFisico>, hoje: string,
  /** série do SAP (useSerieSap): previsão de estouro igual à da página do projeto (29/11/2026) */
  serie: DiaSap[] = [],
): LinhaProjeto[] {
  const linhas = projetos.filter(projetoAtivo).map((p): LinhaProjeto => {
    const fin = financeiroDoProjeto(p, snaps.sap)
    const docs = docsDoProjeto(p, snaps.greendocs)
    const abertas = tarefas.filter(t => t.projetoId === p.id && t.status !== "Feito" && !t.descartada)
    const previsao = serie.length ? previsaoEstouro(curvaDoProjeto(serie, p)) : null
    const saude = saudeProjeto(p, { fin, docs, tarefas: abertas, previsao, hoje })
    const cor = piorCor(saude)
    const motivo = (Object.values(saude).find(i => i.cor === cor) ?? saude.prazo).motivo
    const temOrc = fin.temDados && fin.budget > 0
    const base = Math.max(fin.budget, fin.real + fin.compromisso)
    return {
      projeto: p, saude, cor, motivo, previsao,
      saldoMenosRcs: saldoDepoisDasRcs(fin, snaps.sap?.cambio?.usdBrl),
      fisico: fisicos[p.id] ?? null,
      orcamento: temOrc ? {
        orcamento: fin.budget, realizado: fin.real, compromissado: fin.compromisso, saldo: fin.saldo,
        barraRealizado: fin.real / base, barraCompromissado: fin.compromisso / base,
        pct: (fin.real + fin.compromisso) / fin.budget, acima: fin.real + fin.compromisso > fin.budget,
        moeda: fin.moeda ?? "USD",
      } : null,
      termos: termosDaLinha(termosDoProjeto(p, snaps.greendocs)),
      sms: termosDoProjeto(p, snaps.greendocs).filter(t => t.tipo === "SM"),
      rcsAbertas: fin.rcsAbertas.length,
      docsParados: docsParados(docs).length,
      zeev: zeevDoProjeto(p, snaps.zeev, fin.rcs).length,
      tarefasAtrasadas: abertas.filter(t => tarefaAtrasada(t, hoje)).length,
    }
  })
  // mais crítico primeiro (vermelho, amarelo, verde, cinza), depois o nome
  return linhas.sort((a, b) => PESO[b.cor] - PESO[a.cor] || a.projeto.nome.localeCompare(b.projeto.nome, "pt-BR"))
})

/** usdBrl = PTAX do dia (snaps.sap.cambio): projeto em R$ entra convertido; sem câmbio fica fora e é contado (29/11/2026). */
export function indicadoresHoje(linhas: LinhaProjeto[], usdBrl?: number): IndicadoresHoje {
  const carteira = { orcamento: 0, realizado: 0, compromissado: 0, foraDaSoma: 0 }
  for (const l of linhas) {
    if (!l.orcamento) continue
    const o = l.orcamento
    const fator = emUsd(1, o.moeda, usdBrl)
    if (fator === null) { carteira.foraDaSoma++; continue }
    carteira.orcamento += o.orcamento * fator
    carteira.realizado += o.realizado * fator
    carteira.compromissado += o.compromissado * fator
  }
  return {
    ativos: linhas.length,
    rcsAbertas: linhas.reduce((a, l) => a + l.rcsAbertas, 0),
    docsParados: linhas.reduce((a, l) => a + l.docsParados, 0),
    carteira,
  }
}
