import { describe, expect, it } from "vitest"
import { arvoreDoProjeto, chaveEmpresa, grafoDosProjetos } from "./mapaMental"
import type { Nota, Projeto, Snapshots } from "./tipos"

const base = { criadoEm: "", atualizadoEm: "" }
const projeto: Projeto = { id: "p1", nome: "Caldeira", pep: "504-E.99.9.00002", ...base }
const notas: Nota[] = [
  { id: "n1", titulo: "Kickoff", data: "2026-10-20", projetoId: "p1", texto: "Com @Bruna sobre #caldeira", ...base },
  { id: "n2", titulo: "Solta", data: "2026-10-21", texto: "", ...base },
]
const snaps = {
  sap: {
    data: "2026-10-23", peps: [], pedidos: [{ pedido: "4500001", pep: "504E99900002", fornecedor: "Gama LTDA" }],
    rcs: [
      { rc: "10001", pep: "504E99900002", valor: 1, pedido: "4500001", fornecedor: "Gama LTDA" },
      { rc: "10002", pep: "504E99900002", valor: 1, pendentes: ["GE"], fornecedor: "DELTA" },
      { rc: "10003", pep: "999", valor: 1, pendentes: ["GE"] },
    ],
  },
  zeev: null, alocados: null, engv10: null, outlook: null,
  greendocs: { data: "2026-10-23", itens: [{ item: "DES-001", projeto: "504 - E.99.9.00002 Caldeira", bloco: "C", fornecedor: "Gama Ltda." }] },
} as unknown as Snapshots

describe("mapa mental", () => {
  it("projeto no centro com reuniões, pedidos, empresas, documentos, pessoas e temas", () => {
    const a = arvoreDoProjeto(projeto, notas, snaps, ["Bruna"])
    expect(a.centro).toBe("Caldeira")
    const r = Object.fromEntries(a.ramos.map(x => [x.tipo, x.folhas.map(f => f.rotulo)]))
    expect(r.reunioes).toEqual(["Kickoff"])
    expect(r.pedidos).toEqual(["Pedido 4500001", "RC 10002"])
    expect(r.documentos).toEqual(["DES-001"])
    expect(r.empresas).toEqual(["Gama LTDA", "DELTA"])
    expect(r.pessoas).toEqual(["@Bruna"])
    expect(r.temas).toEqual(["#caldeira"])
  })
  it("pedido e documento da mesma empresa ficam ligados pela chave", () => {
    const a = arvoreDoProjeto(projeto, notas, snaps, [])
    const folhas = a.ramos.flatMap(x => x.folhas)
    expect(folhas.find(f => f.rotulo === "Pedido 4500001")?.empresa).toBe(folhas.find(f => f.rotulo === "DES-001")?.empresa)
    expect(chaveEmpresa("Gama LTDA")).toBe(chaveEmpresa("gama ltda."))
  })
  it("grafo: projeto liga em pedido e documento, empresa liga nos dois, reunião nas pessoas e temas", () => {
    const outro: Projeto = { id: "p2", nome: "Forno", pep: "999", ...base }
    const g = grafoDosProjetos([projeto, outro], [...notas, { id: "n3", titulo: "Forno", data: "2026-10-22", projetoId: "p2", texto: "com @Bruna", ...base }], snaps, ["Bruna"], { soltas: true })
    const liga = (a: string, b: string) => g.ligacoes.some(l => (l.source === a && l.target === b) || (l.source === b && l.target === a))
    expect(liga("j:p1", "ped:4500001")).toBe(true)
    expect(liga("j:p1", "doc:DES-001:")).toBe(true)
    const gama = g.nos.find(n => n.rotulo === "Gama LTDA")!
    expect(liga(gama.id, "ped:4500001") && liga(gama.id, "doc:DES-001:")).toBe(true)
    expect(liga("r:n1", "p:bruna") && liga("r:n3", "p:bruna")).toBe(true)
    expect(g.nos.filter(n => n.id === "p:bruna")).toHaveLength(1)
    expect(g.nos.some(n => n.id === "r:n2")).toBe(true)
    expect(g.nos.find(n => n.id === "j:p1")?.grau).toBe(4)
  })
})

