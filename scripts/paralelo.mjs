// Roda fn em cada item da lista com no máximo `limite` ao mesmo tempo (C2 das coletas rápidas, 13/12/2026).
// Devolve na ordem da lista: { valor } ou { erro } por item; um erro não para os outros.

/** @template T, R @param {T[]} lista @param {number} limite @param {(item: T, i: number) => Promise<R>} fn */
export async function comLimite(lista, limite, fn) {
  const saida = new Array(lista.length)
  let proximo = 0
  const trabalhador = async () => {
    while (proximo < lista.length) {
      const i = proximo++
      try { saida[i] = { valor: await fn(lista[i], i) } } catch (erro) { saida[i] = { erro } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limite, lista.length) }, trabalhador))
  return saida
}
