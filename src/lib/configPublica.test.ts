import { describe, expect, it } from "vitest"
import { config, daEmpresa, definirConfigPublica, divisaoDaEmpresa, nomesFonte, rotulo, type ConfigPublica } from "@/lib/configPublica"

// divisões gravadas usam o traço longo (U+2013) entre a sigla e o nome
const TRACO = String.fromCharCode(0x2013)
const CFG: ConfigPublica = {
  empresa: { nome: "Empresa Exemplo", sigla: "EMPX", local: "Cidade Exemplo", padrao: "\\b(empx|empresa exemplo)\\b", divisoes: ["Engenharia", "Implantação", `EMPX ${TRACO} Área`], codigoDocumento: "XXX" },
  contratada: { nome: "Contratada Exemplo" },
  demandas: { nome: "Fornecedor A" },
  fornecedores: ["Fornecedor A"],
  sistemas: { zeev: "https://zeev.exemplo.com" },
  pessoas: { eu: "Ana Souza", prioridadeEmail: ["Bruno Quintanilha", "Carla Dias", "Davi"], empresasEngenharia: ["Fornecedor B"] },
  gestaoFel: null,
}

describe("rotulo", () => {
  it("monta os textos de tela pelos nomes da configuração", () => {
    expect(rotulo("comEmpresa", CFG)).toBe("Com a Empresa Exemplo")
    expect(rotulo("comContratada", CFG)).toBe("Com a Contratada Exemplo")
    expect(rotulo("empresa", CFG)).toBe("Empresa Exemplo")
    expect(rotulo("contratada", CFG)).toBe("Contratada Exemplo")
    expect(rotulo("demandas", CFG)).toBe("Fornecedor A")
    expect(rotulo("alocados", CFG)).toBe("Alocados Contratada Exemplo")
    expect(rotulo("portalContratada", CFG)).toBe("portal da Contratada Exemplo")
  })

  it("sem argumento usa a configuração carregada", () => {
    definirConfigPublica({ ...CFG, empresa: { ...CFG.empresa, nome: "Outra" } })
    expect(rotulo("comEmpresa")).toBe("Com a Outra")
    expect(config().empresa.nome).toBe("Outra")
  })
})

describe("daEmpresa e divisões", () => {
  it("o texto começa com o nome da empresa (padrao), sem diferença de maiúsculas", () => {
    expect(daEmpresa("EMPX", CFG)).toBe(true)
    expect(daEmpresa("Empresa Exemplo Brasil", CFG)).toBe(true)
    expect(daEmpresa("Fornecedor A", CFG)).toBe(false)
    expect(daEmpresa("", CFG)).toBe(false)
  })

  it("divisão da empresa: sigla, traço longo e o nome, como nos dados gravados", () => {
    expect(divisaoDaEmpresa("Área", CFG)).toBe(`EMPX ${TRACO} Área`)
  })

  it("nomes das fontes de dado com a contratada e as demandas da configuração", () => {
    const n = nomesFonte(CFG)
    expect(n.alocados).toBe("Alocados Contratada Exemplo")
    expect(n.demandas).toBe("Fornecedor A")
    expect(n.sap).toBe("SAP")
  })
})
