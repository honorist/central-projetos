import { describe, expect, it } from "vitest"
import type { Projeto, Snapshots } from "./tipos"
import { ligadosDoProjeto, sugerirProjetosGd } from "./greendocsSugestoes"
import { docsDoProjeto } from "./vinculos"

const p = (x: Partial<Projeto>) => ({ id: "p", nome: "P", criadoEm: "", atualizadoEm: "", ...x }) as Projeto
// nomes reais do GreenDocs em 29/11/2026
const CATALOGO = [
  { nome: "504 - E.99.9.00001.381 - AX-9002-Sistema de Queima de Hidrogênio Forno de Cal G1", itens: 350 },
  { nome: "504 - E.99.9.00001.381 - Queima de Hidrogênio - Forno de Cal", itens: 262 },
  { nome: "AX-9002-Sistema de Queima de Hidrogênio Forno de Cal G1", itens: 153 },
  { nome: "NR-10", itens: 131 },
  { nome: "AX-9001-ADEQUAÇÃO DE NR10 S-179", itens: 22 },
  { nome: "504-M.99.9.00005 NR10 - Instalação de Adequações (Fase 4/4)", itens: 18 },
  { nome: "Projeto Engenharia", itens: 2945 },
  { nome: "Não foram revisados", itens: 1580 },
  { nome: "Sistema de Aspersão", itens: 55 },
  { nome: "504 - E.99.9.00002 - Estação de Reforma da casa de bombas", itens: 119 },
  { nome: "Migração da Comunicação do Precipitador do Forno de Cal", itens: 2 },
]
const H2 = p({ id: "h2", nome: "Secagem de Ar na Torre Norte", pep: "504-E.99.9.00001" })

describe("projetos do GreenDocs ligados ao projeto (29/11/2026)", () => {
  it("ligados: pelo PEP (fixos) e os que o usuário ligou", () => {
    expect(ligadosDoProjeto(p({ ...H2, greendocsProjetos: ["AX-9002-Sistema de Queima de Hidrogênio Forno de Cal G1"] }), CATALOGO)).toEqual([
      { nome: "504 - E.99.9.00001.381 - AX-9002-Sistema de Queima de Hidrogênio Forno de Cal G1", itens: 350, porPep: true },
      { nome: "504 - E.99.9.00001.381 - Queima de Hidrogênio - Forno de Cal", itens: 262, porPep: true },
      { nome: "AX-9002-Sistema de Queima de Hidrogênio Forno de Cal G1", itens: 153, porPep: false },
    ])
  })
})

describe("sugerirProjetosGd", () => {
  it("Queima de H2: sugere o AX-9002 sem PEP pelo código AX que está no nome ligado pelo PEP", () => {
    const s = sugerirProjetosGd(H2, CATALOGO)
    expect(s[0]).toMatchObject({ nome: "AX-9002-Sistema de Queima de Hidrogênio Forno de Cal G1", itens: 153 })
    expect(s[0].motivo).toMatch(/AX-9002/)
  })
  it("palavras genéricas não bastam: o \"NR-10\" sozinho e \"Projeto Engenharia\" não aparecem para o NR 10 de Cidade Exemplo", () => {
    const nr10 = p({ id: "nr10", nome: "NR 10 - Programa de adequação Cidade Exemplo", pep: "504-M.99.9.00009" })
    const nomes = sugerirProjetosGd(nr10, CATALOGO).map(x => x.nome)
    expect(nomes).not.toContain("NR-10")
    expect(nomes).not.toContain("Projeto Engenharia")
    expect(nomes).not.toContain("Não foram revisados")
  })
  it("nome parecido (2 palavras que importam) sugere; 1 só não", () => {
    const mg = p({ id: "mg", nome: "Reforma da casa de bombas" })
    expect(sugerirProjetosGd(mg, CATALOGO).map(x => x.nome)).toContain("504 - E.99.9.00002 - Estação de Reforma da casa de bombas")
    const forno = p({ id: "f", nome: "Forno novo" })
    expect(sugerirProjetosGd(forno, CATALOGO).map(x => x.nome)).not.toContain("Migração da Comunicação do Precipitador do Forno de Cal")
  })
  it("ligados e recusados não voltam a ser sugeridos", () => {
    const ja = p({ ...H2, greendocsProjetos: ["AX-9002-Sistema de Queima de Hidrogênio Forno de Cal G1"] })
    expect(sugerirProjetosGd(ja, CATALOGO).map(x => x.nome)).not.toContain("AX-9002-Sistema de Queima de Hidrogênio Forno de Cal G1")
    const nao = p({ ...H2, greendocsRecusados: ["AX-9002-Sistema de Queima de Hidrogênio Forno de Cal G1"] })
    expect(sugerirProjetosGd(nao, CATALOGO).map(x => x.nome)).not.toContain("AX-9002-Sistema de Queima de Hidrogênio Forno de Cal G1")
  })
})

describe("docsDoProjeto com projeto do GreenDocs ligado sem PEP", () => {
  it("entram os documentos do projeto ligado", () => {
    const gd = { itens: [
      { item: "A1", bloco: "C", projeto: "AX-9002-Sistema de Queima de Hidrogênio Forno de Cal G1" },
      { item: "B1", bloco: "C", projeto: "Outro projeto" },
    ] } as unknown as Snapshots["greendocs"]
    const ligado = p({ id: "x", nome: "Queima", greendocsProjetos: ["ax-9002-sistema de queima de hidrogênio forno de cal g1"] })
    expect(docsDoProjeto(ligado, gd).map(d => d.item)).toEqual(["A1"])
  })
})
