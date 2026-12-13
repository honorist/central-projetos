// Link rápido em grade (13/12/2026): ícone pelo nome da configuração e a grade desenhada no servidor (sem navegador).
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { ChartColumn, ExternalLink } from "lucide-react"
import { describe, expect, it } from "vitest"
import { GradeLinks } from "@/components/GradeLinks"
import { iconeDoLink, type LinkRapidoCfg } from "./linksRapidos"

const PAINEL: LinkRapidoCfg = { rotulo: "Painel", url: "https://painel.exemplo.com/", icone: "grafico", cor: "#0F6CBD" }
const html = (links: LinkRapidoCfg[], sap: boolean) => renderToStaticMarkup(createElement(GradeLinks, { links, sap, aoAbrirSap() {} }))

describe("iconeDoLink", () => {
  it("nome conhecido vira o ícone; desconhecido ou vazio, o ícone de link externo", () => {
    expect(iconeDoLink("grafico")).toBe(ChartColumn)
    expect(iconeDoLink("foguete")).toBe(ExternalLink)
    expect(iconeDoLink(undefined)).toBe(ExternalLink)
  })
})

describe("GradeLinks", () => {
  it("bloco com endereço em aba nova, nome, cor e o Abrir SAP", () => {
    const h = html([PAINEL], true)
    for (const t of ['href="https://painel.exemplo.com/"', 'target="_blank"', 'rel="noreferrer"', "Painel", "Abrir SAP", "#0F6CBD", "grid-cols-3"]) expect(h).toContain(t)
  })
  it("sem SAP: nem o botão nem o separador", () => {
    const h = html([PAINEL], false)
    expect(h).not.toContain("Abrir SAP")
    expect(h).not.toContain('data-separador')
  })
  it("só o SAP: sem grade vazia nem separador sobrando", () => {
    const h = html([], true)
    expect(h).toContain("Abrir SAP")
    expect(h).not.toContain("grid-cols-3")
    expect(h).not.toContain('data-separador')
  })
  it("link sem cor usa o fundo neutro do tema", () => {
    const h = html([{ rotulo: "Sem cor", url: "https://x.exemplo.com/" }], false)
    expect(h).toContain("bg-muted")
    expect(h).not.toContain("color-mix")
  })
  it("rótulo longo fica em até 2 linhas", () => {
    expect(html([{ ...PAINEL, rotulo: "Power BI Manutenção Central de Projetos" }], false)).toContain("line-clamp-2")
  })
})
