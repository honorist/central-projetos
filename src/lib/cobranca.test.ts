import { describe, expect, it } from "vitest"
import { mensagemWhatsRc, montarCobrancaMedicao, montarCobrancaProjeto, montarCobrancaSeguranca } from "./cobranca"

describe("montarCobrancaMedicao", () => {
  it("pergunta se o saldo dos pedidos marcados será medido por completo, com o total a medir", () => {
    const e = montarCobrancaMedicao({ fornecedor: "CONTRATADA EXEMPLO ENGENHARIA", contrato: "4699999002", pedidos: [
      { pedido: "3699999009", rc: "109999003", data: "13/07/2026", descricao: "Engenharia das torres G1 e G2\nConsultor: Wagner", valor: 73599.14, realizado: 68954.15, compromissado: 4644.99 },
      { pedido: "3600029000", data: "01/09/2026", descricao: "Mão de obra <Contratada Exemplo>", valor: 1000, realizado: 0, compromissado: 1000 },
    ] })
    expect(e.assunto).toMatch(/^Contrato 4699999002: saldo a medir de 2 pedidos \(R\$\s?5\.644,99\)$/)
    expect(e.texto).toContain("se o serviço será medido por completo ou não")
    expect(e.texto).toContain("Total a medir: R$")
    expect(e.html).toContain("Engenharia das torres G1 e G2<br>Consultor: Wagner")
    expect(e.html).toContain("Mão de obra &lt;Contratada Exemplo&gt;")
    expect(e.para).toBe("")
  })
})

describe("mensagemWhatsRc", () => {
  it("cumprimenta quem está com a liberação e traz RC, descritivo e valor", () => {
    const m = mensagemWhatsRc({ rc: "109999006", descricao: "Fabricação, solda e montagem interlig GN", valor: 250000, valorUsd: 49442.29, aguardando: "GE com Renato Augusto Quintela" },
      "Reforma da casa de bombas", new Date(2026, 9, 22, 9, 0))
    expect(m.para).toBe("Renato Augusto Quintela")
    expect(m.texto).toMatch(/^Prezado Renato, bom dia\./)
    expect(m.texto).toContain("verifique no SAP a RC 109999006, que está aguardando a liberação GE.")
    expect(m.texto).toContain("Descritivo: Fabricação, solda e montagem interlig GN")
    expect(m.texto).toMatch(/Valor: US\$\s?49\.442,29 \(R\$\s?250\.000,00\)/)
    expect(m.texto).toContain("Projeto: Reforma da casa de bombas")
  })
  it("sem aprovador identificado usa saudação genérica", () => {
    expect(mensagemWhatsRc({ rc: "1", valor: 10 }, undefined, new Date(2026, 9, 22, 15, 0)).texto).toMatch(/^Prezado\(a\), boa tarde\./)
  })
})

describe("montarCobrancaSeguranca", () => {
  const e = montarCobrancaSeguranca({ contrato: "4699999002", contratada: "504 CONTRATADA EXEMPLO ENGENHARIA", empresas: [
    { nome: "504 OMEGA ENGENHARIA", papel: "subcontratada", pendencias: [
      { tipo: "Prestador", prestador: "FULANO <X>", documento: "ASO", situacao: "Vence em 20 dias", nivel: "avencer", validade: "17/11/2026", dias: 20 },
    ] },
    { nome: "504 KAPA PROJETOS", papel: "subcontratada", pendencias: [] },
    { nome: "504 CONTRATADA EXEMPLO ENGENHARIA", papel: "principal", pendencias: [
      { tipo: "Empresa", documento: "PGR", situacao: "Vencido", nivel: "vencido", validade: "01/10/2026", dias: -27 },
    ] },
  ] })
  it("um email só para a contratada, com o total do contrato; Para em branco (o Rainbow não tem e-mail)", () => {
    expect(e.assunto).toBe("[CT 4699999002] Documentação de segurança pendente: 504 CONTRATADA EXEMPLO ENGENHARIA (2 itens)")
    expect(e.para).toBe("")
    expect(e.texto).toContain("inclusive junto às subcontratadas")
  })
  it("um bloco por empresa com pendência, a contratada primeiro", () => {
    expect(e.html).toContain("FULANO &lt;X&gt;")
    expect(e.texto).not.toContain("ACX")
    const i = e.texto.indexOf("504 CONTRATADA EXEMPLO ENGENHARIA (contratada):"), j = e.texto.indexOf("504 OMEGA ENGENHARIA (subcontratada):")
    expect(i).toBeGreaterThan(-1)
    expect(j).toBeGreaterThan(i)
    expect(e.texto).toContain("- Documento da empresa | PGR | Vencido | validade 01/10/2026 | vencido há 27 dias")
    expect(e.texto).toContain("- FULANO <X> | ASO | Vence em 20 dias | validade 17/11/2026 | 20 dias")
  })
})

