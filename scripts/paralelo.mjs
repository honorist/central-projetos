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

/**
 * Memória de uma rodada: uma(chave, fn) chama fn uma vez só por chave (quem pede junto espera a mesma) e devolve
 * a cada um a sua cópia (quem recebe pode mexer sem afetar os outros). Erro não fica guardado: vai para quem
 * esperava junto e o próximo pedido tenta de novo. Coletas rápidas, 14/12/2026: projetos com o mesmo PEP ou o
 * mesmo termo ligado repetiam a mesma busca no GreenDocs.
 */
export function umaVezPorChave() {
  const guardadas = new Map()
  return (chave, fn) => {
    if (!guardadas.has(chave)) {
      const p = Promise.resolve().then(fn)
      guardadas.set(chave, p)
      p.catch(() => { if (guardadas.get(chave) === p) guardadas.delete(chave) })
    }
    return guardadas.get(chave).then(v => structuredClone(v))
  }
}
