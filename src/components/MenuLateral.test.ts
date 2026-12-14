// Menu lateral desenhado no servidor (sem navegador): confere o que a pessoa vê de cara.
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { montarMenu, secoesDeProjetos } from "@/lib/menuLateral"
import { ListaMenu } from "./MenuLateral"

const menu = [...secoesDeProjetos({ favoritos: ["a"], recentes: ["b"], projetos: [{ id: "a", nome: "Projeto Alfa" }, { id: "b", nome: "Projeto Beta" }] }), ...montarMenu(undefined)]
type Props = Parameters<typeof ListaMenu>[0]
const html = (p: Partial<Props> = {}) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ListaMenu, { menu, ativa: "zeev", contadores: { hoje: 36, zeev: 5, financeiro: 1 }, ...p })))

describe("menu lateral", () => {
  it("Fixados e Recentes no topo, antes de Hoje", () => {
    const h = html()
    expect(h.indexOf("Projeto Alfa")).toBeGreaterThan(-1)
    expect(h.indexOf("Projeto Alfa")).toBeLessThan(h.indexOf("Projeto Beta"))
    expect(h.indexOf("Projeto Beta")).toBeLessThan(h.indexOf('aria-label="Hoje"'))
  })
  it("títulos dos grupos abrem e fecham (Configurar, sem título, não)", () => {
    const h = html()
    for (const g of ["Fixados", "Recentes", "Hoje", "Projetos", "Acompanhar", "Anotações"]) expect(h, g).toMatch(new RegExp(`aria-expanded="true" title="Fechar ${g}"`))
    expect(h).not.toContain("Fechar Configurar")
  })
  it("número de pendências no item, sem número quando não há", () => {
    const h = html()
    expect(h).toContain('title="5 pendências em Zeev"')
    expect(h).toContain('title="36 pendências em Hoje"')
    expect(h).toContain('title="1 pendência em Financeiro"')
    expect(h).not.toContain("pendências em GreenDocs")
  })
  it("item aberto marcado (verde antes de medir o marcador)", () => {
    expect(html()).toMatch(/<button[^>]*aria-current="page"[^>]*class="[^"]*bg-primary[^"]*"/)
  })
  it("recolhido: só ícones, sem títulos, com a bolinha e o número no nome", () => {
    const h = html({ recolhido: true })
    expect(h).not.toContain("Fechar Acompanhar")
    expect(h).toContain('aria-label="Zeev, 5 pendências"')
    expect(h).toContain("data-bolinha")
    expect(h).not.toContain("Projeto Alfa</span>")
  })
  it("lista inteira por cima do recolhido: todos os grupos abertos, títulos sem botão", () => {
    const h = html({ tudoAberto: true })
    expect(h).not.toContain("aria-expanded")
    expect(h).toContain(">Acompanhar</p>")
    expect(h).toContain("Orientações")
  })
})