describe("montarCobrancaProjeto", () => {
  const docs = [
    { item: "999-605-32003-001", rev: "0", titulo: "Diagrama", etapa: "[DE] Emissão", comQuem: "Ivo Mendonca", desde: "2025-06-17", diasParado: 528 },
    { item: "382-201-0012", rev: "1", titulo: "Queimador", etapa: "[DE] Comentário", comQuem: "Gustavo Lima Prado", desde: "2026-10-01", diasParado: 57 },
  ]
  it("um email do projeto para todos que seguram, com a coluna Com quem", () => {
    const e = montarCobrancaProjeto({ projeto: "Queima de H2", docs, comEmpresa: d => d.comQuem === "Gustavo Lima Prado" })
    expect(e.assunto).toBe("Documentos pendentes no GreenDocs: Queima de H2 (2 itens)")
    expect(e.html).toContain("Com quem")
    expect(e.texto).toContain("| com Ivo Mendonca |")
    expect(e.texto.startsWith("Prezados,")).toBe(true)
    // sem cadastro: só quem é da EMPX vai pelo nome no Para (o Outlook resolve)
    expect(e.para).toBe("Gustavo Lima Prado")
  })
  it("com cadastro: e-mail de cada um e aviso de quem ficou sem", () => {
    const e = montarCobrancaProjeto({ projeto: "Queima de H2", docs, comEmpresa: d => d.comQuem === "Gustavo Lima Prado",
      cadastro: [{ id: "u1", nome: "Ivo Mendonca", email: "ivo@fornecedor.com" }] as never })
    expect(e.para).toBe("ivo@fornecedor.com; Gustavo Lima Prado")
    expect(e.aviso).toContain("Gustavo Lima Prado")
  })
})

import { escaparHtml, linhaRetomando, montarCobranca } from "./cobranca"

describe("recobrança cita a anterior (29/11/2026)", () => {
  const ant = { em: "2026-11-25T13:00:00.000Z", assunto: "Pendências X" }
  it("linha no formato combinado, com a data local dd/mm", () => {
    expect(linhaRetomando(ant)).toBe("Retomando o e-mail de 25/11 sobre Pendências X.")
  })
  it("montarCobranca põe a linha logo depois da saudação, no HTML e no texto", () => {
    const c = montarCobranca({ projeto: "P", empresa: "EMPX", pessoas: ["Fulano"], docs: [], anterior: ant })
    expect(c.texto.split("\n").slice(0, 3)).toEqual(["Prezado(a) Fulano,", "", "Retomando o e-mail de 25/11 sobre Pendências X."])
    expect(c.html).toContain("Retomando o e-mail de 25/11 sobre Pendências X.")
    expect(montarCobranca({ projeto: "P", empresa: "EMPX", pessoas: ["Fulano"], docs: [] }).texto).not.toContain("Retomando")
  })
  it("montarCobrancaProjeto repassa a anterior", () => {
    expect(montarCobrancaProjeto({ projeto: "P", docs: [], comEmpresa: () => true, anterior: ant }).texto).toContain("Retomando o e-mail de 25/11")
  })
  it("escaparHtml", () => {
    expect(escaparHtml("A<B & C")).toBe("A&lt;B &amp; C")
  })
})

