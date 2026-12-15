import { describe, expect, it } from "vitest"
import { gruposDoMenu, rotuloDoGrupo } from "./menuAbas"

const abas = [
  { id: "hoje", rotulo: "Hoje", grupo: "Início" },
  { id: "projetos", rotulo: "Projetos", grupo: "Projetos" },
  { id: "financeiro", rotulo: "Financeiro", grupo: "Projetos" },
  { id: "documentos", rotulo: "Documentos", grupo: "Engenharia" },
  { id: "zeev", rotulo: "Zeev", grupo: "Engenharia" },
  { id: "integracoes", rotulo: "Integrações", grupo: "Config" },
]

describe("menu das abas por grupo (barra do topo sem rolar para a direita)", () => {
  it("agrupa na ordem das abas, sem repetir grupo", () => {
    expect(gruposDoMenu(abas).map(g => [g.grupo, g.abas.map(a => a.id)])).toEqual([
      ["Início", ["hoje"]], ["Projetos", ["projetos", "financeiro"]], ["Engenharia", ["documentos", "zeev"]], ["Config", ["integracoes"]],
    ])
  })
  it("grupo de uma aba só é botão direto (sem menu)", () => {
    expect(gruposDoMenu(abas).map(g => g.direto)).toEqual([true, false, false, true])
  })
  it("o botão do grupo mostra a aba em que você está", () => {
    const eng = gruposDoMenu(abas)[2]
    expect(rotuloDoGrupo(eng, "zeev")).toBe("Engenharia · Zeev")
    expect(rotuloDoGrupo(eng, "hoje")).toBe("Engenharia")
    // botão direto: o nome da própria aba
    expect(rotuloDoGrupo(gruposDoMenu(abas)[3], "hoje")).toBe("Integrações")
  })
})

describe("sub-áreas no menu (Report mensal e Pessoas, dentro de Projetos)", () => {
  it("com uma sub-área aberta, o botão mostra ela", () => {
    const proj = gruposDoMenu(abas)[1]
    expect(rotuloDoGrupo(proj, "projetos", "Report mensal")).toBe("Projetos · Report mensal")
    expect(rotuloDoGrupo(proj, "projetos")).toBe("Projetos · Projetos")
    // sub-área de outra aba não vale aqui
    expect(rotuloDoGrupo(gruposDoMenu(abas)[2], "projetos", "Report mensal")).toBe("Engenharia")
  })
})
