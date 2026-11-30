// Ordenação por coluna das tabelas (clique no cabeçalho alterna crescente/decrescente).
// Valores vazios vão para o fim; texto compara em pt-BR; número compara como número.

export type Ordem<C extends string> = { col: C; desc: boolean }

/** Clique no cabeçalho: mesma coluna inverte; outra coluna começa no sentido padrão dela. */
export function alternar<C extends string>(atual: Ordem<C>, col: C, descPadrao = false): Ordem<C> {
  return atual.col === col ? { col, desc: !atual.desc } : { col, desc: descPadrao }
}

export function ordenarPor<T, C extends string>(lista: T[], ordem: Ordem<C>, chave: (x: T, col: C) => string | number | null | undefined): T[] {
  const dir = ordem.desc ? -1 : 1
  const vazio = (v: unknown) => v == null || v === ""
  return [...lista].sort((a, b) => {
    const x = chave(a, ordem.col), y = chave(b, ordem.col)
    if (vazio(x) && vazio(y)) return 0
    if (vazio(x)) return 1
    if (vazio(y)) return -1
    return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR", { numeric: true })) * dir
  })
}
