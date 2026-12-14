import { describe, expect, it } from "vitest"
import { comLimite } from "./paralelo.mjs"

const espera = ms => new Promise(r => setTimeout(r, ms))

describe("comLimite", () => {
  it("roda no máximo N ao mesmo tempo e devolve na ordem da lista", async () => {
    let agora = 0, pico = 0
    const r = await comLimite([30, 5, 20, 10, 1, 15], 3, async (ms, i) => {
      agora++; pico = Math.max(pico, agora)
      await espera(ms)
      agora--
      return i * 10
    })
    expect(pico).toBe(3)
    expect(r.map(x => x.valor)).toEqual([0, 10, 20, 30, 40, 50])
  })

  it("um erro não para os outros: volta como { erro } no lugar dele", async () => {
    const r = await comLimite([1, 2, 3], 2, async n => { if (n === 2) throw new Error("falhou"); return n })
    expect(r[0]).toEqual({ valor: 1 })
    expect(r[1].erro.message).toBe("falhou")
    expect(r[2]).toEqual({ valor: 3 })
  })

  it("lista vazia não chama nada", async () => {
    expect(await comLimite([], 4, async () => { throw new Error("não") })).toEqual([])
  })
})

import { umaVezPorChave } from "./paralelo.mjs"

describe("umaVezPorChave", () => {
  it("a mesma chave pede uma vez só, mesmo ao mesmo tempo; cada um recebe a sua cópia", async () => {
    let pedidos = 0
    const uma = umaVezPorChave()
    const buscar = async () => { pedidos++; await espera(5); return [{ item: "T-1", campos: { a: 1 } }] }
    const [a, b] = await Promise.all([uma("x", buscar), uma("x", buscar)])
    const c = await uma("x", buscar)
    expect(pedidos).toBe(1)
    expect(a).toEqual(b)
    expect(c).toEqual(a)
    a[0].campos.a = 2
    expect(b[0].campos.a).toBe(1)
    expect(c[0].campos.a).toBe(1)
  })

  it("chaves diferentes pedem cada uma", async () => {
    const uma = umaVezPorChave()
    let pedidos = 0
    await Promise.all(["x", "y", "x"].map(k => uma(k, async () => { pedidos++; return k })))
    expect(pedidos).toBe(2)
  })

  it("erro vai para quem esperava junto, e o próximo pedido tenta de novo", async () => {
    const uma = umaVezPorChave()
    let pedidos = 0
    const falha = async () => { pedidos++; await espera(2); throw new Error("caiu") }
    const r = await Promise.allSettled([uma("x", falha), uma("x", falha)])
    expect(r.map(x => x.status)).toEqual(["rejected", "rejected"])
    expect(pedidos).toBe(1)
    expect(await uma("x", async () => { pedidos++; return 7 })).toBe(7)
    expect(pedidos).toBe(2)
  })
})
