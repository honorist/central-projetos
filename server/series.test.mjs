import { describe, expect, it } from "vitest"

import fsp from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { criarArmazem } from "./armazem.mjs"
import { serieDocsParados } from "./series.mjs"

describe("tendência de documentos parados, uma por semana (29/11/2026)", () => {
  it("o snapshot mais recente até cada semana; parados = não concluídos com 7+ dias", async () => {
    const r = await fsp.mkdtemp(path.join(os.tmpdir(), "central-serie-gd-"))
    const a = criarArmazem(r)
    await a.salvar("projetos", { nome: "Ativo", pep: "504-E.99.9.00002" })
    const P = "0504 - E.99.9.00002 Ativo"
    const itens = (n, extra = []) => [...Array.from({ length: n }, (_, i) => ({ item: `D${i}`, bloco: "C", projeto: P, diasParado: 10 })), ...extra.map(x => ({ bloco: "C", projeto: P, ...x }))]
    await a.gravarSnapshot("greendocs", "2026-11-15", { data: "2026-11-15", itens: itens(2) })
    await a.gravarSnapshot("greendocs", "2026-11-22", { data: "2026-11-22", itens: itens(5, [{ item: "X", diasParado: 3 }, { item: "Y", diasParado: 20, concluido: true }]) })
    await a.gravarSnapshot("greendocs", "2026-11-29", { data: "2026-11-29", itens: itens(1) })
    const s = await serieDocsParados(a, { semanas: 3, hoje: "2026-11-29" })
    expect(s.map(({ data, parados }) => ({ data, parados }))).toEqual([{ data: "2026-11-15", parados: 2 }, { data: "2026-11-22", parados: 5 }, { data: "2026-11-29", parados: 1 }])
  })
})
describe("tendência de docs parados só de projetos ativos (revisão 29/11)", () => {
  it("documento de projeto concluído não entra", async () => {
    const r = await fsp.mkdtemp(path.join(os.tmpdir(), "central-serie-gd2-"))
    const a = criarArmazem(r)
    await a.salvar("projetos", { nome: "Ativo", pep: "504-E.99.9.00002" })
    await a.salvar("projetos", { nome: "Fechado", pep: "504-E.25.2.00020", status: "Concluído" })
    const doc = (proj, n, etapa = "[DE] Emissão", empresa) => ({ item: `D${n}`, bloco: "C", projeto: proj, diasParado: 10, etapa, empresa })
    await a.gravarSnapshot("greendocs", "2026-11-29", { data: "2026-11-29", itens: [doc("0504 - E.99.9.00002 Ativo", 1, "[DE] Emissão", "EMPX"), doc("0504 - E.99.9.00002 Ativo", 2, "[DOC] Versão para Fornecedor", "TAU MONTAGENS"), doc("0504 - E.25.2.00020 Fechado", 3), { item: "A1", bloco: "A", diasParado: 30 }] })
    expect(await serieDocsParados(a, { semanas: 1, hoje: "2026-11-29" })).toEqual([{ data: "2026-11-29", parados: 2, pilha: [{ rotulo: "Com a Empresa Exemplo", valor: 1 }, { rotulo: "Com fornecedor", valor: 1 }], porProjeto: [{ rotulo: "Ativo", valor: 2, partes: [{ rotulo: "Emissão", valor: 1 }, { rotulo: "Versão para Fornecedor", valor: 1 }] }] }])
  })
})