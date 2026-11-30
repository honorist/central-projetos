// Leitura do relatório do Zeev numa página no formato do Zeev (requisição de compra montada à mão, valores inventados):
// se o Zeev mudar o layout, este teste avisa antes da coleta perder dados. Usa o
// Playwright do MCP do Zeev; sem ele (outro PC), o teste é pulado.

import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"
import { CAMINHO_PADRAO, lerConfig } from "../server/config.mjs"
import { etapasGuardadas, formularioGuardado, lerRelatorioNaPagina, resumoDoFormulario } from "./zeev-coletar.mjs"

// o MCP do Zeev (mcps.zeev da config/central.json deste PC) fica fora do repositório
const pastaMcp = () => { try { return lerConfig(CAMINHO_PADRAO).mcps.zeev } catch { return null } }
const MCP = process.env.ZEEV_MCP_DIR ?? pastaMcp()
let chromium = null
try { if (MCP) chromium = createRequire(path.join(MCP, "index.mjs"))("playwright").chromium } catch { /* sem Playwright neste PC */ }
const html = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "zeev-rc.html"), "utf8")

describe.runIf(!!chromium)("relatório do Zeev (página no formato do Zeev, RC CAPEX)", () => {
  it("formulário inteiro, tabela de itens com todas as colunas e etapas com quem e quando", async () => {
    const b = await chromium.launch()
    try {
      const p = await (await b.newContext({ javaScriptEnabled: false })).newPage()
      await p.setContent(html, { waitUntil: "domcontentloaded" })
      const bruto = await p.evaluate(lerRelatorioNaPagina)
      const g = formularioGuardado(bruto)
      expect(g.formulario.map(x => x.bloco)).toEqual(["Dados da solicitação", "Total da requisição"])
      const campos = Object.fromEntries(g.formulario.flatMap(x => x.campos).map(c => [c.rotulo, c.valor]))
      expect(campos["Tipo de requisição"]).toBe("ZRFU ReqC Def Técnica")
      expect(campos["Nº da requisição no SAP"]).toBe("109999001")
      // a justificativa vem inteira, com as quebras de linha (antes ficava só a 1ª linha)
      expect(campos["Justificativa da solicitação"].split("\n").length).toBeGreaterThan(3)
      const [itens] = g.tabelas
      expect(itens.bloco).toBe("Dados da compra")
      expect(itens.colunas.map(c => c.rotulo)).toEqual(expect.arrayContaining(["Descrição", "Qtde", "Preço", "Total", "Moeda"]))
      expect(itens.linhas[0]).toEqual(expect.arrayContaining(["120.000,00", "1"]))
      expect(g.anexos).toHaveLength(1)
      expect(resumoDoFormulario(g)).toMatchObject({ rcSap: "109999001", estimativa: "R$ 120.000,00" })
      const etapas = etapasGuardadas(bruto.etapas)
      expect(etapas.map(e => e.resultado)).toEqual(["Concluído", "Revisado", "Concluído", "Aprovado"])
      expect(etapas[1]).toMatchObject({ inicio: "2026-10-17 13:01", fim: "2026-10-19 15:20", obs: "Alterar tipo de requisição." })
    } finally {
      await b.close()
    }
  }, 60000)
})

