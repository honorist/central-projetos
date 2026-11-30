import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { versoesParaComparar } from "@/lib/historicoProjeto"
import type { Projeto } from "@/lib/tipos"
import { ListaHistorico } from "./HistoricoProjeto"

const p = { id: "p_1", nome: "Atual", criadoEm: "2026-01-01T00:00:00Z", atualizadoEm: "2026-03-01T00:00:00Z" } as unknown as Projeto
const versoes = [
  { versao: "2026-02-01T10-00-00-000Z", tamanho: 2048 },
  { versao: "2026-01-15T10-00-00-000Z", tamanho: 1024 },
]
const tela = (abertas: string[], registros: Record<string, Projeto>) => renderToStaticMarkup(createElement(ListaHistorico, {
  p, versoes, abertas: new Set(abertas), registros: new Map(Object.entries(registros)), pessoas: [], aoAbrir: () => {}, aoRestaurar: () => {},
}))

describe("histórico do projeto: cada versão é lida só quando aberta", () => {
  it("para abrir uma versão basta ela e a seguinte (a mais nova compara com o projeto de hoje)", () => {
    expect(versoesParaComparar(versoes, 0)).toEqual(["2026-02-01T10-00-00-000Z"])
    expect(versoesParaComparar(versoes, 1)).toEqual(["2026-01-15T10-00-00-000Z", "2026-02-01T10-00-00-000Z"])
  })
  it("fechada: mostra a data e o tamanho, sem diferenças nem Restaurar", () => {
    const html = tela([], {})
    expect(html).toContain("2 versões anteriores")
    expect(html).toContain("2 KB")
    expect(html).toContain("Abrir")
    expect(html).not.toContain("Restaurar esta versão")
  })
  it("aberta e lida: mostra o que mudou e o Restaurar", () => {
    const html = tela(["2026-02-01T10-00-00-000Z"], { "2026-02-01T10-00-00-000Z": { ...p, nome: "Antigo" } as Projeto })
    expect(html).toContain("1 campo(s) mudaram depois desta versão")
    expect(html).toContain("Antigo")
    expect(html).toContain("Restaurar esta versão")
  })
  it("aberta e ainda lendo: avisa que está carregando", () => {
    const html = tela(["2026-01-15T10-00-00-000Z"], {})
    expect(html).toContain("Lendo esta versão")
    expect(html).not.toContain("Restaurar esta versão")
  })
})
