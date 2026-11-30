import { describe, expect, it } from "vitest"
import type { Projeto } from "./tipos"
import { chaveItem, gateDoProjeto, gatePassagem } from "./checklist"

const base = { criadoEm: "2026-10-01T00:00:00Z", atualizadoEm: "2026-10-01T00:00:00Z" }
const p = (x: Partial<Projeto> = {}): Projeto => ({ id: "p_1", nome: "NR20", fase: "FEL 3", ...base, ...x })
const tap = { pep: "504-M.99.9.00008", tipo: "TAP" as const, item: "000-U-XXX-0104", concluido: true }

describe("checklist do gate", () => {
  it("a fase escolhe o gate; Encerrado não tem próximo", () => {
    expect(gateDoProjeto(p({ fase: "FEL 1" }), { termos: [], orcamento: 0 })?.id).toBe("fel2")
    expect(gateDoProjeto(p({ fase: undefined }), { termos: [], orcamento: 0 })?.id).toBe("fel1")
    expect(gateDoProjeto(p({ fase: "Encerrado" }), { termos: [], orcamento: 0 })).toBeNull()
  })
  it("passagem: confere sozinha PEP, TAP aprovado, orçamento, cronograma, pasta, objetivos e equipe; o resto é marcado", () => {
    const vazio = gatePassagem(p(), { termos: [], orcamento: 0 })
    expect(vazio.pronto).toBe(false)
    expect(vazio.faltam).toBe(13)
    const completo = p({
      pep: "504-M.99.9.00008", cronograma: "NR20.mpp", pasta: "2026 - NR20", objetivos: "Adequar",
      equipe: [{ pessoaId: "a", funcao: "Consultor (coordenador do projeto)" }, { pessoaId: "b", funcao: "Líder de Implantação" }, { pessoaId: "c", funcao: "Cliente interno – Operação" }],
      checklist: Object.fromEntries(["escopo-validado", "riscos", "montadora", "materiais"].map(i => [chaveItem("passagem", i), true])),
    })
    const g = gatePassagem(completo, { termos: [tap], orcamento: 145000 })
    expect(g.itens.filter(i => !i.ok)).toEqual([])
    expect(g.pronto).toBe(true)
    expect(g.itens.filter(i => i.auto)).toHaveLength(9)
  })
  it("TAP só emitido (não aprovado) conta para FEL 2, não para a passagem", () => {
    const emitido = { ...tap, concluido: false }
    expect(gateDoProjeto(p({ fase: "FEL 1" }), { termos: [emitido], orcamento: 0 })?.itens.find(i => i.id === "tap-emitido")?.ok).toBe(true)
    expect(gatePassagem(p(), { termos: [emitido], orcamento: 0 }).itens.find(i => i.id === "tap-aprovado")?.ok).toBe(false)
  })
})