describe("ligações novas do mapa", () => {
  const pessoas = [{ id: "u1", nome: "Carla Souza", ...base }, { id: "u2", nome: "Diego Lima", ...base }]
  const p2: Projeto = { ...projeto, equipe: [{ pessoaId: "u1" }], alocadosIds: ["a1"] } as Projeto
  const snaps2 = {
    ...snaps,
    sap: { ...snaps.sap!, contratos: [{ contrato: "4600001", fornecedor: "Gama", fornecedorCodigo: "1", os: [], itens: [], rcs: [{ rc: "10001", pedidos: ["4500001"] }] }] },
    zeev: { data: "2026-10-23", solicitacoes: [{ id: "900", processo: "OS de serviço", rc: "10001", pep: "504E99900002", comQuem: "DIEGO LIMA" }] },
    greendocs: { data: "2026-10-23", itens: [{ item: "DES-0001", projeto: "504 - E.99.9.00002 Caldeira", bloco: "C", fornecedor: "Gama Ltda. (nome fantasia", comQuem: "CARLA SOUZA, Gama", docId: 77 }, { item: "DES-0002", projeto: "504 - E.99.9.00002 Caldeira", bloco: "C", comQuem: "?" }] },
    alocados: { data: "2026-10-23", projetos: [{ id: "a1", nome: "Isométricos", projetista: "Diego" }], backlog: [], concluidos: [] },
    demandas: { data: "2026-10-23", demandas: [{ id: 5, codigo: "D-5", codigoDemanda: "", titulo: "Ajuste de malha", consultor: "Elisa Prado" }] },
  } as unknown as Snapshots
  const notas2: Nota[] = [{ id: "n1", titulo: "Compra", data: "2026-10-20", projetoId: "p1", texto: "Pedido 4500001 saiu; ver DES-0001. Com @Carla", ...base }]
  const tarefas = [
    { id: "t1", titulo: "Cobrar", status: "A fazer", projetoId: "p1", notaId: "n1", responsavel: "Diego Lima", links: [{ tipo: "rc", id: "10002", rotulo: "RC" }, { tipo: "doc", id: "77", rotulo: "doc" }], ...base },
    { id: "t2", titulo: "Sem nada", status: "A fazer", ...base },
  ] as never
  const g = grafoDosProjetos([p2], notas2, snaps2, ["Carla"], { tarefas, pessoas: pessoas as never, vinculosDemandas: { "5": "p1" } })
  const liga = (a: string, b: string) => g.ligacoes.some(l => (l.source === a && l.target === b) || (l.source === b && l.target === a))
  const id = (rotulo: string) => g.nos.find(n => n.rotulo === rotulo)?.id ?? `sem:${rotulo}`

  it("equipe e quem está com o documento viram pessoas ligadas; o ? fica de fora", () => {
    expect(liga("j:p1", "p:carla souza")).toBe(true)
    expect(liga(id("DES-0001"), "p:carla souza")).toBe(true)
    expect(g.nos.some(n => n.id === "p:?")).toBe(false)
    expect(liga(id("DES-0001"), "e:gama")).toBe(true)
    expect(g.nos.some(n => n.tipo === "pessoa" && /gama|,/i.test(n.rotulo))).toBe(false)
  })
  it("primeiro nome sozinho junta na única pessoa com esse nome", () => {
    expect(g.nos.some(n => n.id === "p:carla" || n.id === "p:diego")).toBe(false)
    expect(liga("r:n1", "p:carla souza")).toBe(true)
    expect(liga("al:a1", "p:diego lima")).toBe(true)
  })
  it("empresa com nome entre parênteses ou mais curto é a mesma", () => {
    expect(g.nos.filter(n => n.tipo === "empresa").map(n => n.id)).toEqual(["e:gama", "e:delta"])
    expect(liga("ct:4600001", "e:gama")).toBe(true)
  })
  it("OS do Zeev com RC no SAP aparece ligada no pedido e em quem está com ela", () => {
    expect(liga("z:900", "ped:4500001")).toBe(true)
    expect(liga("z:900", "p:diego lima")).toBe(true)
  })
  it("reunião liga no pedido e no documento que cita", () => {
    expect(liga("r:n1", "ped:4500001")).toBe(true)
    expect(liga("r:n1", id("DES-0001"))).toBe(true)
  })
  it("tarefa liga no projeto, na ata, no que cita e no responsável; tarefa sem ligação não entra", () => {
    for (const alvo of ["j:p1", "r:n1", "rc:10002", id("DES-0001"), "p:diego lima"]) expect(liga("tf:t1", alvo), alvo).toBe(true)
    expect(g.nos.some(n => n.id === "tf:t2")).toBe(false)
  })
  it("alocado, demanda e contrato entram ligados", () => {
    expect(liga("j:p1", "al:a1")).toBe(true)
    expect(liga("j:p1", "dm:5")).toBe(true)
    expect(liga("dm:5", "p:elisa prado")).toBe(true)
    expect(liga("ct:4600001", "ped:4500001")).toBe(true)
  })
  it("o grau bate com as ligações", () => {
    for (const n of g.nos) expect(n.grau, n.id).toBe(g.ligacoes.filter(l => l.source === n.id || l.target === n.id).length)
  })
})


describe("termo que a origem já fechou não fica com ninguém no mapa (08/12/2026)", () => {
  const p = { id: "p1", nome: "Caldeira", pep: "504-E.99.9.00002", criadoEm: "", atualizadoEm: "" }
  const snapsT = {
    sap: null, zeev: null, alocados: null, engv10: null, outlook: null,
    greendocs: { data: "2026-12-08", itens: [], termos: [
      { pep: "504-E.99.9.00002", tipo: "TAP", item: "000-U-XXX-0001", concluido: false, etapa: "TAP Finalizado", comQuem: "Pessoa Velha" },
      { pep: "504-E.99.9.00002", tipo: "TEP", item: "000-U-XXX-0002", concluido: false, etapa: "Aprovação Adicional Gerentes", comQuem: "Gerente Atual" },
    ] },
  } as unknown as Snapshots
  it("na árvore o termo finalizado aparece concluído, não 'com' alguém", () => {
    const folhas = arvoreDoProjeto(p, [], snapsT, []).ramos.flatMap(r => r.folhas)
    expect(folhas.find(f => f.rotulo === "TAP 000-U-XXX-0001")?.sub).toBe("concluído")
    expect(folhas.find(f => f.rotulo === "TEP 000-U-XXX-0002")?.sub).toBe("com Gerente Atual")
  })
  it("no grafo só quem está com o termo em andamento vira pessoa", () => {
    const g = grafoDosProjetos([p], [], snapsT, [])
    expect(g.nos.some(n => n.id === "p:pessoa velha")).toBe(false)
    expect(g.nos.some(n => n.id === "p:gerente atual")).toBe(true)
  })
})
