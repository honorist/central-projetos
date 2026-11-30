import { describe, expect, it } from "vitest"
import type { GdItem, Pessoa, Projeto } from "./tipos"
import { acharPessoa, casaNome, divisaoDe, emailsDe, juntarImportacao, limparNome, sugerirDivisao } from "./pessoas"
import { arvoreDaColuna, corDaEmpresa, fechaLaco, layoutOrganograma, svgOrganograma } from "./organograma"
import { ccDaArea, type ItemReport } from "./reportMensal"
import { montarCobranca } from "./cobranca"

const base = { criadoEm: "2026-10-01T00:00:00Z", atualizadoEm: "2026-10-01T00:00:00Z" }
const pessoa = (id: string, x: Partial<Pessoa>): Pessoa => ({ id, nome: "?", ...base, ...x })
const cadastro = [
  pessoa("u_1", { nome: "Renato Augusto Quintela", email: "renato.quintela@exemplo.com", empresa: "EMPX" }),
  pessoa("u_2", { nome: "Vera Lacerda", outrosNomes: ["Vera L. Matos"], empresa: "Fornecedor B" }),
  pessoa("u_3", { nome: "Juvenal Arantes Peixoto Rios", outrosNomes: ["JULIO"], empresa: "Contratada Exemplo" }),
  pessoa("u_4", { nome: "Ana Paula Souza" }),
  pessoa("u_5", { nome: "Ana Paula Silva" }),
]

describe("divisão das pessoas", () => {
  it("sugere pela área antiga, pelo cargo e pela empresa; a do cadastro vale", () => {
    expect(sugerirDivisao({ area: "Segurança", empresa: "Fornecedor B" })).toBe("Implantação")
    expect(sugerirDivisao({ cargo: "Supervisor de projetos", empresa: "Fornecedor B" })).toBe("Implantação")
    expect(sugerirDivisao({ cargo: "Especialista de compras", empresa: "EMPX" })).toBe("EMPX – Suprimentos")
    expect(sugerirDivisao({ cargo: "Consultor", empresa: "EMPX" })).toBe("Engenharia")
    expect(sugerirDivisao({ cargo: "Operador" })).toBeUndefined()
    expect(divisaoDe(pessoa("x", { nome: "X", empresa: "EMPX", divisao: "EMPX – Área" }))).toBe("EMPX – Área")
  })
})

describe("cadastro de pessoas: achar o nome que vem dos sistemas", () => {
  it("por e-mail, nome sem acento, outro nome, nome curto e o texto do SAP", () => {
    expect(acharPessoa("RENATO.QUINTELA@exemplo.com", cadastro)?.id).toBe("u_1")
    expect(acharPessoa("juvenal arantes peixoto rios", cadastro)?.id).toBe("u_3")
    expect(acharPessoa("Vera L. Matos", cadastro)?.id).toBe("u_2")
    expect(acharPessoa("Julio", cadastro)?.id).toBe("u_3") // uma palavra: só pelo outro nome exato
    expect(acharPessoa("Renato Quintela", cadastro)?.id).toBe("u_1")
    expect(acharPessoa("GE com Renato Augusto Quintela", cadastro)?.id).toBe("u_1")
    expect(acharPessoa("Renato Quintela (Empx Brasil) <rq@x.com>", cadastro)?.id).toBe("u_1")
  })
  it("não chuta: uma palavra sem outro nome, ou dois candidatos, é ninguém", () => {
    expect(acharPessoa("Renato", cadastro)).toBeUndefined()
    expect(acharPessoa("Ana Paula", cadastro)).toBeUndefined()
    expect(acharPessoa("Fulano de Tal", cadastro)).toBeUndefined()
    expect(casaNome("Renato Quintela", "Renato Augusto Quintela")).toBe(true)
    expect(limparNome("GC com João Silva")).toBe("João Silva")
  })
  it("importação: junta quem já existe (só o que falta e os outros nomes), não duplica", () => {
    const r = juntarImportacao(cadastro, [
      { nome: "Renato Quintela", cargo: "Gerente de engenharia", origem: "organograma" },
      { nome: "Lennon", outrosNomes: ["Leandro Falcao"], origem: "greendocs" },
      { nome: "lennon", cargo: "Projetista", origem: "organograma" },
    ])
    expect(r.atualizar).toHaveLength(1)
    expect(r.atualizar[0]).toMatchObject({ id: "u_1", cargo: "Gerente de engenharia", outrosNomes: ["Renato Quintela"] })
    expect(r.novos).toEqual([{ nome: "Lennon", outrosNomes: ["Leandro Falcao"], origem: "greendocs", cargo: "Projetista" }])
  })
  it("e-mails de uma lista de nomes (quem não tem volta à parte)", () => {
    expect(emailsDe(["Renato Quintela", "Vera L. Matos"], cadastro)).toEqual({ emails: ["renato.quintela@exemplo.com"], sem: ["Vera L. Matos"] })
  })
})

