import { describe, expect, it } from "vitest"
import { frentesDoProjeto } from "./frentesProjeto"
import { documentosDaNorma } from "./normaProjeto"
import type { RcEmAprovacao } from "./atencaoProjeto"
import type { Financeiro } from "./vinculos"
import type { GdItem } from "./tipos"

const fin = (x: Partial<Financeiro> = {}) => ({ budget: 100, real: 10, compromisso: 10, saldo: 80, consumoPct: 20, pedidos: [], peps: [], rcs: [], rcsAbertas: [], temDados: true, compromissoSap: 10, ...x }) as Financeiro
const base = { norma: null, semPastas: "Ligue a pasta do projeto", docs: [] as GdItem[], rcs: [] as RcEmAprovacao[], fin: fin() }
const f = (e: Parameters<typeof frentesDoProjeto>[0], id: string) => frentesDoProjeto(e).find(x => x.id === id)!

describe("frentesDoProjeto", () => {
  it("devolve as nove frentes, na ordem da tela", () => {
    expect(frentesDoProjeto(base).map(x => x.id)).toEqual(["documentos", "desenhos", "tags", "compras", "chegadas", "eap", "comissionamento", "encerramento", "financeiro"])
  })
  it("documentos sem pasta lida: cinza, com o motivo", () => {
    expect(f(base, "documentos")).toMatchObject({ tom: "vazio", texto: "Ligue a pasta do projeto" })
  })
  it("documentos: falta em etapa passada é perigo; só pendente da atual é aviso; tudo certo é ok", () => {
    const n = (arqs: string[], etapa: "Planejamento" | "Suprimentos") => ({ etapa, linhas: documentosDaNorma(arqs.map(dir => ({ dir })), etapa, { estudoNoEngV10: true }) })
    expect(f({ ...base, norma: n([], "Suprimentos") }, "documentos")).toMatchObject({ tom: "perigo", texto: "1 de 7 pastas até Suprimentos · 2 vazias de etapa já passada · 4 da etapa atual ainda vazias" })
    expect(f({ ...base, norma: n(["02 - T"], "Planejamento") }, "documentos")).toMatchObject({ tom: "aviso", texto: "2 de 3 pastas até Planejamento · 1 da etapa atual ainda vazia" })
    expect(f({ ...base, norma: n(["02 - T", "03 - C"], "Planejamento") }, "documentos")).toMatchObject({ tom: "ok", texto: "3 de 3 pastas até Planejamento" })
  })
  it("documentos: lista cortada avisa que a conta pode estar incompleta", () => {
    const norma = { etapa: "Estudo" as const, linhas: documentosDaNorma([], "Estudo", { estudoNoEngV10: true }), cortado: true }
    expect(f({ ...base, norma }, "documentos").texto).toContain("pasta grande demais, a conta pode estar incompleta")
  })
  it("lista cortada: pasta vazia não é certeza, a frente fica no máximo amarela", () => {
    const norma = { etapa: "Suprimentos" as const, linhas: documentosDaNorma([], "Suprimentos"), cortado: true }
    expect(f({ ...base, norma }, "documentos").tom).toBe("aviso")
  })
  it("desenhos: diz com quem está a maior parte e fica vermelho com 15+ dias", () => {
    const docs = [{ item: "A", diasParado: 20, comQuem: "Contratada" }, { item: "B", diasParado: 8, comQuem: "Contratada" }, { item: "C", diasParado: 1, comQuem: "Cliente" }] as GdItem[]
    expect(f({ ...base, docs }, "desenhos")).toMatchObject({ tom: "perigo", texto: "3 pendentes · 2 parados há 7+ dias · mais com Contratada (2)" })
    expect(f({ ...base, docs: [docs[1]] }, "desenhos").tom).toBe("aviso")
    expect(f(base, "desenhos")).toMatchObject({ tom: "ok", texto: "Nenhum documento pendente no GreenDocs" })
  })
  it("documento com várias pessoas conta uma vez para cada uma", () => {
    const docs = [{ item: "A", comQuem: "Ana, Rui" }, { item: "B", comQuem: "Rui" }] as GdItem[]
    expect(f({ ...base, docs }, "desenhos").texto).toBe("2 pendentes · mais com Rui (2)")
  })
  it("compras: RC velha é perigo, RC nova é aviso, sem coleta fica cinza", () => {
    const rc = (dias: number) => ({ numero: "1", origem: "SAP", descricao: "", etapa: "", dias }) as RcEmAprovacao
    expect(f({ ...base, rcs: [rc(40), rc(2)] }, "compras")).toMatchObject({ tom: "perigo", texto: "2 RC(s) em aprovação, 1 há 30+ dias · 0 pedido(s) emitido(s)" })
    expect(f({ ...base, rcs: [rc(2)] }, "compras").tom).toBe("aviso")
    expect(f(base, "compras")).toMatchObject({ tom: "ok", texto: "Nenhuma RC em aprovação · 0 pedido(s) emitido(s)" })
    expect(f({ ...base, fin: fin({ temDados: false }) }, "compras")).toMatchObject({ tom: "vazio", texto: "Sem coleta do SAP para este projeto" })
  })
  it("financeiro: saldo negativo é perigo; previsão curta é aviso", () => {
    expect(f({ ...base, fin: fin({ saldo: -1, real: 91 }) }, "financeiro")).toMatchObject({ tom: "perigo", texto: "101% do orçamento comprometido · saldo negativo" })
    expect(f({ ...base, previsao: { data: "2027-01-01", jaEstourou: false, emDias: 30 } }, "financeiro")).toMatchObject({ tom: "aviso", texto: "20% do orçamento comprometido · saldo acaba em ~30 dias" })
    expect(f(base, "financeiro")).toMatchObject({ tom: "ok", texto: "20% do orçamento comprometido" })
  })
  it("tags e materiais: cinza sem itens; com itens, a situação deles", () => {
    expect(f(base, "tags")).toMatchObject({ tom: "vazio", texto: "Nenhum item cadastrado na aba Materiais" })
    const materiais = [{ id: "i", tipo: "tag" as const, aba: "A", tagPai: "T", campos: {}, situacao: "a-pedir" as const }]
    expect(f({ ...base, materiais, hoje: "2026-12-04" }, "tags")).toMatchObject({ tom: "aviso", texto: "0 de 1 criados · 1 a pedir" })
  })
  it("chegadas: sem coleta fica cinza; com pedidos, quantos chegaram", () => {
    expect(f(base, "chegadas")).toMatchObject({ tom: "vazio", texto: "Sem coleta do SAP para este projeto" })
    const chegadas = [{ pedido: "1", situacao: "entregue" as const }, { pedido: "2", situacao: "aguardando" as const }]
    expect(f({ ...base, chegadas }, "chegadas")).toMatchObject({ tom: "aviso", texto: "1 de 2 pedidos entregues · 1 aguardando entrega" })
  })
  it("EAP: os pacotes do cronograma", () => {
    expect(f({ ...base, pacotes: [{ nome: "Montagem", nivel: 1, realizado: 100 }], hoje: "2026-12-04" }, "eap")).toMatchObject({ tom: "ok", texto: "1 de 1 pacotes concluídos" })
  })
  it("comissionamento e encerramento: os documentos da etapa, pelas pastas", () => {
    const l = (rotulo: string, etapa: "Comissionamento" | "Encerramento", situacao: "ok" | "falta" | "pendente" | "futuro" | "nsa") => ({ chave: rotulo, rotulo, etapa, arquivos: situacao === "ok" ? 1 : 0, situacao })
    const com = (linhas: ReturnType<typeof l>[]) => f({ ...base, norma: { etapa: "Comissionamento", linhas } }, "comissionamento")
    expect(f(base, "comissionamento")).toMatchObject({ tom: "vazio" })
    expect(com([l("Planilha", "Comissionamento", "futuro"), l("Pendências", "Comissionamento", "futuro")])).toMatchObject({ tom: "vazio", texto: "Começa na etapa Comissionamento · 2 documentos previstos" })
    expect(com([l("Planilha", "Comissionamento", "ok"), l("Pendências", "Comissionamento", "pendente"), l("Fora", "Comissionamento", "nsa")])).toMatchObject({ tom: "aviso", texto: "1 de 2 documentos · falta: Pendências" })
    expect(com([l("Planilha", "Comissionamento", "ok"), l("Pendências", "Comissionamento", "falta")])).toMatchObject({ tom: "perigo", texto: "1 de 2 documentos · falta: Pendências" })
    expect(com([l("Planilha", "Comissionamento", "ok")])).toMatchObject({ tom: "ok", texto: "1 de 1 documentos" })
    expect(f({ ...base, norma: { etapa: "Encerramento", linhas: [l("TRP", "Encerramento", "ok"), l("Planilha", "Comissionamento", "falta")] } }, "encerramento")).toMatchObject({ tom: "ok", texto: "1 de 1 documentos" })
  })
  it("EAP sem cronograma: cinza", () => {
    expect(f(base, "eap")).toMatchObject({ tom: "vazio", texto: "Ligue o cronograma do projeto para ver a EAP" })
  })
})
