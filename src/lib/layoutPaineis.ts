// Ordem dos painéis em colunas (tela Hoje, Documentos): onde cada painel está e o mover de um lugar
// para outro, inclusive entre colunas. Sem React aqui: o componente (Colunas.tsx) usa e grava no navegador.

export type Layout = string[][]

/**
 * Junta o salvo com os painéis de agora: tira o que não existe mais, põe o novo no fim da coluna
 * padrão dele e garante o número de colunas do padrão (salvo com mais colunas: o resto vai para a última).
 */
export function normalizar(salvo: unknown, padrao: Layout): Layout {
  const existem = new Set(padrao.flat())
  const base: Layout = Array.isArray(salvo) && salvo.every(Array.isArray) ? (salvo as unknown[][]).map(c => c.filter((x): x is string => typeof x === "string")) : []
  const cols: Layout = padrao.map((_, i) => [...(base[i] ?? [])])
  for (const extra of base.slice(padrao.length)) cols[cols.length - 1].push(...extra)
  const vistos = new Set<string>()
  const limpo = cols.map(c => c.filter(id => existem.has(id) && !vistos.has(id) && (vistos.add(id), true)))
  padrao.forEach((c, i) => c.forEach(id => { if (!vistos.has(id)) { limpo[i].push(id); vistos.add(id) } }))
  return limpo
}

/** Move o painel para a coluna e posição (posição contada na coluna como ela está, com o painel ainda nela). */
export function mover(layout: Layout, id: string, col: number, pos: number): Layout {
  const origem = layout.findIndex(c => c.includes(id))
  if (origem < 0 || col < 0 || col >= layout.length) return layout
  const de = layout[origem].indexOf(id)
  // soltar logo antes ou logo depois de si mesmo: nada muda
  if (origem === col && (pos === de || pos === de + 1)) return layout
  const novo = layout.map(c => c.filter(x => x !== id))
  const alvo = origem === col && pos > de ? pos - 1 : pos
  novo[col].splice(Math.max(0, Math.min(alvo, novo[col].length)), 0, id)
  return novo
}

/** Onde soltar, pela altura do mouse no painel: na metade de cima vai antes dele, na de baixo depois. */
export const posicaoNoPainel = (indice: number, mouseY: number, topo: number, altura: number) => (mouseY < topo + altura / 2 ? indice : indice + 1)
