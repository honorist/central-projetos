// Guarda o último resultado de uma função pura: chamada de novo com os mesmos argumentos (os mesmos
// objetos, comparados por identidade), devolve o que já calculou. Serve para as contas que várias partes
// da mesma tela pedem a cada desenho (RCs, Zeev e documentos da Hoje): passa a ser uma conta por dado novo.

export function memoUltima<A extends unknown[], R>(f: (...args: A) => R): (...args: A) => R {
  let args: A | undefined, valor: R
  return (...novos: A) => {
    if (args && args.length === novos.length && args.every((a, i) => Object.is(a, novos[i]))) return valor
    valor = f(...novos)
    args = novos
    return valor
  }
}
