import { describe, expect, it } from "vitest"
import { acharPessoa, novosNaEquipe, pessoasDoProjetoGd, sincronizarEquipesGd } from "./equipe-greendocs.mjs"
import { acharPessoa as acharPessoaDaTela } from "../src/lib/pessoas"

const pessoa = (id, nome, extra = {}) => ({ id, nome, criadoEm: "", atualizadoEm: "", ...extra })
const CAD = [
  pessoa("p1", "Gustavo Lima Prado", { empresa: "EMPX" }),
  pessoa("p2", "Renato Augusto Quintela", { outrosNomes: ["RENATO A QUINTELA"] }),
  pessoa("p3", "Elton da Silva Sales", { empresa: "Contratada Exemplo" }),
  pessoa("p4", "Ana Paula Lima"), pessoa("p5", "Ana Paula Souza"),
]

describe("achar a pessoa no cadastro: a mesma regra da tela (29/11/2026)", () => {
  it.each(["Gustavo Lima Prado", "gustavo lima prado", "RENATO A QUINTELA", "Renato Quintela", "Elton Sales", "Ana Paula", "Fulano de Tal", "Gustavo", "Elton da Silva Sales (Empx Brasil)"])("%s", nome => {
    expect(acharPessoa(nome, CAD)?.id).toBe(acharPessoaDaTela(nome, CAD)?.id)
  })
})

describe("quem está com documento ou já mexeu (29/11/2026)", () => {
  const projeto = { id: "h2", nome: "Queima", pep: "504-E.99.9.00001", greendocsProjetos: ["AX-9002-Sistema de Queima"] }
  const snap = {
    itens: [
      { bloco: "C", projeto: "504 - E.99.9.00001.381 - Queima", comQuem: "Gustavo Lima Prado, Ivo Mendonca", empresa: "EMPX", participantes: [{ nome: "Elton da Silva Sales", empresa: "Contratada Exemplo" }] },
      { bloco: "C", projeto: "AX-9002-Sistema de Queima", comQuem: "Bia Costa Lima", empresa: "TAU MONTAGENS" },
      { bloco: "C", projeto: "Outro projeto", comQuem: "Zé Ninguém Silva", empresa: "EMPX" },
      { bloco: "A", projeto: "504 - E.99.9.00001.381 - Queima", comQuem: "Ana Souza", empresa: "EMPX" },
      { bloco: "C", projeto: "504 - E.99.9.00001.381 - Queima", comQuem: "?", empresa: "EMPX" },
      { bloco: "C", projeto: "504 - E.99.9.00001.381 - Queima", comQuem: "Ana Souza, Notificador", empresa: "EMPX" },
    ],
    participantesConcluidos: { "AX-9002-Sistema de Queima": [{ nome: "Celso Paiva Neto", empresa: "Contratada Exemplo" }], "Outro projeto": [{ nome: "Não Entra Aqui", empresa: "EMPX" }] },
  }
  it("pendentes (com quem), quem já mexeu (participantes) e concluídos dos projetos do GreenDocs ligados; sem o usuário, sem ? e sem nome de uma palavra", () => {
    // decisão do usuário: da EMPX cada pessoa; do fornecedor um cartão só, com o nome da empresa
    expect(pessoasDoProjetoGd(projeto, snap)).toEqual([
      { nome: "Gustavo Lima Prado", empresa: "EMPX" },
      { nome: "Ivo Mendonca", empresa: "EMPX" },
      { nome: "Contratada Exemplo", empresa: "Contratada Exemplo", fornecedor: true },
      { nome: "TAU MONTAGENS", empresa: "TAU MONTAGENS", fornecedor: true },
    ])
  })
  it("fornecedor sem nome no GreenDocs (\"Fornecedor\") não vira cartão", () => {
    const s = { itens: [{ bloco: "C", projeto: "AX-9002-Sistema de Queima", comQuem: "Pedro Alves Lima", empresa: "Fornecedor" }] }
    expect(pessoasDoProjetoGd(projeto, s)).toEqual([])
  })
})

