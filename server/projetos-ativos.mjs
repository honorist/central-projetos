// Projeto ativo, regra única dos coletores (29/11/2026, decisão do usuário): arquivado, concluído ou
// cancelado não precisa rodar as rotinas de coleta; o dado que já foi coletado deles fica como está.
// A tela usa a mesma regra (projetoAtivo em src/lib/projetosHoje.ts; um teste confere as duas).

export const STATUS_FECHADO = ["Concluído", "Cancelado"]

export const projetoAtivo = p => !!p && !p.arquivado && !STATUS_FECHADO.includes(p.status)

/** Ativos (vão às coletas) e fechados (concluído/cancelado não arquivados: o dado anterior fica). */
export function separarProjetos(projetos) {
  const ativos = [], fechados = []
  for (const p of projetos ?? []) {
    if (!p || p.arquivado) continue
    ;(projetoAtivo(p) ? ativos : fechados).push(p)
  }
  return { ativos, fechados }
}
