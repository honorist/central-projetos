// Abas da barra do topo agrupadas em menus (pedido do usuário, 05/11/2026: as 12 abas numa linha só
// passavam da borda e era preciso rolar para a direita). Os grupos vêm do campo `grupo` de cada aba.

export interface AbaDoMenu { id: string; rotulo: string; grupo: string }
export interface GrupoDoMenu<A extends AbaDoMenu = AbaDoMenu> { grupo: string; abas: A[]; direto: boolean }

/** Grupos na ordem das abas; grupo com uma aba só vira botão direto, sem menu. */
export function gruposDoMenu<A extends AbaDoMenu>(abas: readonly A[]): GrupoDoMenu<A>[] {
  const m = new Map<string, A[]>()
  for (const a of abas) m.set(a.grupo, [...(m.get(a.grupo) ?? []), a])
  return [...m].map(([grupo, as]) => ({ grupo, abas: as, direto: as.length === 1 }))
}

/**
 * Texto do botão: o grupo, com a aba ativa quando ela é dele ("Engenharia · Zeev"), ou a sub-área
 * aberta dela ("Projetos · Report mensal"); botão direto = a própria aba.
 */
export function rotuloDoGrupo(g: GrupoDoMenu, ativa: string, subAtiva?: string): string {
  if (g.direto) return g.abas[0].rotulo
  const a = g.abas.find(x => x.id === ativa)
  return a ? `${g.grupo} · ${subAtiva ?? a.rotulo}` : g.grupo
}
