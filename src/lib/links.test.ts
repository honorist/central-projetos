import { describe, expect, it } from "vitest"
import { dadosDoPedido, linksDaTarefa, painelDaRota, projetoDoPep, rotaEmail, rotaPedido, rotaRc } from "./links"
import type { Projeto, SnapshotSap, Snapshots } from "./tipos"

const sap = {
  peps: [],
  rcs: [
    { rc: "101", item: "10", pep: "504-E.99.9.00004.001", valor: 10, pedido: "3600000001" },
    { rc: "102", item: "10", pep: "504-E.99.9.00004.001", valor: 5 },
  ],
  pedidos: [
    { pedido: "3600000001", pep: "504-E.99.9.00004.001", fornecedor: "ACME", rcs: ["101"], compromissoUsd: 7 },
    { pedido: "3600000001", pep: "504-E.99.9.00004.002", fornecedor: "ACME", realUsd: 3 },
    { pedido: "3600000002", pep: "504-E.26.2.00099.001", rcs: ["103"] },
  ],
  contratos: [{ contrato: "4600000009", fornecedorCodigo: "1", os: [], pedidos: 1, totalPedidos: 0, aFornecer: 0,
    itens: [{ pedido: "3600000001", item: "10", data: "01/01/2026", texto: "serviço", eliminado: false, quantidade: 1, preco: 1, valor: 1, moeda: "BRL", aFornecer: 0, rc: "104" }] }],
  statusPedidos: { "3600000001": { pedido: "3600000001", itens: [], situacao: "aberto", sobra: 0, conferidoEm: "2026-11-10" } },
  liberacaoPedidos: { "3600000001": { memorizado: false, liberadas: ["27"], pendentes: [], conferidaEm: "2026-11-10" } },
} as unknown as SnapshotSap

describe("endereço próprio de RC e de pedido", () => {
  it("monta a rota", () => {
    expect(rotaRc("101")).toBe("/rc/101")
    expect(rotaPedido("3600000001")).toBe("/pedido/3600000001")
  })
  it("reconhece a rota de painel e ignora as outras", () => {
    expect(painelDaRota(["rc", "101"])).toEqual({ tipo: "rc", chave: "101" })
    expect(painelDaRota(["pedido", "3600000001"])).toEqual({ tipo: "pedido", chave: "3600000001" })
    expect(painelDaRota(["pessoa", "pe_1"])).toEqual({ tipo: "pessoa", chave: "pe_1" })
    // o id do e-mail no Outlook vem codificado no endereço
    expect(rotaEmail("AB/c+d=")).toBe("/email/AB%2Fc%2Bd%3D")
    expect(painelDaRota(["email", "AB%2Fc%2Bd%3D"])).toEqual({ tipo: "email", chave: "AB/c+d=" })
    expect(painelDaRota(["rc"])).toBeNull()
    expect(painelDaRota(["financeiro"])).toBeNull()
    expect(painelDaRota([])).toBeNull()
  })
})

describe("dadosDoPedido junta o que a coleta já tem do pedido", () => {
  it("partidas por PEP, RCs, situação, liberação e contrato", () => {
    const d = dadosDoPedido(sap, "3600000001")
    expect(d.partidas.map(p => p.pep)).toEqual(["504-E.99.9.00004.001", "504-E.99.9.00004.002"])
    expect(d.rcs).toEqual(["101", "104"])
    expect(d.fornecedor).toBe("ACME")
    expect(d.status?.situacao).toBe("aberto")
    expect(d.liberacao?.liberadas).toEqual(["27"])
    expect(d.contrato?.contrato).toBe("4600000009")
    expect(d.itensContrato).toHaveLength(1)
    expect(d.conhecido).toBe(true)
  })
  it("pedido que a coleta não tem volta vazio e marcado como desconhecido", () => {
    const d = dadosDoPedido(sap, "999")
    expect(d).toMatchObject({ partidas: [], rcs: [], itensContrato: [], conhecido: false })
    expect(dadosDoPedido(null, "999").conhecido).toBe(false)
  })
})

describe("projetoDoPep", () => {
  const projetos = [
    { id: "a", nome: "Arquivado", pep: "504-E.99.9.00004", arquivado: true },
    { id: "b", nome: "Termopares", pep: "504-E.99.9.00004" },
  ] as unknown as Projeto[]
  it("acha o projeto ativo dono do PEP e não inventa quando não há", () => {
    expect(projetoDoPep(projetos, "504-E.99.9.00004.001")?.id).toBe("b")
    expect(projetoDoPep(projetos, "504-E.26.2.00099.001")).toBeUndefined()
    expect(projetoDoPep(projetos, undefined)).toBeUndefined()
  })
})

describe("linksDaTarefa: a origem da tarefa vira link", () => {
  const snaps = {
    greendocs: { itens: [{ item: "000-U-XXX-0104", rev: "0", docId: 555 }, { item: "SEM-ID", rev: "0" }] },
    zeev: { solicitacoes: [], tarefas: [], historico: [{ id: "760613" }] },
  } as unknown as Pick<Snapshots, "greendocs" | "zeev">
  it("RC da chave sap, documento da chave gd e Zeev citado nas notas", () => {
    expect(linksDaTarefa({ chaveOrigem: "sap:109999005:DC", notas: "GE e GC liberados. Zeev 760613." }, snaps)).toEqual([
      { tipo: "rc", id: "109999005", rotulo: "RC 109999005" },
      { tipo: "zeev", id: "760613", rotulo: "Zeev #760613" },
    ])
    expect(linksDaTarefa({ chaveOrigem: "gd:000-U-XXX-0104:0:Aprovação Adicional Gerentes" }, snaps)).toEqual([{ tipo: "doc", id: "555", rotulo: "000-U-XXX-0104" }])
  })
  it("não cria link do que a coleta não tem e não repete o que a reunião já gravou", () => {
    expect(linksDaTarefa({ chaveOrigem: "gd:SEM-ID:0:x", notas: "Zeev 999999" }, snaps)).toEqual([])
    const gravado = [{ tipo: "rc" as const, id: "109999005", rotulo: "RC citada" }]
    expect(linksDaTarefa({ links: gravado, chaveOrigem: "sap:109999005:DC" }, snaps)).toEqual(gravado)
    expect(linksDaTarefa({}, snaps)).toEqual([])
  })
})

describe("link do GreenDocs", () => {
  it("leva ao item no site, no projeto Multi Projetos", async () => {
    const { urlGreendocsItem } = await import("./links")
    expect(urlGreendocsItem(940392)).toBe("https://docs.exemplo.com/app/item/940392?_p=2")
  })
})
