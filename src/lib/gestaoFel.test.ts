import { describe, expect, it } from "vitest"
import { config } from "./configPublica"
import { estudoDestaque, janelaGestaoFel } from "./gestaoFel"

describe("janela da Gestão FEL", () => {
  const destaque = estudoDestaque()!
  it("o estudo em destaque (gestaoFel.projeto) abre no endereço curto /fel/<slug>, uma janela por FAST", () => {
    const j = janelaGestaoFel(destaque.numero, destaque.titulo)
    expect(j.nome).toBe(`gestao-fel-${destaque.numero}`)
    expect(j.url).toBe("/fel/estudo-exemplo")
  })
  it("o estudo em destaque ignora o título do EngV10 (o app usa o título da configuração)", () => {
    expect(janelaGestaoFel(destaque.numero, "Outro título do EngV10").url).toBe("/fel/estudo-exemplo")
  })
  it("outro estudo vai em /fel/<FAST> com o título", () => {
    const u = new URL(janelaGestaoFel(7, "Estudo X").url, "http://x")
    expect(u.pathname).toBe("/fel/7")
    expect(u.searchParams.get("titulo")).toBe("Estudo X")
  })
  it("sem título, sem parâmetro; sem estudo em destaque na configuração, todos vão pelo FAST", () => {
    expect(janelaGestaoFel(7).url).toBe("/fel/7")
    const sem = { ...config(), gestaoFel: null }
    expect(estudoDestaque(sem)).toBeNull()
    expect(janelaGestaoFel(destaque.numero, "", sem).url).toBe(`/fel/${destaque.numero}`)
  })
})
