// Testes do comparador: normalização de valores instáveis e conferência contra a referência gravada.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { conferir, normalizar } from "./comparar.mjs"

describe("normalizar", () => {
  it("troca ids por marcadores ordinais e datas com hora, recursivamente", () => {
    const entrada = { id: "a1", nome: "X", criadoEm: "2026-12-12T10:00:00.000Z", itens: [{ projetoId: "p9" }, { projetoId: "a1" }] }
    expect(normalizar(entrada)).toEqual({
      id: "<id1>",
      nome: "X",
      criadoEm: "<data>",
      itens: [{ projetoId: "<id2>" }, { projetoId: "<id1>" }],
    })
  })

  it("cobre listas de ids, expira*, número em chave de data e ISO com hora solta", () => {
    const entrada = { ids: ["a", "b", "a"], donoIds: ["b"], expiraEm: 123, atualizadoEm: "2026-01-01T00:00:00+02:00", lista: ["2026-12-12T10:00:00Z", "texto"] }
    expect(normalizar(entrada)).toEqual({
      ids: ["<id2>", "<id1>", "<id2>"],
      donoIds: ["<id1>"],
      expiraEm: "<data-num>",
      atualizadoEm: "<data>",
      lista: ["<data>", "texto"],
    })
  })

  it("não mexe em valores comuns, datas puras nem horas soltas", () => {
    const entrada = { valido: "Id", identidade: "k", n: 3, nulo: null, ok: true, prazo: "2026-12-31", inicio: "08:00", fim: "2026-12-31", id: null, outroId: "" }
    expect(normalizar(entrada)).toEqual(entrada)
  })

  it("com a opção sorteado, só os ids que ela reconhece viram marcador; os outros ficam literais", () => {
    const sorteado = v => v.startsWith("rnd")
    const entrada = { id: "rnd1", projetoId: "fixo1", donoIds: ["rnd1", "fixo2"], filho: { id: "rnd2" } }
    expect(normalizar(entrada, { sorteado })).toEqual({ id: "<id1>", projetoId: "fixo1", donoIds: ["<id1>", "fixo2"], filho: { id: "<id2>" } })
    // id fixo diferente agora é diferença de verdade
    expect(normalizar({ id: "fixo1" }, { sorteado })).not.toEqual(normalizar({ id: "fixo2" }, { sorteado }))
  })

  it("não depende da ordem das chaves", () => {
    const a = { projetoId: "A", id: "B", filho: { donoIds: ["B", "C"], id: "C", paiId: "A" } }
    const b = { filho: { paiId: "A", id: "C", donoIds: ["B", "C"] }, id: "B", projetoId: "A" }
    expect(normalizar(a)).toEqual(normalizar(b))
  })

  it("não deixa respostas erradas parecerem iguais", () => {
    const uuid = "6f1c2d3e-0000-4000-8000-000000000001"
    expect(normalizar({ id: null })).not.toEqual(normalizar({ id: uuid }))
    expect(normalizar({ id: "" })).not.toEqual(normalizar({ id: uuid }))
    expect(normalizar({ id: 7 })).not.toEqual(normalizar({ id: uuid }))
    expect(normalizar({ criadoEm: 5 })).not.toEqual(normalizar({ criadoEm: "2026-12-12T10:00:00Z" }))
    expect(normalizar({ prazo: "2026-12-31" })).not.toEqual(normalizar({ prazo: "2026-12-30" }))
    expect(normalizar([{ a: 1 }, { a: 1 }])).not.toEqual(normalizar([{ a: 1 }]))
    const certo = { id: "p1", itens: [{ projetoId: "p1" }] }
    const errado = { id: "p1", itens: [{ projetoId: "p2" }] }
    expect(normalizar(errado)).not.toEqual(normalizar(certo))
  })
})

describe("conferir", () => {
  const grupo = `teste-${process.pid}`
  const arquivo = path.join(import.meta.dirname, "referencias", `${grupo}.json`)
  const antes = process.env.CONTRATO_GRAVAR
  const servidorAntes = process.env.CENTRAL_SERVIDOR

  afterEach(() => {
    if (antes === undefined) delete process.env.CONTRATO_GRAVAR
    else process.env.CONTRATO_GRAVAR = antes
    if (servidorAntes === undefined) delete process.env.CENTRAL_SERVIDOR
    else process.env.CENTRAL_SERVIDOR = servidorAntes
    fs.rmSync(arquivo, { force: true })
  })

  it("CONTRATO_GRAVAR=1 contra o servidor Rust é recusado: a referência só se grava contra o Node", () => {
    process.env.CONTRATO_GRAVAR = "1"
    process.env.CENTRAL_SERVIDOR = "rust"
    expect(() => conferir(grupo, "lista", { status: 200, corpo: [] })).toThrow(/só se grava contra o Node/)
    expect(fs.existsSync(arquivo)).toBe(false)
  })

  it("falha dizendo que não há referência", () => {
    delete process.env.CONTRATO_GRAVAR
    expect(() => conferir(grupo, "lista", { status: 200, corpo: [] })).toThrow(`sem referência: ${grupo}/lista`)
  })

  it("grava com CONTRATO_GRAVAR=1 e depois confere, ignorando valores instáveis", () => {
    // teste da própria função de gravar: independe do servidor da rodada (a gravação só vale contra o Node)
    process.env.CENTRAL_SERVIDOR = "node"
    process.env.CONTRATO_GRAVAR = "1"
    conferir(grupo, "b", { status: 200, corpo: { id: "a1", nome: "X", criadoEm: "2026-12-12T10:00:00Z" } })
    conferir(grupo, "a", { status: 404, corpo: { erro: "nao" } })
    const texto = fs.readFileSync(arquivo, "utf8")
    expect(texto.endsWith("\n")).toBe(true)
    expect(texto.includes("\r")).toBe(false)
    expect(Object.keys(JSON.parse(texto))).toEqual(["a", "b"])

    delete process.env.CONTRATO_GRAVAR
    conferir(grupo, "b", { status: 200, corpo: { id: "zz", nome: "X", criadoEm: "2027-01-01T00:00:00Z" } })
    expect(() => conferir(grupo, "b", { status: 200, corpo: { id: "zz", nome: "Y", criadoEm: "2027-01-01T00:00:00Z" } })).toThrow()
    expect(() => conferir(grupo, "b", { status: 500, corpo: { id: "zz", nome: "X", criadoEm: "2027-01-01T00:00:00Z" } })).toThrow()
    expect(() => conferir(grupo, "c", { status: 200, corpo: {} })).toThrow(`sem referência: ${grupo}/c`)
  })
})
