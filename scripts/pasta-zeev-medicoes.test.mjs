import { describe, expect, it } from "vitest"
import { autorizacao, bmDoNome, maiorBm, medicoesParaBaixar, mesDaData, mesDoTexto, nomeMedicao, osDoProjeto } from "./pasta-zeev-medicoes.mjs"

const os739 = {
  id: "739689", pep: "", rc: "109999004", cc: "",
  etapasZeev: [
    { etapa: "T11 - Solicitar Autorização de medição dos Serviços realizados", fim: "2026-11-03 15:23", resultado: "Solicitar Autorização" },
    { etapa: "T12 - Autorizar Medição", fim: "2026-11-04 13:27", resultado: "Aprovado" },
  ],
  formulario: [{ bloco: "SAP", campos: [{ chave: "numeroDoPedidoCriado", rotulo: "Número do pedido de compra", valor: "3699999013" }] }],
  anexos: [
    { nome: "r01", url: "https://zeev.exemplo.com/document/preview/r01?c=x", onde: "Dados da Proposta - Itens da LPU" },
    { nome: "Download", url: "https://zeev.exemplo.com/document/download/r01?c=x", onde: "Dados da Proposta - Itens da LPU" },
    { nome: "os_001_r02", url: "https://zeev.exemplo.com/document/preview/os?c=x", onde: "Anexos" },
  ],
}

describe("medição autorizada do Zeev para a pasta 10", () => {
  it("autorizada = T12 terminada com Aprovado (Revisar Solicitação não conta)", () => {
    expect(autorizacao(os739)?.fim).toBe("2026-11-04 13:27")
    expect(autorizacao({ etapasZeev: [{ etapa: "T12 - Autorizar Medição", fim: "2026-10-01 10:00", resultado: "Revisar Solicitação" }] })).toBeNull()
    expect(autorizacao({ etapasZeev: [{ etapa: "T12 - Autorizar Medição", aberta: true }] })).toBeNull()
  })
  it("número do BM: do nome do anexo, senão o próximo da pasta", () => {
    expect(bmDoNome("cb-pl-0500-0021-bm003-r0_assinado")).toBe(3)
    expect(bmDoNome("BM 12 outubro")).toBe(12)
    expect(bmDoNome("r01")).toBeNull()
    expect(bmDoNome("submarino")).toBeNull()
    expect(maiorBm(["BM 001_SETEMBRO - SKID.pdf", "BM 002_OUTUBRO - SKID.pdf", "Ata.pdf"])).toBe(2)
    expect(maiorBm([])).toBe(0)
  })
  it("mês lido no documento: \"Mês: Setembro/25\", senão o fim do PERÍODO", () => {
    expect(mesDoTexto("SUMÁRIO MEDIÇÃO MENSAL Mês: Setembro/25 TOTAL")).toEqual({ mes: 9, ano: 2025 })
    expect(mesDoTexto("Mfs ruim ... MEDIÇÃO 02 PERÍODO: 20/09/2025 a 17/10/2025 RESPONSAVEL")).toEqual({ mes: 10, ano: 2025 })
    expect(mesDoTexto("MEDIÇÃO 01 PERÍODO: 2810812025 a 19/0912025 T")).toEqual({ mes: 9, ano: 2025 })
    expect(mesDoTexto("nada aqui")).toBeNull()
    expect(mesDaData("2026-11-04 13:27")).toEqual({ mes: 11, ano: 2026 })
  })
  it("nome do arquivo no padrão do usuário", () => {
    expect(nomeMedicao({ bm: 3, mes: { mes: 10, ano: 2026 }, os: "739689", pedido: "3699999013", original: "r01", ext: ".pdf" }))
      .toBe("BM 003 - OUTUBRO 2026 - Zeev 739689 - Pedido 3699999013 - r01.pdf")
    expect(nomeMedicao({ bm: 1, mes: null, os: "1", pedido: "", original: "bm.pdf", ext: ".pdf" })).toBe("BM 001 - Zeev 1 - bm.pdf")
  })
  it("liga a OS ao projeto pela RC do SAP e só pega os anexos de evidência ainda não salvos", () => {
    const p = { id: "p1", pep: "504-E.99.9.00001", pasta: "2022 - Queima" }
    const rcs = [{ rc: "109999004", pep: "504-E.99.9.00001.703" }]
    expect(osDoProjeto(os739, p, rcs)).toBe(true)
    expect(osDoProjeto(os739, { ...p, pep: "504-E.99.9.99999" }, rcs)).toBe(false)
    expect(osDoProjeto(os739, { ...p, pep: "504-E.99.9.99999", zeevVinculados: ["739689"] }, [])).toBe(true)
    const fila = medicoesParaBaixar([p], [os739], rcs, {})
    expect(fila.map(f => f.anexos.map(a => a.nome))).toEqual([["r01"]])
    expect(medicoesParaBaixar([p], [os739], rcs, { p1: { "zeev:739689:r01": {} } })).toEqual([])
  })
})
