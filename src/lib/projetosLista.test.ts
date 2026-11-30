import { describe, expect, it } from "vitest"
import type { Projeto } from "./tipos"
import { assinaturaFiltros, filtrarProjetos, pesoPrioridade, slugAba } from "./projetosLista"

const base = { criadoEm: "", atualizadoEm: "" }
const projetos: Projeto[] = [
  { id: "p_1", nome: "Zeta", fase: "Execução", status: "Em andamento", responsavel: "Ana", area: "Geral", tags: ["gás"], fast: 77, ...base },
  { id: "p_2", nome: "Alfa", fase: "Ideia", status: "Planejado", responsavel: "Bia", descricao: "troca dos medidores", ...base },
  { id: "p_3", nome: "Velho", fase: "Encerrado", arquivado: true, ...base },
]

describe("lista de projetos", () => {
  it("esconde arquivados por padrão, filtra por fase/status/responsável/área e ordena por nome", () => {
    expect(filtrarProjetos(projetos, {}, false).map(p => p.nome)).toEqual(["Alfa", "Zeta"])
    expect(filtrarProjetos(projetos, {}, true).map(p => p.nome)).toEqual(["Alfa", "Velho", "Zeta"])
    expect(filtrarProjetos(projetos, { fase: "Ideia" }, false).map(p => p.id)).toEqual(["p_2"])
    expect(filtrarProjetos(projetos, { status: "Em andamento", responsavel: "Ana", area: "Geral" }, false).map(p => p.id)).toEqual(["p_1"])
  })
  it("busca em nome, tag, #fast, descrição e no texto extra (notas)", () => {
    expect(filtrarProjetos(projetos, { texto: "gás" }, false).map(p => p.id)).toEqual(["p_1"])
    expect(filtrarProjetos(projetos, { texto: "#77" }, false).map(p => p.id)).toEqual(["p_1"])
    expect(filtrarProjetos(projetos, { texto: "medidores" }, false).map(p => p.id)).toEqual(["p_2"])
    expect(filtrarProjetos(projetos, { texto: "ata de kickoff" }, false, p => (p.id === "p_2" ? "Ata de kickoff com a Contratada Exemplo" : undefined)).map(p => p.id)).toEqual(["p_2"])
    expect(filtrarProjetos(projetos, { texto: "nada" }, false)).toEqual([])
  })
  it("assinatura ignora vazios e a ordem das chaves", () => {
    expect(assinaturaFiltros({ fase: "Ideia", texto: "", status: undefined })).toBe(assinaturaFiltros({ fase: "Ideia" }))
    expect(assinaturaFiltros({ texto: "a", fase: "Ideia" })).toBe(assinaturaFiltros({ fase: "Ideia", texto: "a" }))
    expect(assinaturaFiltros({ fase: "Ideia" })).not.toBe(assinaturaFiltros({ fase: "FEL 1" }))
  })
  it("slug da sub-aba e peso da prioridade", () => {
    expect(slugAba("Linha do tempo")).toBe("linha-do-tempo")
    expect(slugAba("Histórico")).toBe("historico")
    expect([pesoPrioridade("Alta"), pesoPrioridade("Média"), pesoPrioridade("Baixa"), pesoPrioridade(undefined)]).toEqual([1, 2, 3, null])
  })
})