describe("organograma do projeto", () => {
  const equipe = [
    { pessoaId: "u_1", area: "Engenharia" as const, funcao: "Consultor (coordenador do projeto)", pessoa: cadastro[0] },
    { pessoaId: "u_2", area: "Engenharia" as const, reportaA: "u_1", pessoa: cadastro[1] },
    { pessoaId: "u_3", area: "Engenharia" as const, reportaA: "u_2", pessoa: cadastro[2] },
    { pessoaId: "u_4", area: "Operação" as const, reportaA: "u_1", pessoa: cadastro[3] }, // chefe em outra coluna: vira topo
  ]
  it("árvore por coluna, chefe de outra coluna vira topo, e laço é recusado", () => {
    const eng = arvoreDaColuna(equipe, "Engenharia")
    expect(eng.map(n => n.membro.pessoaId)).toEqual(["u_1"])
    expect(eng[0].filhos[0].filhos[0].membro.pessoaId).toBe("u_3")
    expect(arvoreDaColuna(equipe, "Operação").map(n => n.membro.pessoaId)).toEqual(["u_4"])
    expect(fechaLaco(equipe, "u_1", "u_3")).toBe(true) // u_3 responde (via u_2) a u_1
    expect(fechaLaco(equipe, "u_3", "u_1")).toBe(false)
  })
  it("árvore de cima para baixo: chefe centrado sobre a equipe, pente de ligação, áreas lado a lado", () => {
    const l = layoutOrganograma(equipe)
    expect(l.caixas).toHaveLength(4)
    const [a, b, c] = l.caixas
    // cadeia u_1 → u_2 → u_3: um embaixo do outro, mesma coluna
    expect(b.y).toBeGreaterThan(a.y)
    expect(c.y).toBeGreaterThan(b.y)
    expect(b.x).toBe(a.x)
    expect(l.linhas).toHaveLength(4) // dois chefes, cada um com a descida e a entrada no filho
    // dois subordinados: lado a lado, chefe no meio, barra horizontal entre eles
    const dois = layoutOrganograma([equipe[0], { ...equipe[1] }, { ...equipe[2], reportaA: "u_1" }])
    const [chefe, f1, f2] = dois.caixas
    expect(f1.y).toBe(f2.y)
    expect(f2.x).toBeGreaterThan(f1.x)
    expect(chefe.x + chefe.w / 2).toBeCloseTo((f1.x + f2.x + f2.w) / 2)
    expect(dois.linhas.some(s => s.y1 === s.y2 && s.x1 < s.x2)).toBe(true)
    // as quatro áreas lado a lado, sem se sobrepor
    expect(l.colunas.map(c => c.area)).toEqual(["Engenharia", "Operação", "Manutenção", "Segurança"])
    for (let i = 1; i < l.colunas.length; i++) expect(l.colunas[i].x).toBeGreaterThanOrEqual(l.colunas[i - 1].x + l.colunas[i - 1].w)
    expect(corDaEmpresa("Fornecedor B").forte).toBe("#2E9E48")
    expect(corDaEmpresa("Fornecedor X").forte).toBe("#6B7280")
    const svg = svgOrganograma(l, "Equipe <teste>")
    expect(svg).toContain("Equipe &lt;teste&gt;")
    expect(svg).toContain("OPERAÇÃO")
  })
})

describe("pessoas no report e nas cobranças", () => {
  it("Cc do report: e-mails das divisões da empresa (não da engenharia), sem repetir o que já está", () => {
    const p = { id: "p_1", nome: "X", ...base, equipe: [{ pessoaId: "u_1" }, { pessoaId: "u_9" }, { pessoaId: "u_5" }] } as Projeto
    const cad = [pessoa("u_1", { nome: "Op Um", email: "op@exemplo.com", divisao: "EMPX – Área" }), pessoa("u_9", { nome: "Man Dois", email: "man@exemplo.com", divisao: "EMPX – Manutenção" }), pessoa("u_5", { nome: "Eng Tres", email: "eng@exemplo.com", divisao: "Engenharia" })]
    const itens = [{ projeto: p }] as unknown as ItemReport[]
    expect(ccDaArea(itens, cad, "cliente@exemplo.com; OP@exemplo.com")).toEqual(["man@exemplo.com"])
  })
  it("cobrança: o Para sai com os e-mails do cadastro e avisa quem ficou sem", () => {
    const doc = { item: "D-1", titulo: "Doc", bloco: "C", diasParado: 9 } as unknown as GdItem
    const c = montarCobranca({ projeto: "NR20", empresa: "EMPX", pessoas: ["Renato Quintela", "Vera L. Matos"], docs: [doc], cadastro })
    expect(c.para).toBe("renato.quintela@exemplo.com; Vera L. Matos")
    expect(c.aviso).toMatch(/Vera L\. Matos/)
    expect(montarCobranca({ projeto: "NR20", empresa: "Contratada Exemplo", pessoas: ["Vera L. Matos"], docs: [doc], cadastro }).para).toBe("")
  })
})