import { montarCobrancaRc } from "./cobranca"

describe("e-mail de cobrança de RC (29/11/2026)", () => {
  const rc = { rc: "1012345678", descricao: "Válvula <DN50>", valor: 5000, valorUsd: 1000, aguardando: "GE com RENATO AUGUSTO QUINTELA" }
  it("para quem está com a etapa, pelo cadastro; texto formal com RC, descritivo, valor e projeto", () => {
    const c = montarCobrancaRc(rc, { projeto: "Queima H2", cadastro: [{ nome: "Renato Augusto Quintela", email: "rquintela@exemplo.com" }] as never })
    expect(c.para).toBe("rquintela@exemplo.com")
    expect(c.assunto).toBe("RC 1012345678 aguardando liberação GE")
    expect(c.texto).toContain("Prezado Renato,")
    expect(c.texto).toContain("Descritivo: Válvula <DN50>")
    expect(c.texto).toContain("Projeto: Queima H2")
    expect(c.html).toContain("Válvula &lt;DN50&gt;")
  })
  it("sem cadastro: o nome no Para, com aviso", () => {
    const c = montarCobrancaRc(rc, {})
    expect(c.para).toBe("Renato Augusto Quintela")
    expect(c.aviso).toMatch(/Sem e-mail no cadastro/)
  })
  it("recobrança", () => {
    expect(montarCobrancaRc(rc, { anterior: { em: "2026-11-25T13:00:00.000Z", assunto: "RC 1012345678 aguardando liberação GE" } }).texto).toContain("Retomando o e-mail de 25/11")
  })
})

import { montarCobrancaZeev } from "./cobranca"

describe("e-mail de cobrança do Zeev (29/11/2026)", () => {
  const z = { id: "739689", processo: "OS <serviço>", etapa: "T12 - Autorizar", desde: "2026-11-20", prazo: "2026-11-25", titulo: "Troca A<B & C", link: "https://zeev.exemplo.com/x?a=1&b=2", para: "fulano@exemplo.com" }
  it("escapa título e processo no HTML; o texto fica limpo", () => {
    const c = montarCobrancaZeev(z)
    expect(c.html).toContain("Troca A&lt;B &amp; C")
    expect(c.html).toContain("OS &lt;serviço&gt;")
    expect(c.html).toContain('href="https://zeev.exemplo.com/x?a=1&amp;b=2"')
    expect(c.texto).toContain("Troca A<B & C")
    expect(c.assunto).toBe("Zeev #739689: T12 - Autorizar")
    expect(c.para).toBe("fulano@exemplo.com")
  })
  it("recobrança e sem e-mail", () => {
    expect(montarCobrancaZeev({ ...z, anterior: { em: "2026-11-25T13:00:00.000Z", assunto: "Zeev #739689: T12 - Autorizar" } }).texto).toContain("Retomando o e-mail de 25/11")
    expect(montarCobrancaZeev({ ...z, para: undefined }).aviso).toMatch(/e-mail de quem está na etapa/)
  })
})

describe("revisão da Etapa 2: assunto identifica o documento; escape de aspas", () => {
  it("um documento só: o assunto traz o código e a revisão", () => {
    const c = montarCobranca({ projeto: "P", empresa: "EMPX", pessoas: ["Fulano"], docs: [{ item: "DE-01", rev: "B" } as never] })
    expect(c.assunto).toBe("Documento DE-01 rev B pendente no GreenDocs: P")
  })
  it("escaparHtml escapa aspas (atributo href)", () => {
    expect(escaparHtml('a"b')).toBe("a&quot;b")
  })
})
