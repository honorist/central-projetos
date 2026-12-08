import { describe, expect, it } from "vitest"
import { AREAS_EQUIPE, FASES, PRIORIDADES, STATUS_PROJETO, STATUS_TAREFA } from "./listas.ts"

describe("listas fixas do projeto (07/12/2026)", () => {
  it("fases", () => {
    expect(FASES).toEqual(["Ideia", "FEL 1", "FEL 2", "FEL 3", "Execução", "Comissionamento", "Encerrado"])
  })
  it("status do projeto", () => {
    expect(STATUS_PROJETO).toEqual(["Planejado", "Em andamento", "Atenção", "Parado", "Concluído", "Cancelado"])
  })
  it("prioridades", () => {
    expect(PRIORIDADES).toEqual(["Alta", "Média", "Baixa"])
  })
  it("status da tarefa", () => {
    expect(STATUS_TAREFA).toEqual(["A fazer", "Fazendo", "Aguardando", "Feito"])
  })
  it("áreas da equipe", () => {
    expect(AREAS_EQUIPE).toEqual(["Engenharia", "Operação", "Manutenção", "Segurança"])
  })
})
