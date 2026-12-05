// Linhas marcadas de uma tabela (cobrar vários documentos de uma vez, 05/12/2026): conjunto imutável de chaves.

/** Marca ou desmarca uma linha, devolvendo um conjunto novo. */
export function alternarMarcado(marcados: ReadonlySet<string>, chave: string): ReadonlySet<string> {
  const novo = new Set(marcados)
  if (!novo.delete(chave)) novo.add(chave)
  return novo
}

/** Caixa do cabeçalho: marca ou desmarca só as linhas que estão na tela (a busca filtra), sem mexer nas outras. */
export function marcarTodos(marcados: ReadonlySet<string>, naTela: readonly string[], marcar: boolean): ReadonlySet<string> {
  const novo = new Set(marcados)
  for (const c of naTela) { if (marcar) novo.add(c); else novo.delete(c) }
  return novo
}
