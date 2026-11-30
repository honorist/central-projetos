import { describe, expect, it } from "vitest"
import { arquivosDoPedido, decidir, palavrasFornecedor } from "./arquivosPedido"
import type { ArquivoProjeto } from "./api"

const arq = (rel: string): ArquivoProjeto => ({ rel, nome: rel.split("\\").at(-1)!, dir: rel.split("\\").slice(0, -1).join("\\"), tamanho: 1, modificado: null })
const lista = [
  arq("10 – Medições\\BM 003 - OUTUBRO 2026 - Zeev 739689 - Pedido 3699999013 - r01.pdf"),
  arq("09 – Contratos\\Contrato TAURO NORTE.pdf"),
  arq("07 – Propostas técnicas\\Montagem\\R1\\BRAVO\\Proposta.pdf"),
  arq("01 – Estudo\\TAURO NORTE apresentação.pdf"),
  arq("09 – Contratos\\Outro 36999990131.pdf"),
]

describe("arquivos ligados aos pedidos", () => {
  it("palavras do fornecedor sem as genéricas", () => {
    expect(palavrasFornecedor("TAURO NORTE ENGENHARIA S/A")).toEqual(["TAURO", "NORTE"])
    expect(palavrasFornecedor("BRAVO SERVIÇOS INDUSTRIAIS LTDA")).toEqual(["BRAVO", "INDUSTRIAIS"])
  })
  it("liga sozinho pelo número do pedido (inteiro) e sugere pelo fornecedor só em 07, 09 e 10", () => {
    const r = arquivosDoPedido("3699999013", "TAURO NORTE ENGENHARIA S/A", lista)
    expect(r.ligados).toEqual([lista[0].rel])
    expect(r.sugeridos).toEqual([lista[1].rel])
    expect(arquivosDoPedido("3699999002", "BRAVO SERVIÇOS INDUSTRIAIS LTDA", lista).sugeridos).toEqual([lista[2].rel])
  })
  it("respeita o que o usuário ligou e recusou; arquivo que sumiu da pasta sai", () => {
    let e = decidir({}, lista[1].rel, "ligar")
    e = decidir(e, lista[0].rel, "recusar")
    e = decidir(e, "09 – Contratos\\apagado.pdf", "ligar")
    const r = arquivosDoPedido("3699999013", "TAURO NORTE ENGENHARIA S/A", lista, e)
    expect(r.ligados).toEqual([lista[1].rel])
    expect(r.sugeridos).toEqual([])
    expect(decidir(e, lista[1].rel, "recusar")).toEqual({ ligados: ["09 – Contratos\\apagado.pdf"], recusados: [lista[0].rel, lista[1].rel] })
  })
})
