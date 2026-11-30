// Regras puras da aba Projetos (lista e página), fora dos componentes para serem testadas:
// filtro da lista, assinatura dos filtros (para saber qual visão salva está em uso) e o slug da sub-aba.

import type { Projeto, Visao } from "./tipos"

export type FiltrosProjeto = NonNullable<Visao["filtros"]>

/** Lista filtrada e em ordem de nome; `textoExtra` traz o que mais entra na busca (as notas do projeto). */
export function filtrarProjetos(projetos: Projeto[], f: FiltrosProjeto, arquivados: boolean, textoExtra: (p: Projeto) => string | undefined = () => undefined) {
  const t = f.texto?.toLowerCase().trim()
  return projetos
    .filter(p => arquivados || !p.arquivado)
    .filter(p => !f.fase || p.fase === f.fase)
    .filter(p => !f.status || p.status === f.status)
    .filter(p => !f.responsavel || p.responsavel === f.responsavel)
    .filter(p => !f.area || p.area === f.area)
    .filter(p => !t || [p.nome, p.codigo, p.pep, p.responsavel, p.area, p.descricao, ...(p.tags ?? []), p.fast ? `#${p.fast}` : "", textoExtra(p)]
      .some(x => x?.toLowerCase().includes(t)))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
}

/** Filtros sem os vazios e com as chaves em ordem: dois conjuntos iguais dão a mesma assinatura. */
export const assinaturaFiltros = (f: FiltrosProjeto | undefined) =>
  JSON.stringify(Object.entries(f ?? {}).filter(([, v]) => v).sort(([a], [b]) => a.localeCompare(b)))

/** "Linha do tempo" -> "linha-do-tempo"; "Histórico" -> "historico" (a sub-aba vive na URL). */
export const slugAba = (a: string) => a.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "-")

/** Ordem de prioridade para ordenar (Alta primeiro); sem prioridade vai para o fim. */
export const pesoPrioridade = (p?: string) => ({ Alta: 1, "Média": 2, Baixa: 3 } as Record<string, number>)[p ?? ""] ?? null
