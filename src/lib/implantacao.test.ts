import { describe, expect, it } from "vitest"
import type { Projeto, ResumoCronograma, Snapshots } from "./tipos"
import { dadosAtaImplantacao } from "./implantacao"

const base = { criadoEm: "2026-10-01T00:00:00Z", atualizadoEm: "2026-10-01T00:00:00Z" }
const projeto = (x: Partial<Projeto> = {}): Projeto => ({ id: "p_1", nome: "Adequação NR20", pep: "504-M.99.9.00008", responsavel: "Ana Souza", inicio: "2026-01-05", fim: "2026-12-31", objetivos: "Adequar 19 equipamentos.\n\nEm área classificada.", ...base, ...x })
const sap = {
  data: "2026-10-26", cambio: { usdBrl: 5.5 },
  peps: [{ pep: "504-M.99.9.00008", budget: 145000, real: 87568, compromisso: 29812, saldo: 0, moeda: "USD" }],
  pedidos: [
    { pedido: "3699999012", pep: "504-M.99.9.00008", descricao: "SEDE Contratada Exemplo", fornecedor: "CONTRATADA EXEMPLO ENGENHARIA", realUsd: 0, compromissoUsd: 2613 },
    { pedido: "3699999007", pep: "504-M.99.9.00008", descricao: "Serviços NR-20", fornecedor: "SIGMA (nome do Notion)", realUsd: 87567, compromissoUsd: 27198 },
  ],
  rcs: [],
} as unknown as Snapshots["sap"]
const snaps = { sap, zeev: null, greendocs: null, alocados: null, engv10: null, outlook: null } as Snapshots
const crono = { marcos: [{ nome: "Data Book entregue", data: "2026-12-15", concluido: false }], curvaPrevista: [] } as unknown as ResumoCronograma

describe("ata de passagem para a implantação (dados)", () => {
  it("preenche cabeçalho, equipe, contratada, escopo, datas e compras com o que a Central sabe", () => {
    const { celulas } = dadosAtaImplantacao(projeto(), snaps, crono, "2026-10-27")
    const lista = celulas["Lista de presença"], ata = celulas["Ata de reunião"]
    expect(lista).toMatchObject({ G4: "27/10/2026", D5: "Ana Souza", D6: "504-M.99.9.00008 – Adequação NR20", B7: "CAPEX 2099" })
    expect(ata.B10).toEqual({ trocar: [["Contratada: xxxxx", "Contratada: SIGMA, CONTRATADA EXEMPLO ENGENHARIA"]] })
    expect(ata.C10).toEqual({ trocar: [["Descrição breve do escopo: xxxxx", "Descrição breve do escopo: Adequar 19 equipamentos.\nEm área classificada."]] })
    const datas = Object.fromEntries((ata.B12 as { trocar: [string, string | undefined][] }).trocar)
    expect(datas["- Numeração do PC: xxxxx"]).toBe("- Numeração do PC: 3699999007 (SIGMA), 3699999012 (CONTRATADA EXEMPLO ENGENHARIA)")
    expect(datas["- Duração do Projeto: xxxxx"]).toBe("- Duração do Projeto: 12 meses")
    expect(datas["- Início Contratual: xxxxx"]).toBe("- Início Contratual: 05/01/2026 (linha de base do cronograma)")
    expect(datas["- Data Book: xxxxx"]).toBe("- Data Book: 15/12/2026")
    expect(datas["- Aceite Final: xxxxx"]).toBeUndefined() // sem marco: fica o xxxxx do modelo
    expect(String(ata.C25)).toContain("Pedido 3699999007: Serviços NR-20 · SIGMA")
    expect(String(ata.C25)).toMatch(/Prazos de entrega: xxxxx$/)
  })
  it("sem SAP nem responsável: só o que dá; o resto fica com o texto do modelo", () => {
    const { celulas } = dadosAtaImplantacao(projeto({ responsavel: undefined, pep: undefined, inicio: undefined, fim: undefined }), { ...snaps, sap: null }, undefined, "2026-10-27")
    expect(celulas["Lista de presença"].D5).toBeUndefined()
    expect(celulas["Lista de presença"].B7).toBeUndefined()
    expect(celulas["Ata de reunião"].C25).toBeUndefined()
    const b9 = celulas["Ata de reunião"].B9 as { trocar: [string, string | undefined][] }
    expect(b9.trocar.every(([, para]) => para === undefined)).toBe(true) // sem equipe: tudo como no modelo
  })
  it("com o organograma: 1.1 com a equipe, 4.1 com os clientes internos e a lista de presença", () => {
    const pessoas = [
      { id: "u_1", nome: "Ana Lima", empresa: "Fornecedor B", email: "ana@x.com", divisao: "Implantação" as const, ...base },
      { id: "u_2", nome: "Bruno Reis", empresa: "EMPX", email: "bruno@exemplo.com", divisao: "EMPX – Área" as const, ...base },
      { id: "u_3", nome: "Carla Dias", empresa: "EMPX", divisao: "EMPX – Manutenção" as const, ...base },
      { id: "u_4", nome: "Davi Melo", empresa: "Fornecedor B", divisao: "Implantação" as const, ...base },
    ]
    const p = projeto({ equipe: [
      { pessoaId: "u_1", funcao: "Líder de Implantação" },
      { pessoaId: "u_2", funcao: "Cliente interno – Operação" },
      { pessoaId: "u_3" },
      { pessoaId: "u_4", funcao: "Técnico de Segurança do Trabalho" },
    ] })
    const { celulas } = dadosAtaImplantacao(p, snaps, undefined, "2026-10-27", pessoas)
    const b9 = Object.fromEntries((celulas["Ata de reunião"].B9 as { trocar: [string, string | undefined][] }).trocar)
    expect(b9["Líder de Implantação: *"]).toBe("Líder de Implantação: Ana Lima")
    expect(b9["Técnico de Segurança do Trabalho: *"]).toBe("Técnico de Segurança do Trabalho: Davi Melo")
    expect(b9["Coordenador de Implantação: *"]).toBeUndefined() // ninguém com a função: fica o do modelo
    const b20 = Object.fromEntries((celulas["Ata de reunião"].B20 as { trocar: [string, string | undefined][] }).trocar)
    expect(b20["Operação: xxxxx (Nome/E-mail)"]).toBe("Operação: Bruno Reis (bruno@exemplo.com)")
    expect(b20["Manutenção: xxxxx (Nome/E-mail)"]).toBe("Manutenção: Carla Dias")
    expect(celulas["Lista de presença"]).toMatchObject({ A11: "Ana Lima", C11: "ana@x.com", F11: "Fornecedor B", A12: "Bruno Reis", A14: "Davi Melo" })
  })
})
