import { describe, expect, it } from "vitest"
import { STATUS_FECHADO, projetoAtivo, separarProjetos } from "./projetos-ativos.mjs"
import { projetoAtivo as projetoAtivoDaTela } from "../src/lib/projetosHoje"

const tabela = [{ arquivado: true }, { status: "Concluído" }, { status: "Cancelado" }, { status: "Parado" }, { status: "Em andamento" }, {}]

describe("projeto ativo (regra única, 29/11/2026)", () => {
  it("arquivado, concluído e cancelado não são ativos; parado é", () => {
    expect(STATUS_FECHADO).toEqual(["Concluído", "Cancelado"])
    expect(tabela.map(projetoAtivo)).toEqual([false, false, false, true, true, true])
  })
  it("a regra dos coletores é a mesma da tela", () => {
    expect(tabela.map(p => projetoAtivoDaTela(p))).toEqual(tabela.map(projetoAtivo))
  })
  it("separa ativos e fechados; arquivado não entra em nenhum dos dois", () => {
    const ps = [{ id: "a", status: "Em andamento" }, { id: "c", status: "Concluído" }, { id: "z", arquivado: true }]
    expect(separarProjetos(ps)).toEqual({ ativos: [ps[0]], fechados: [ps[1]] })
  })
})
