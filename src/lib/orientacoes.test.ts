import { describe, expect, it } from "vitest"
import { blocos, comoChegar, diasAte, hrefTelefone, pedacos, pedidosAbertos, quandoVisita, textoDoLink, urlAnexoPublico, type PedidoVisita } from "./orientacoes"

describe("texto das orientações", () => {
  it("links, emails e negrito viram pedaços; nunca HTML", () => {
    expect(pedacos("Veja https://drive.google.com/drive/folders/abc. Ou fale com a@b.com **já** <b>x</b>")).toEqual([
      { tipo: "texto", texto: "Veja " },
      { tipo: "link", texto: "drive.google.com/…", href: "https://drive.google.com/drive/folders/abc" },
      { tipo: "texto", texto: ". Ou fale com " },
      { tipo: "link", texto: "a@b.com", href: "mailto:a@b.com" },
      { tipo: "texto", texto: " " },
      { tipo: "forte", texto: "já" },
      { tipo: "texto", texto: " <b>x</b>" },
    ])
    expect(textoDoLink("https://www.exemplo.com.br/")).toBe("exemplo.com.br")
  })
  it("blocos: parágrafos, lista e numerada", () => {
    expect(blocos("Um\ndois\n\n- a\n- b\n1. x\n2) y\n\nfim")).toEqual([
      { tipo: "paragrafo", linhas: ["Um", "dois"] },
      { tipo: "lista", itens: ["a", "b"] },
      { tipo: "numerada", itens: ["x", "y"] },
      { tipo: "paragrafo", linhas: ["fim"] },
    ])
    expect(blocos(undefined)).toEqual([])
  })
  it("telefone, mapa e anexo", () => {
    expect(hrefTelefone("(51) 1234-5678")).toBe("tel:5112345678")
    expect(comoChegar("R. São Geraldo, 1680")).toContain("destination=R.%20S%C3%A3o%20Geraldo%2C%201680")
    expect(urlAnexoPublico("cracha", "EPI 1.pdf")).toBe("/api/publico/orientacoes/cracha/anexo/EPI%201.pdf")
  })
})

describe("pedidos de visita", () => {
  const p = (id: string, dataInicio: string, estado: PedidoVisita["estado"] = "novo") => ({ id, criadoEm: "2026-12-01T10:00:00Z", atualizadoEm: "", empresa: "E", solicitante: { nome: "A", email: "a@b.c" }, dataInicio, dataFim: dataInicio, horarioEntrada: "08:00", horarioSaida: "17:00", refeicao: false, motivo: "m", visitantes: [], estado }) as PedidoVisita
  it("abertos: só os novos, da visita mais próxima", () => {
    expect(pedidosAbertos([p("b", "2026-12-20"), p("a", "2026-12-10"), p("c", "2026-12-01", "preparado")]).map(x => x.id)).toEqual(["a", "b"])
  })
  it("quando e dias até a visita", () => {
    expect(quandoVisita(p("a", "2026-12-10"))).toBe("10/12/2026, 08:00 às 17:00")
    expect(quandoVisita({ ...p("a", "2026-12-10"), dataFim: "2026-12-12" })).toBe("10/12 a 12/12/2026, 08:00 às 17:00")
    expect(diasAte("2026-12-10", "2026-12-07")).toBe(3)
  })
})
