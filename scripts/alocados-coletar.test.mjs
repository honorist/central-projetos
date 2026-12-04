import { describe, expect, it } from "vitest"
import { montar, prioridadeValidada, ultimaObservacao } from "./alocados-coletar.mjs"
import { definirConfig, obterConfig } from "../server/config.mjs"

describe("alocados-coletar", () => {
  it("prioridade validada vem da observação ou da nota fixada, não do campo priority", () => {
    expect(prioridadeValidada({ priority: "High Priority", observacoes: "" })).toBe(false)
    expect(prioridadeValidada({ observacoes: "21/10 PRIORIDADE validada com o Renato" })).toBe(true)
    expect(prioridadeValidada({ pinnedNote: "Prioridade" })).toBe(true)
  })
  it("última linha das observações", () => {
    expect(ultimaObservacao({ obs: "01/10 iniciado\n\n20/10 aguardando operador\n" })).toBe("20/10 aguardando operador")
  })
  it("ativas em projetos e concluídas recentes à parte", () => {
    const r = montar([
      { id: 1, name: "A", status: "Em Execução" },
      // "entrega" é a data prevista da Contratada Exemplo; a conclusão vem da alteração do registro no portal
      { id: 2, name: "B", status: "Concluído", entrega: "2026-09-28", _alteradoEm: "2026-10-19T12:28:57Z" },
      { id: 3, name: "C", status: "Concluído", entrega: "2026-11-03", _alteradoEm: "2026-09-25T18:52:08Z" },
      { id: 4, name: "D", status: "Cancelado" },
    ], new Date("2026-10-22T12:00:00"))
    expect(r.projetos.map(p => p.id)).toEqual(["1"])
    expect(r.concluidos.map(p => [p.id, p.concluidoEm])).toEqual([["2", "19/10/2026"]])
  })
  it("o responsável da empresa vem do campo do portal dito na configuração (contratada.campoResponsavel)", () => {
    const campo = obterConfig().contratada.campoResponsavel
    const r = montar([{ id: 1, name: "A", status: "Em Execução", [campo]: "Ana Souza" }], new Date("2026-10-22T12:00:00"))
    expect(r.projetos[0].responsavelEmpresa).toBe("Ana Souza")
    const outro = { ...obterConfig(), contratada: { ...obterConfig().contratada, campoResponsavel: "quemPediu" } }
    definirConfig(outro)
    try {
      const r2 = montar([{ id: 1, name: "A", status: "Em Execução", quemPediu: "Bruno Quintanilha", [campo]: "não é este" }], new Date("2026-10-22T12:00:00"))
      expect(r2.projetos[0].responsavelEmpresa).toBe("Bruno Quintanilha")
    } finally { definirConfig(null) }
  })
})

import { conferidorDeAlocadoSumido } from "./alocados-coletar.mjs"

describe("atividade que sumiu da lista do portal é conferida pelo id (29/11/2026)", () => {
  const velho = { id: "321", nome: "Isométrico", status: "Em andamento" }
  it("404: sai", async () => {
    expect(await conferidorDeAlocadoSumido(async () => { throw new Error("Alocados -> 404") })(velho)).toEqual({ estado: "inexistente" })
  })
  it("ainda ativa: volta atualizada", async () => {
    const r = await conferidorDeAlocadoSumido(async () => ({ id: "321", name: "Isométrico", status: "Em andamento", completion: 40 }))(velho)
    expect(r.estado).toBe("atual")
    expect(r.item).toMatchObject({ id: "321", nome: "Isométrico", avanco: 40 })
  })
  it("concluída ou cancelada: sai da lista de ativas", async () => {
    expect(await conferidorDeAlocadoSumido(async () => ({ id: "321", status: "Concluído" }))(velho)).toEqual({ estado: "inexistente" })
  })
  it("outro erro sobe", async () => {
    await expect(conferidorDeAlocadoSumido(async () => { throw new Error("Alocados -> 500") })(velho)).rejects.toThrow(/500/)
  })
})
