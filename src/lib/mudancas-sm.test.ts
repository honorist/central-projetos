import { describe, expect, it } from "vitest"
import { blocosDaSm } from "./mudancas-sm"

describe("blocos da SM (controle de mudanças, 29/11/2026)", () => {
  it("agrupa nos blocos do formulário, sem os vazios, e o campo novo vai em Outros", () => {
    expect(blocosDaSm({ "Título": "X", "Nova Data": "2026-12-10", "Campo Novo": "y", "Valor da Mudanca $.": "12500" })).toEqual([
      { titulo: "Identificação", linhas: [["Título", "X"]] },
      { titulo: "Custo", linhas: [["Valor da Mudanca $.", "12500"]] },
      { titulo: "Prazo", linhas: [["Nova Data", "2026-12-10"]] },
      { titulo: "Outros", linhas: [["Campo Novo", "y"]] },
    ])
  })
  it("só Título e Justificativa: um bloco, sem zeros", () => {
    const b = blocosDaSm({ "Título": "X", "Justificativa / Motivação": "porque sim" })
    expect(b).toHaveLength(1)
    expect(JSON.stringify(b)).not.toMatch(/"0"/)
  })
})