// Leitor novo (06/11/2026): o mesmo HTML sem Chrome (linkedom), com as mesmas respostas do teste acima.
describe("relatório do Zeev lido do HTML, sem Chrome", () => {
  it("dá o mesmo formulário, tabela, anexos e etapas que a leitura no navegador", async () => {
    const { lerRelatorioHtml } = await import("./zeev-coletar.mjs")
    const { relatorio: bruto } = await lerRelatorioHtml(html)
    const g = formularioGuardado(bruto)
    expect(g.formulario.map(x => x.bloco)).toEqual(["Dados da solicitação", "Total da requisição"])
    const campos = Object.fromEntries(g.formulario.flatMap(x => x.campos).map(c => [c.rotulo, c.valor]))
    expect(campos["Tipo de requisição"]).toBe("ZRFU ReqC Def Técnica")
    expect(campos["Nº da requisição no SAP"]).toBe("109999001")
    expect(campos["Justificativa da solicitação"].split("\n").length).toBeGreaterThan(3)
    const [itens] = g.tabelas
    expect(itens.bloco).toBe("Dados da compra")
    expect(itens.colunas.map(c => c.rotulo)).toEqual(expect.arrayContaining(["Descrição", "Qtde", "Preço", "Total", "Moeda"]))
    expect(itens.linhas[0]).toEqual(expect.arrayContaining(["120.000,00", "1"]))
    expect(g.anexos).toHaveLength(1)
    expect(g.anexos[0].url).toMatch(/^https?:\/\//)
    expect(resumoDoFormulario(g)).toMatchObject({ rcSap: "109999001", estimativa: "R$ 120.000,00" })
    const etapas = etapasGuardadas(bruto.etapas)
    expect(etapas.map(e => e.resultado)).toEqual(["Concluído", "Revisado", "Concluído", "Aprovado"])
    expect(etapas[1]).toMatchObject({ inicio: "2026-10-17 13:01", fim: "2026-10-19 15:20", obs: "Alterar tipo de requisição." })
  })

  it("o resultado é igual, campo a campo, ao da leitura no Chrome", async () => {
    if (!chromium) return
    const { lerRelatorioHtml } = await import("./zeev-coletar.mjs")
    const b = await chromium.launch()
    try {
      const p = await (await b.newContext({ javaScriptEnabled: false })).newPage()
      await p.setContent(html, { waitUntil: "domcontentloaded" })
      const noChrome = formularioGuardado(await p.evaluate(lerRelatorioNaPagina))
      const semChrome = formularioGuardado((await lerRelatorioHtml(html)).relatorio)
      const tira = g => JSON.parse(JSON.stringify(g, (k, v) => (k === "url" ? undefined : v)))
      expect(tira(semChrome)).toEqual(tira(noChrome))
    } finally { await b.close() }
  }, 60000)
})

describe("leitor sem Chrome: datas da API, paginação e preenchimento", async () => {
  const { comandosDePreenchimento, continuarLista, dataDaApi, lerRelatorioHtml } = await import("./zeev-coletar.mjs")

  it("data da API: M/D em en-US; se a 1ª parte passa de 12 já é D/M", () => {
    expect(dataDaApi("11/6/2026")).toBe("06/11/2026")
    expect(dataDaApi("22/10/2026")).toBe("22/10/2026")
    expect(dataDaApi("")).toBe("")
  })

  it("lista: sem histórico lê tudo; com histórico para na página só de conhecidas e fechadas (após a 3ª)", () => {
    const conhecidas = new Map([["1", { situacao: "Aprovado" }], ["2", { situacao: "Ongoing" }]])
    expect(continuarLista([{ numero: 1, situacao: "Aprovado" }], 9, conhecidas, false)).toBe(true)
    expect(continuarLista([{ numero: 1, situacao: "Aprovado" }], 2, conhecidas, true)).toBe(true)
    expect(continuarLista([{ numero: 1, situacao: "Aprovado" }], 4, conhecidas, true)).toBe(false)
    expect(continuarLista([{ numero: 3, situacao: "Aprovado" }], 4, conhecidas, true)).toBe(true) // nova
    expect(continuarLista([{ numero: 2, situacao: "Aprovado" }], 4, conhecidas, true)).toBe(true) // mudou
    expect(continuarLista([{ numero: 1, situacao: "Ongoing" }], 4, conhecidas, true)).toBe(true) // aberta
  })

  it("comandos FillValue: aspas, quebras e \u0026 decodificados; 3 argumentos e anexos", () => {
    const html = String.raw`<script>FillValue('1','Zeta & Moraes\nlinha 2');FillValue('2','BRL', 'BRL-Real');fillValueFile('c%2F1','nome_arq','Arq','Download','False','False','3');FillValue('4','d\'agua');</script>`
    expect(comandosDePreenchimento(html)).toEqual([
      { fn: "FillValue", args: ["1", "Zeta & Moraes\nlinha 2"] },
      { fn: "FillValue", args: ["2", "BRL", "BRL-Real"] },
      { fn: "fillValueFile", args: ["c%2F1", "nome_arq", "Arq", "Download", "False", "False", "3"] },
      { fn: "FillValue", args: ["4", "d'agua"] },
    ])
  })

  it("preenche campo, lista, anexo e tabelas múltiplas (campo repetido em duas tabelas vai uma depois da outra)", async () => {
    const campo = (k, x, tipo = "TEXT") => `<div id="div${k}" xid="div${x}" xtype="${tipo}"></div><input type="hidden" name="inp${k}" xname="inp${x}" value="">`
    const html = `<html><body><h1>Instance Report # 99</h1><div id="FormExecute">
      <table class="form"><tr class="group"><td class="group">Dados</td></tr>
        <tr codgroup="1"><td class="col0">Empresa</td><td class="col1">${campo(10, "empresa")}</td></tr>
        <tr codgroup="1"><td class="col0">Moeda</td><td class="col1">${campo(11, "moeda", "SELECT")}</td></tr>
        <tr codgroup="1"><td class="col0">Proposta</td><td class="col1">${campo(12, "proposta", "FILE")}</td></tr></table>
      <table class="form-custom" mult="S"><caption>Itens</caption><tr class="header"><td>Item</td><td>Contrato</td></tr>
        <tr><td>${campo(20, "item")}</td><td>${campo(30, "contrato")}</td></tr></table>
      <table class="form-custom" mult="S"><caption>Fora</caption><tr class="header"><td>Descrição</td><td>Contrato</td></tr>
        <tr><td>${campo(21, "desc")}</td><td>${campo(30, "contrato")}</td></tr></table></div>
      <table><tr><td><strong title="T01">T01 - Abrir</strong></td><td><div>11/5/2026</div><div>2:30 PM</div></td><td><div>11/5/2026</div><div>3:00 PM</div></td><td><img title="Completed"></td><td><strong>Aprovado</strong></td><td></td></tr></table>
      <script>FillValue('10','700004 - EMPRESA X');FillValue('11','BRL', 'BRL-Real');FillValue('12','../Storage/x.pdf');fillValueFile('c1','proposta_x','Proposta','Download','False','False','12');
      FillValue('20','A');FillValue('20','B');FillValue('30','K1');FillValue('30','K2');FillValue('30','K3');FillValue('21','fora 1');</script></body></html>`
    const { relatorio, numero } = await lerRelatorioHtml(html)
    expect(numero).toBe(99)
    const g = formularioGuardado(relatorio)
    const campos = Object.fromEntries(g.formulario[0].campos.map(c => [c.rotulo, c.valor]))
    expect(campos).toEqual({ Empresa: "700004 - EMPRESA X", Moeda: "BRL" }) // lista: o código, como na tela
    expect(g.anexos).toEqual([{ nome: "proposta_x", url: "https://zeev.exemplo.com/document/preview/proposta_x?c=c1", onde: "Proposta" }])
    expect(g.tabelas.find(t => t.bloco === "Itens").linhas).toEqual([["A", "K1"], ["B", "K2"]])
    expect(g.tabelas.find(t => t.bloco === "Fora").linhas).toEqual([["fora 1", "K3"]])
    expect(etapasGuardadas(relatorio.etapas)).toMatchObject([{ etapa: "T01 - Abrir", inicio: "2026-11-05 14:30", fim: "2026-11-05 15:00", resultado: "Aprovado" }])
  })
})
