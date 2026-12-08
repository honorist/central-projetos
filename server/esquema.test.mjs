import { describe, expect, it } from "vitest"
import { VALIDADORES, validarProjeto } from "./esquema.mjs"

describe("esquema do projeto", () => {
  it("aceita um projeto como a tela grava (inclusive os campos do import do Notion)", () => {
    expect(validarProjeto({
      id: "p_1", criadoEm: "2026-10-01T00:00:00Z", atualizadoEm: "2026-10-01T00:00:00Z",
      nome: "Estação", pep: "504-E.99.9.00002", pepsFilhos: ["504-E.99.9.00002.01"], fase: "Execução", status: "Em andamento",
      budget: 1000, inicio: "2026-01-10", fim: "2026-12-20", tags: ["gás"], greendocsChaves: ["504 - E.99.9.00002"],
      notionUrl: "https://www.notion.so/x", chaveImportacao: "https://www.notion.so/x", area: "Geral", arquivado: false,
    })).toBeNull()
  })
  it("recusa campo desconhecido, tipo errado, data fora do formato e valor fora da lista", () => {
    expect(validarProjeto({ nome: "a", foo: 1 })).toBe("campo desconhecido: foo")
    expect(validarProjeto({ nome: "a", budget: "1000" })).toBe("budget: esperado número")
    expect(validarProjeto({ nome: "a", inicio: "10/01/2026" })).toBe("inicio: esperado data AAAA-MM-DD")
    expect(validarProjeto({ nome: "a", fase: "FEL 9" })).toMatch(/^fase: "FEL 9" não é um dos valores aceitos/)
    expect(validarProjeto({ nome: "a", tags: ["x", 2] })).toBe("tags: esperado lista de textos")
    expect(validarProjeto("texto")).toBe("esperado um objeto")
  })
  it("nome vazio não passa; null em qualquer campo passa (é o pedido para apagar o campo)", () => {
    expect(validarProjeto({ nome: "  " })).toBe("nome não pode ficar vazio")
    expect(validarProjeto({ nome: "a", area: null, budget: null })).toBeNull()
    expect(validarProjeto({ fase: "Ideia" })).toBeNull() // PUT parcial sem o nome
  })
  it("marcos da linha do tempo: data, tipo conhecido e texto; nada além disso", () => {
    expect(validarProjeto({ marcos: [{ data: "2026-10-28", tipo: "fase", texto: "Fase: FEL 3 → Execução" }] })).toBeNull()
    expect(validarProjeto({ marcos: [{ data: "28/10/2026", tipo: "fase", texto: "x" }] })).toMatch(/^marcos: cada marco precisa/)
    expect(validarProjeto({ marcos: [{ data: "2026-10-28", tipo: "festa", texto: "x" }] })).toMatch(/^marcos: cada marco precisa/)
    expect(validarProjeto({ marcos: [{ data: "2026-10-28", tipo: "outro", texto: "x", quem: "eu" }] })).toBe("marcos: campo desconhecido quem")
    expect(validarProjeto({ marcos: "fase" })).toBe("marcos: esperado lista de marcos")
  })
  it("projetos, orientações e pedidos de visita têm validador", () => {
    expect(Object.keys(VALIDADORES)).toEqual(["projetos", "orientacoes", "visitas"])
  })
})

describe("campos do GreenDocs no organograma (29/11/2026)", () => {
  it("aceita projetos do GreenDocs ligados e recusados, pessoas tiradas e membro via GreenDocs", () => {
    expect(validarProjeto({ nome: "P", greendocsProjetos: ["AX-9002-..."], greendocsRecusados: ["NR-10"], equipeRecusados: ["p3"], equipe: [{ pessoaId: "p1", origem: "greendocs" }] })).toBeNull()
  })
  it("origem do membro só pode ser greendocs", () => {
    expect(validarProjeto({ nome: "P", equipe: [{ pessoaId: "p1", origem: "outra" }] })).toMatch(/origem/)
  })
})

describe("termo ligado à mão guarda quando foi ligado (08/12/2026)", () => {
  it("aceita ligadoEm", () => {
    expect(validarProjeto({ nome: "P", termosLigados: [{ tipo: "TEP", docId: 9, item: "000-U-XXX-0009", ligadoEm: "2026-12-08T09:00:00.000Z" }] })).toBeNull()
  })
})
