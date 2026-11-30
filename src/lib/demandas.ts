// Sistema de demandas (Quadro de Notas do contrato fixo): colunas da aba, resumo e demandas de um projeto.
// O vínculo demanda -> projeto da Central fica em dados/demandas-vinculos.json ({ [idDaDemanda]: projetoId }).

import type { Demanda, SnapshotDemandas } from "./tipos"

export type VinculosDemandas = Record<string, string>
export interface ColunasDemandas { avaliacao: Demanda[]; fila: Demanda[]; encerradas: Demanda[]; outros: Demanda[] }

const DIAS_ENCERRADAS = 30
const maisParado = (a: Demanda, b: Demanda) => (b.diasParado ?? 0) - (a.diasParado ?? 0) || a.id - b.id
const fimDe = (x: Demanda) => x.concluidoEm ?? x.ultimaMovimentacao ?? x.criadoEm ?? ""

export function colunasDemandas(snap: SnapshotDemandas | null | undefined, hoje = new Date()): ColunasDemandas {
  const lista = snap?.demandas ?? []
  const corte = hoje.getTime() - DIAS_ENCERRADAS * 86400000
  return {
    avaliacao: lista.filter(x => x.coluna === "avaliacao").sort(maisParado),
    fila: lista.filter(x => x.coluna === "fila").sort(maisParado),
    encerradas: lista.filter(x => x.coluna === "encerrada" && new Date(fimDe(x)).getTime() >= corte).sort((a, b) => fimDe(b).localeCompare(fimDe(a))),
    outros: lista.filter(x => !["avaliacao", "fila", "encerrada"].includes(x.coluna)),
  }
}

export function demandasDoProjeto(snap: SnapshotDemandas | null | undefined, vinculos: VinculosDemandas, projetoId: string): Demanda[] {
  return (snap?.demandas ?? []).filter(x => vinculos[String(x.id)] === projetoId)
}

export function resumoDemandas(snap: SnapshotDemandas | null | undefined) {
  const abertas = (snap?.demandas ?? []).filter(x => x.coluna !== "encerrada")
  return {
    abertas: abertas.length,
    aguardandoEstimativa: abertas.filter(x => x.aguardandoEstimativa).length,
    bloqueadas: abertas.filter(x => x.bloqueado).length,
    emExecucao: abertas.filter(x => x.status === "execucao").length,
  }
}
