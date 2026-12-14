// Tabela desenhada no servidor (sem navegador): confere o que a pessoa vê de cara.
import { createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { Tabela } from "./Tabela"
import type { ColunaTabela } from "@/lib/tabela"

type L = { id: string; nome: string; grupo: string; url: string }
const COLS: ColunaTabela<L>[] = [
  { id: "nome", titulo: "Nome", valor: l => l.nome },
  { id: "grupo", titulo: "Grupo", valor: l => l.grupo, agrupavel: true },
  { id: "acao", titulo: "Ação", valor: () => null, semOrdem: true, semExcel: true },
  { id: "link", titulo: "Link escondido", valor: l => l.url, soExcel: true },
]
const LINHAS: L[] = [
  { id: "a|0", nome: "Ana", grupo: "G1", url: "u1" },
  { id: "b|1", nome: "Bia", grupo: "G2", url: "u2" },
]
type Props = Parameters<typeof Tabela<L>>[0]
const html = (p: Partial<Props> = {}) =>
  renderToStaticMarkup(createElement(Tabela<L>, { id: "teste", nome: "Teste", linhas: LINHAS, colunas: COLS, chave: (l: L) => l.id, ...p } as Props))

describe("Tabela", () => {
  it("lista vazia mantém os controles da tela (extras)", () => {
    const h = html({ linhas: [], extras: createElement("button", null, "Finalizadas") as ReactNode, vazio: "Nada aqui." })
    expect(h).toContain("Finalizadas")
    expect(h).toContain("Nada aqui.")
  })

  it("coluna só do Excel não aparece na tela", () => {
    expect(html()).not.toContain("Link escondido")
  })

  it("coluna sem ordem não tem título clicável", () => {
    const h = html()
    expect(h).toMatch(/<th[^>]*title="Ordenar por esta coluna"[^>]*>Nome/)
    expect(h).not.toMatch(/<th[^>]*title="Ordenar por esta coluna"[^>]*>Ação/)
  })

  it("agruparPadrao abre agrupada", () => {
    const h = html({ agruparPadrao: "grupo" })
    expect(h).toContain("G1")
    expect(h).toMatch(/G1[\s\S]*Ana/)
  })

  it("noTopo põe a linha marcada no topo, com a ordem de antes no resto", () => {
    const h = html({ noTopo: l => l.id === "b|1" })
    expect(h.indexOf("Bia")).toBeLessThan(h.indexOf("Ana"))
    expect(html().indexOf("Ana")).toBeLessThan(html().indexOf("Bia"))
  })
})
