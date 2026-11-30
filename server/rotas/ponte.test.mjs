// Rotas da ponte: a lista de pedidos que o PC diz estar rodando (GET /api/ponte/pedido?rodando=...).
import { describe, expect, it } from "vitest"
import { idsRodando } from "./ponte.mjs"

const u = q => new URL(`http://x/api/ponte/pedido${q}`)

describe("ids que o PC está rodando", () => {
  it("lista separada por vírgula; só ids no formato da fila; vazia vale como lista vazia", () => {
    expect(idsRodando(u("?rodando=0123456789abcdef,fedcba9876543210"))).toEqual(["0123456789abcdef", "fedcba9876543210"])
    expect(idsRodando(u("?rodando="))).toEqual([])
    expect(idsRodando(u("?rodando=..%2Fx,0123456789abcdef,ZZZ"))).toEqual(["0123456789abcdef"])
  })
  it("sem o parâmetro: null (a nuvem não derruba nada)", () => {
    expect(idsRodando(u(""))).toBeNull()
  })
  it("no máximo 50 ids", () => {
    const muitos = Array.from({ length: 80 }, (_, i) => i.toString(16).padStart(16, "0")).join(",")
    expect(idsRodando(u(`?rodando=${muitos}`))).toHaveLength(50)
  })
})
