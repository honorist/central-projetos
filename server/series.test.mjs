import { describe, expect, it } from "vitest"

import fsp from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { criarArmazem } from "./armazem.mjs"
import { DIAS_DOC_PARADO, docParado, etapaEncerrada, serieDocsParados } from "./series.mjs"
import { docsParados as docsParadosDaTela } from "../src/lib/projetosHoje"
import { DIAS_DOC_PARADO as DIAS_DA_TELA, docParado as docParadoDaTela } from "../src/lib/vinculos"
import { etapaEncerrada as etapaEncerradaDaTela } from "../src/lib/greendocs"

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
describe("gráfico de docs parados com a mesma regra do topo da Hoje (07/12/2026)", () => {
  it("liberado e migrado para o Meridian não contam como parados", async () => {
    const r = await fsp.mkdtemp(path.join(os.tmpdir(), "central-serie-gd3-"))
    const a = criarArmazem(r)
    await a.salvar("projetos", { nome: "Ativo", pep: "504-E.99.9.00002" })
    const P = "0504 - E.99.9.00002 Ativo"
    await a.gravarSnapshot("greendocs", "2026-12-07", { data: "2026-12-07", itens: [
      { item: "D1", bloco: "C", projeto: P, diasParado: 10, etapa: "[DE] Emissão" },
      { item: "D2", bloco: "C", projeto: P, diasParado: 40, etapa: "[DOC] Liberado" },
      { item: "D3", bloco: "C", projeto: P, diasParado: 40, etapa: "Migrado para o Meridian" },
    ] })
    const [p] = await serieDocsParados(a, { semanas: 1, hoje: "2026-12-07" })
    expect(p.parados).toBe(1)
  })
  it("a regra do servidor é a MESMA função da tela (identidade, não cópia)", () => {
    const casos = [
      { diasParado: 7 }, { diasParado: 6 }, { diasParado: 30, concluido: true }, {},
      { diasParado: 30, etapa: "[DE] Liberado" }, { diasParado: 30, etapa: "Migrado para Meridian" },
      { diasParado: 30, etapa: "migrado para o meridian" }, { diasParado: 30, etapa: "[DOC] Comentários" }, { diasParado: 30, etapa: "[DOC] Aprovado" }, { diasParado: 30, etapa: "Aprovação Adicional Gerentes" },
    ]
    expect(docParado).toBe(docParadoDaTela)
    expect(etapaEncerrada).toBe(etapaEncerradaDaTela)
    expect(DIAS_DOC_PARADO).toBe(DIAS_DA_TELA)
    expect(casos.map(c => docParado(c))).toEqual(casos.map(c => docsParadosDaTela([c]).length === 1))
  })
})
