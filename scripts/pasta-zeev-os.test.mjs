import { describe, expect, it } from "vitest"
import { destinoDoAnexo, jaEstaNaPasta, nomeNaPasta, osParaBaixar } from "./pasta-zeev-os.mjs"

const anexo = (nome, onde) => ({ nome, onde, url: `https://zeev.exemplo.com/document/preview/${nome}?c=x` })
const os = (x = {}) => ({
  id: "799999", processo: "SOLICITAÇÃO DE EMISSÃO OS (ORDEM DE SERVIÇO)", situacao: "Ongoing", pep: "504-E.99.9.00001.999",
  anexos: [anexo("999-f-doc-0001_et_rev00", "Especificação Técnica Simplificada"), anexo("os_01_2099_pro9999", "Anexos"), anexo("preview_os_01_2099_pro9999_2026", "Anexos Opcionais"),
    anexo("pro9999_comercial", "Anexos Opcionais"), anexo("Download", "Anexos"), anexo("bm003", "Dados da Proposta - Itens da LPU")],
  ...x,
})
const p = { id: "p1", pep: "504-E.99.9.00001", pasta: "2027 - Obra" }

describe("ET e proposta da OS do Zeev para as pastas 06 e 07", () => {
  it("a ET vai para a 06 e a proposta para a 07; cópia de pré-visualização, Download e evidência de medição ficam fora", () => {
    expect(destinoDoAnexo(anexo("x", "Especificação Técnica Simplificada"))).toBe("et")
    expect(destinoDoAnexo(anexo("x", "Anexos"))).toBe("proposta")
    expect(destinoDoAnexo(anexo("pro1_comercial", "Anexos Opcionais"))).toBe("proposta")
    expect(destinoDoAnexo(anexo("preview_x", "Anexos Opcionais"))).toBe(null)
    expect(destinoDoAnexo(anexo("Download", "Anexos"))).toBe(null)
    expect(destinoDoAnexo(anexo("bm003", "Dados da Proposta - Itens da LPU"))).toBe(null)
  })
  it("nome na pasta: tipo, número da OS e o nome original", () => {
    expect(nomeNaPasta({ tipo: "et", os: "799999", original: "999-f-doc-0001_et_rev00", ext: ".pdf" })).toBe("ET - Zeev 799999 - 999-f-doc-0001_et_rev00.pdf")
    expect(nomeNaPasta({ tipo: "proposta", os: "799999", original: "os_74.pdf", ext: ".pdf" })).toBe("Proposta - Zeev 799999 - os_74.pdf")
  })
  it("já está na pasta quando algum arquivo traz o mesmo nome, sem ligar para maiúsculas, acentos e separadores", () => {
    expect(jaEstaNaPasta(["999-F-DOC-0001 ET Rev00.pdf"], "999-f-doc-0001_et_rev00")).toBe(true)
    expect(jaEstaNaPasta(["ET - Zeev 1 - 999-f-doc-0001_et_rev00.pdf"], "999-f-doc-0001_et_rev00")).toBe(true)
    expect(jaEstaNaPasta(["outra.pdf"], "999-f-doc-0001_et_rev00")).toBe(false)
    expect(jaEstaNaPasta(["a.pdf"], "")).toBe(false)
  })
  it("fila: só OS de projeto com pasta, viva, e anexos ainda não registrados", () => {
    const fila = osParaBaixar([p], [os()], [], {})
    expect(fila.map(f => f.anexos.map(a => [a.tipo, a.nome]))).toEqual([[["et", "999-f-doc-0001_et_rev00"], ["proposta", "os_01_2099_pro9999"], ["proposta", "pro9999_comercial"]]])
    expect(osParaBaixar([p], [os()], [], { p1: { "zeev-os:799999:999-f-doc-0001_et_rev00": {}, "zeev-os:799999:os_01_2099_pro9999": {}, "zeev-os:799999:pro9999_comercial": {} } })).toEqual([])
    expect(osParaBaixar([p], [os({ situacao: "Cancelado" })], [], {})).toEqual([])
    expect(osParaBaixar([p], [os({ situacao: "Reprovado" })], [], {})).toEqual([])
    expect(osParaBaixar([p], [os({ processo: "RC CAPEX" })], [], {})).toEqual([])
    expect(osParaBaixar([{ ...p, pep: "504-E.99.9.99999" }], [os()], [], {})).toEqual([])
  })
})
