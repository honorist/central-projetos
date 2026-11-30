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
