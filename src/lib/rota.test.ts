import { describe, expect, it } from "vitest"
import { partesDoCaminho } from "./rota"

describe("partesDoCaminho", () => {
  it("separa o caminho do roteador nas partes que as telas usam", () => {
    expect(partesDoCaminho("/projeto/p_x/financeiro")).toEqual(["projeto", "p_x", "financeiro"])
    expect(partesDoCaminho("/")).toEqual([])
    expect(partesDoCaminho("")).toEqual([])
  })
  it("tira as barras sobrando e não decodifica de novo (o roteador já decodificou; a tela decodifica o que precisar)", () => {
    expect(partesDoCaminho("//zeev//123/")).toEqual(["zeev", "123"])
    // "100%" chega do roteador como "100%25" e "a/b" como "a%2Fb": tem de continuar assim, como o ler() de antes
    expect(partesDoCaminho("/reunioes/tag/100%25")).toEqual(["reunioes", "tag", "100%25"])
    expect(partesDoCaminho("/reunioes/tag/a%2Fb")).toEqual(["reunioes", "tag", "a%2Fb"])
  })
})
