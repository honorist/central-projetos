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