describe("novosNaEquipe: entra sozinho, marcado; nunca tira; não volta quem foi tirado", () => {
  const nomes = [{ nome: "Gustavo Lima Prado", empresa: "EMPX" }, { nome: "RENATO A QUINTELA", empresa: "EMPX" }, { nome: "Ivo Mendonca", empresa: "EMPX" }, { nome: "Elton Sales", empresa: "Contratada Exemplo" }]
  it("acha no cadastro (inclusive por outro nome), cria quem falta, não duplica quem já está, respeita os recusados", () => {
    const projeto = { id: "h2", equipe: [{ pessoaId: "p1", funcao: "Consultor" }], equipeRecusados: ["p3"] }
    expect(novosNaEquipe(projeto, CAD, nomes)).toEqual({
      entram: ["p2"],
      criar: [{ nome: "Ivo Mendonca", empresa: "EMPX" }],
      duvida: [],
    })
  })
  it("projeto sem equipe ainda: os achados entram; nome que casa com 2 pessoas fica em dúvida (não cria duplicata)", () => {
    expect(novosNaEquipe({ id: "x" }, CAD, [{ nome: "Ana Paula", empresa: "EMPX" }, { nome: "Gustavo Lima Prado", empresa: "EMPX" }])).toEqual({
      entram: ["p1"],
      criar: [],
      duvida: ["Ana Paula"],
    })
  })
})

describe("sincronizarEquipesGd (armazém de mentira)", () => {
  it("cria a pessoa nova uma vez só mesmo citada em dois projetos; grava só quem mudou; ignora projeto inativo", async () => {
    const dados = {
      projetos: [
        { id: "a", nome: "A", pep: "504-E.99.9.00002", atualizadoEm: "v1" },
        { id: "b", nome: "B", greendocsProjetos: ["AX-9-Projeto B"], equipe: [{ pessoaId: "p1" }], atualizadoEm: "v1" },
        { id: "c", nome: "C", greendocsProjetos: ["AX-9-Projeto B"], status: "Concluído", atualizadoEm: "v1" },
      ],
      pessoas: [{ id: "p1", nome: "Gustavo Lima Prado" }],
    }
    let n = 0
    const salvos = []
    // mesma forma do armazém de verdade (server/armazem.mjs): não tem criar; salvar sem id cria (19:55 de 29/11 o
    // teste usava um criar que não existe e a sincronização falhou de verdade com "armazem.criar is not a function")
    const criados = []
    const armazem = {
      listar: async c => ({ registros: dados[c] }),
      salvar: async (c, x, versao) => {
        if (!x.id) { criados.push(x); return { id: `novo${++n}`, ...x } }
        salvos.push({ c, id: x.id, versao, equipe: x.equipe }); return x
      },
    }
    expect(Object.keys(armazem).sort()).toEqual(["listar", "salvar"])
    const snap = { itens: [
      { bloco: "C", projeto: "504 - E.99.9.00002 - Medição", comQuem: "Maria Clara Souza", empresa: "Contratada Exemplo" },
      { bloco: "C", projeto: "AX-9-Projeto B", comQuem: "Maria Clara Souza, Gustavo Lima Prado", empresa: "EMPX" },
    ] }
    const r = await sincronizarEquipesGd(armazem, snap, { ativo: p => p.status !== "Concluído" })
    expect(r).toMatchObject({ projetos: 2, entraram: 2, criadas: 2 })
    expect(criados).toEqual([
      { nome: "Contratada Exemplo", empresa: "Contratada Exemplo", origem: "greendocs", cargo: "Fornecedor (equipe no GreenDocs)" },
      { nome: "Maria Clara Souza", empresa: "EMPX", origem: "greendocs" },
    ])
    expect(salvos.map(s => [s.id, s.versao, s.equipe])).toEqual([
      ["a", "v1", [{ pessoaId: "novo1", origem: "greendocs" }]],
      ["b", "v1", [{ pessoaId: "p1" }, { pessoaId: "novo2", origem: "greendocs" }]],
    ])
  })
})

describe("conta de sistema não é pessoa (29/11/2026: \"Serviço Greendocs\" entrou no organograma do Queima de H2)", () => {
  it("Serviço Greendocs e parecidos ficam de fora", () => {
    const projeto = { id: "x", greendocsProjetos: ["AX-1"] }
    const snap = { itens: [{ bloco: "C", projeto: "AX-1", comQuem: "Serviço Greendocs, Servico GreenDocs, Gustavo Lima Prado", empresa: "EMPX", participantes: [{ nome: "Serviço Greendocs", empresa: "EMPX" }] }] }
    expect(pessoasDoProjetoGd(projeto, snap)).toEqual([{ nome: "Gustavo Lima Prado", empresa: "EMPX" }])
  })
})
