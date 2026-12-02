import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { moverParaSuperados, salvarNaPasta, subpastaComNome, subpastaPadrao } from "./arquivos-projeto.mjs"
import { montarPrevia } from "./greendocs-desenhos.mjs"
import { termoAprovado, termosParaBaixar } from "../scripts/pasta-greendocs-termos.mjs"

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "central-gdpasta-"))
const proj = "2025 - Medição"
fs.mkdirSync(path.join(raiz, proj, "05 – Desenhos e Projetos", "Elétrica"), { recursive: true })

describe("GreenDocs para a pasta do projeto", () => {
  it("acha a subpasta padrão pelo número, ou cria com o nome padrão", async () => {
    expect(await subpastaPadrao(proj, "05", "05 – Desenhos e Projetos", { raiz })).toBe("05 – Desenhos e Projetos")
    expect(await subpastaPadrao(proj, "02", "02 – Termo de Abertura", { raiz })).toBe("02 – Termo de Abertura")
    expect(fs.existsSync(path.join(raiz, proj, "02 – Termo de Abertura"))).toBe(true)
  })
  it("subpasta da disciplina: usa a que existe (sem olhar acento e maiúscula) ou cria", async () => {
    expect(await subpastaComNome(proj, "05 – Desenhos e Projetos", "ELETRICA", { raiz })).toBe(path.join("05 – Desenhos e Projetos", "Elétrica"))
    expect(await subpastaComNome(proj, "05 – Desenhos e Projetos", "Instrumentação", { raiz })).toBe(path.join("05 – Desenhos e Projetos", "Instrumentação"))
    expect(await subpastaComNome(proj, "05 – Desenhos e Projetos", "", { raiz })).toBe(path.join("05 – Desenhos e Projetos", "Sem disciplina"))
  })
  it("grava sem sobrescrever e manda a revisão anterior para Superados", async () => {
    const dir = path.join("05 – Desenhos e Projetos", "Elétrica")
    const a = await salvarNaPasta(proj, dir, "DE-001.pdf", Buffer.from("rev0"), { raiz })
    const b = await salvarNaPasta(proj, dir, "DE-001.pdf", Buffer.from("rev1"), { raiz })
    expect([a, b]).toEqual([path.join(dir, "DE-001.pdf"), path.join(dir, "DE-001 (2).pdf")])
    expect(await moverParaSuperados(proj, a, { raiz })).toBe(path.join(dir, "Superados", "DE-001.pdf"))
    expect(fs.readFileSync(path.join(raiz, proj, dir, "Superados", "DE-001.pdf"), "utf8")).toBe("rev0")
    expect(await moverParaSuperados(proj, a, { raiz })).toBeNull() // já saiu dali
    await expect(salvarNaPasta(proj, "../..", "x.pdf", Buffer.from("x"), { raiz })).rejects.toThrow(/fora da pasta/)
  })
  it("prévia: novo, revisão nova ou já baixado", () => {
    const itens = [{ docId: 1, item: "B", rev: "1", disciplina: "Elétrica" }, { docId: 2, item: "A", rev: "2", disciplina: "Elétrica" }, { docId: 3, item: "C", rev: "0", disciplina: "Civil" }]
    const r = montarPrevia(itens, { "gd:1": { rev: "1", rel: "x" }, "gd:2": { rev: "1", rel: "y" } })
    expect(r.map(i => [i.item, i.situacao])).toEqual([["C", "novo"], ["A", "revisao"], ["B", "baixado"]])
    expect(r[1].anterior).toEqual({ rev: "1", rel: "y" })
  })
  it("termos: só aprovados, do PEP do projeto, uma vez por revisão", () => {
    expect(termoAprovado({ etapa: "TAP Finalizado" })).toBe(true)
    expect(termoAprovado({ etapa: "Aprovação Adicional Gerentes" })).toBe(false)
    const p = { id: "p1", pep: "504-M.99.9.00008", pasta: proj }
    const termos = [
      { tipo: "TAP", docId: 10, rev: "0", pep: "504-M.99.9.00008.700", etapa: "TAP Finalizado" },
      { tipo: "TEP", docId: 11, rev: "0", pep: "504-M.99.9.00008", etapa: "Aprovação Adicional Gerentes" },
      { tipo: "TAP", docId: 12, rev: "0", pep: "504-E.99.9.00004", etapa: "TAP Finalizado" },
      { tipo: "SM", docId: 13, rev: "0", pep: "504-M.99.9.00008", etapa: "Finalizado" },
    ]
    expect(termosParaBaixar([p], termos, {}).map(x => x.t.docId)).toEqual([10])
    expect(termosParaBaixar([p], termos, { p1: { "gd:10": { rev: "0" } } })).toEqual([])
    expect(termosParaBaixar([p], termos, { p1: { "gd:10": { rev: "-1" } } }).map(x => x.t.docId)).toEqual([10])
  })
})

describe("documento baixado com o fluxo em andamento (02/12/2026)", () => {
  it("mesma revisão que ficou final volta como revisão nova; em andamento igual continua baixado; baixado antes (sem marca) é final", async () => {
    const { montarPrevia } = await import("./greendocs-desenhos.mjs")
    const itens = [
      { docId: 1, item: "A-1", rev: "0", disciplina: "Civil", final: true },
      { docId: 2, item: "A-2", rev: "0", disciplina: "Civil", final: false },
      { docId: 3, item: "A-3", rev: "1", disciplina: "Civil", final: true },
    ]
    const r = montarPrevia(itens, { "gd:1": { rev: "0", rel: "x", final: false }, "gd:2": { rev: "0", rel: "y", final: false }, "gd:3": { rev: "1", rel: "z" } })
    expect(r.map(i => [i.item, i.situacao])).toEqual([["A-1", "revisao"], ["A-2", "baixado"], ["A-3", "baixado"]])
  })
})
