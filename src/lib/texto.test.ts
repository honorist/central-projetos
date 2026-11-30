import { describe, expect, it } from "vitest"
import { blocosDeTexto, semEntidades } from "./texto"

describe("texto do business case", () => {
  it("desfaz as entidades gravadas por coletas antigas", () => {
    expect(semEntidades("Na regi&atilde;o do ar prim&aacute;rio, integra&ccedil;&atilde;o ao SDCD")).toBe("Na região do ar primário, integração ao SDCD")
    expect(semEntidades("seguran&amp;ccedil;a &ndash; 1&ordm;")).toBe("segurança – 1º")
  })

  it("separa parágrafo, lista, rótulo: texto e tabela", () => {
    const b = blocosDeTexto([
      "Instalar 16 termopares na CR2.",
      "",
      "Seguran&ccedil;a de processo: Redução da exposição a falhas de tubos.",
      "Integridade dos ativos: Detecção antecipada.",
      "",
      "- Persistência da zona cega térmica.",
      "",
      "- Maior exposição a falhas de tubos.",
      "",
      "Grupo | Elemento PEP / SAP | CAPEX (USD) | % do total",
      "",
      "1. Engenharia | STUS-01 | US$ 27.075,47 | 16,7%",
      "",
      "Total do investimento | US$ 161.800,00 | 100,0%",
    ].join("\n"))
    expect(b.map(x => x.tipo)).toEqual(["p", "campos", "lista", "tabela"])
    expect(b[1]).toMatchObject({ itens: [{ rotulo: "Segurança de processo", texto: "Redução da exposição a falhas de tubos." }, { rotulo: "Integridade dos ativos" }] })
    expect(b[2]).toMatchObject({ itens: ["Persistência da zona cega térmica.", "Maior exposição a falhas de tubos."] })
    expect(b[3]).toMatchObject({ cabecalho: ["Grupo", "Elemento PEP / SAP", "CAPEX (USD)", "% do total"] })
    expect((b[3] as { linhas: string[][] }).linhas).toHaveLength(2)
  })

  it("o Gantt (um mês por linha) vira o período; frase com dois-pontos no meio continua parágrafo", () => {
    const b = blocosDeTexto(["Gantt", "Item", "jan/26", "fev/26", "mar/26", "dez/30", "", "Isso evita paradas. Motivo: o leito muda."].join("\n"))
    expect(b).toEqual([
      { tipo: "campos", itens: [{ rotulo: "Período", texto: "jan/26 a dez/30" }] },
      { tipo: "p", texto: "Isso evita paradas. Motivo: o leito muda." },
    ])
  })
})
