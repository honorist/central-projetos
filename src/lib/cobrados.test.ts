import { describe, expect, it } from "vitest"
import { TOLERANCIA_ENVIO_MIN, foiEnviada, historicoDoItem, registroDaCobranca } from "./cobrados"
import type { Cobrado, EmailEnviado, Pessoa } from "./tipos"

const cob = (o: Partial<Cobrado> = {}): Cobrado => ({ id: "cob_1", criadoEm: "", atualizadoEm: "", itens: ["gd:77"], quem: "Fulano", para: "Fulano da Silva", assunto: "Pendências GreenDocs", criadaEm: "2026-11-29T10:00:00.000Z", via: "rascunho", ...o } as Cobrado)
const env = (o: Partial<EmailEnviado> = {}): EmailEnviado => ({ assunto: "Pendências GreenDocs", para: "Fulano da Silva", cc: "", data: "2026-11-29T10:05:00.000Z", ...o })
const min = (n: number) => new Date(Date.parse("2026-11-29T10:00:00.000Z") + n * 60000).toISOString()

describe("cobrança enviada = achada nos Itens Enviados (29/11/2026)", () => {
  it("mesmo assunto e destinatário, depois de criada", () => {
    expect(foiEnviada(cob(), [env()])).toBe("2026-11-29T10:05:00.000Z")
  })
  it(`aceita até ${TOLERANCIA_ENVIO_MIN} min antes da hora registrada (pequeno desvio de relógio)`, () => {
    expect(TOLERANCIA_ENVIO_MIN).toBe(10)
    expect(foiEnviada(cob(), [env({ data: min(-9) })])).toBe(min(-9))
    expect(foiEnviada(cob(), [env({ data: min(-11) })])).toBeNull()
  })
  it("espaço e maiúscula não importam; RE: no começo é outro e-mail", () => {
    expect(foiEnviada(cob({ assunto: "  Pendências  GreenDocs " }), [env({ assunto: "pendências greendocs" })])).not.toBeNull()
    expect(foiEnviada(cob(), [env({ assunto: "RE: Pendências GreenDocs" })])).toBeNull()
  })
  it("destinatário por nome ou por e-mail (o cadastro liga um ao outro)", () => {
    const cadastro = [{ nome: "Fulano da Silva", email: "fulano@exemplo.com" }] as Pessoa[]
    expect(foiEnviada(cob({ para: "fulano@exemplo.com" }), [env()], cadastro)).not.toBeNull()
    expect(foiEnviada(cob({ para: "fulano@exemplo.com" }), [env({ para: "fulano@exemplo.com" })])).not.toBeNull()
    expect(foiEnviada(cob({ para: "fulano da silva" }), [env({ para: "Fulano da Silva; Outro" })])).not.toBeNull()
  })
  it("destinatário em cópia conta; faltando um dos destinatários não casa", () => {
    expect(foiEnviada(cob({ para: "Fulano da Silva; Beltrano" }), [env({ cc: "Beltrano" })])).not.toBeNull()
    expect(foiEnviada(cob({ para: "Fulano da Silva; Beltrano" }), [env()])).toBeNull()
  })
})

describe("histórico do item", () => {
  it("duas cobranças, só a mais antiga enviada: 1 enviada e o rascunho mais novo pendente", () => {
    const c1 = cob({ id: "cob_a", criadaEm: "2026-11-20T10:00:00.000Z" })
    const c2 = cob({ id: "cob_b", criadaEm: "2026-11-28T10:00:00.000Z", assunto: "Pendências GreenDocs 2" })
    const h = historicoDoItem("gd:77", [c1, c2], [env({ data: "2026-11-20T10:30:00.000Z" })])
    expect(h.enviadas.map(e => e.em)).toEqual(["2026-11-20T10:30:00.000Z"])
    expect(h.rascunhoPendente).toBe("2026-11-28T10:00:00.000Z")
  })
  it("só a mais nova enviada: sem rascunho pendente", () => {
    const c1 = cob({ id: "cob_a", criadaEm: "2026-11-20T10:00:00.000Z", assunto: "Velho" })
    const c2 = cob({ id: "cob_b", criadaEm: "2026-11-28T10:00:00.000Z" })
    const h = historicoDoItem("gd:77", [c1, c2], [env({ data: "2026-11-28T10:10:00.000Z" })])
    expect(h.enviadas).toHaveLength(1)
    expect(h.rascunhoPendente).toBeNull()
  })
  it("item que nunca foi cobrado", () => {
    expect(historicoDoItem("gd:1", [cob()], [env()])).toEqual({ enviadas: [], rascunhoPendente: null })
  })
})

describe("registro gravado pela janela", () => {
  it("usa o Para e o Assunto que ficaram na janela, não os sugeridos", () => {
    const r = registroDaCobranca({ itens: ["x"], quem: "Fulano", para: "editado@exemplo.com", assunto: "Assunto editado", via: "copiado" }, new Date("2026-11-29T10:00:00.000Z"))
    expect(r).toEqual({ itens: ["x"], quem: "Fulano", para: "editado@exemplo.com", assunto: "Assunto editado", via: "copiado", criadaEm: "2026-11-29T10:00:00.000Z" })
  })
})

import { anteriorDosItens } from "./cobrados"

describe("cobrança anterior de um e-mail com vários itens", () => {
  it("a enviada mais recente entre os itens", () => {
    const c1 = cob({ id: "a", itens: ["gd:1"], criadaEm: "2026-11-20T10:00:00.000Z", assunto: "Velho" })
    const c2 = cob({ id: "b", itens: ["gd:2"], criadaEm: "2026-11-25T10:00:00.000Z", assunto: "Novo" })
    const enviados = [env({ assunto: "Velho", data: "2026-11-20T10:10:00.000Z" }), env({ assunto: "Novo", data: "2026-11-25T10:10:00.000Z" })]
    expect(anteriorDosItens(["gd:1", "gd:2"], [c1, c2], enviados)).toEqual({ em: "2026-11-25T10:10:00.000Z", assunto: "Novo" })
    expect(anteriorDosItens(["gd:9"], [c1, c2], enviados)).toBeUndefined()
  })
})

import { rotuloHistorico } from "./cobrados"

describe("texto do histórico na linha do item", () => {
  it("enviadas: há quantos dias e qual vez", () => {
    expect(rotuloHistorico({ enviadas: [{ em: "2026-11-20T10:00:00.000Z", assunto: "a" }, { em: "2026-11-26T15:00:00.000Z", assunto: "b" }], rascunhoPendente: null }, "2026-11-29"))
      .toEqual({ enviado: "cobrado há 3 dias (2ª vez)", pendente: null })
    expect(rotuloHistorico({ enviadas: [{ em: "2026-11-29T10:00:00.000Z", assunto: "a" }], rascunhoPendente: null }, "2026-11-29").enviado).toBe("cobrado hoje (1ª vez)")
    expect(rotuloHistorico({ enviadas: [{ em: "2026-11-28T10:00:00.000Z", assunto: "a" }], rascunhoPendente: null }, "2026-11-29").enviado).toBe("cobrado há 1 dia (1ª vez)")
  })
  it("rascunho ainda não enviado", () => {
    expect(rotuloHistorico({ enviadas: [], rascunhoPendente: "2026-11-27T13:00:00.000Z" }, "2026-11-29")).toEqual({ enviado: null, pendente: "rascunho de 27/11 não enviado" })
  })
  it("nunca cobrado: nada", () => {
    expect(rotuloHistorico({ enviadas: [], rascunhoPendente: null }, "2026-11-29")).toEqual({ enviado: null, pendente: null })
  })
})

import { historicoDosItens } from "./cobrados"

describe("histórico de uma linha com vários documentos", () => {
  it("o mesmo e-mail para 2 documentos conta 1 vez; rascunho pendente só se mais novo que a última enviada", () => {
    const c1 = cob({ id: "a", itens: ["gd:1", "gd:2"], criadaEm: "2026-11-20T10:00:00.000Z", assunto: "A" })
    const c2 = cob({ id: "b", itens: ["gd:2"], criadaEm: "2026-11-27T10:00:00.000Z", assunto: "B" })
    const h = historicoDosItens(["gd:1", "gd:2"], [c1, c2], [env({ assunto: "A", data: "2026-11-20T10:05:00.000Z" })])
    expect(h.enviadas).toHaveLength(1)
    expect(h.rascunhoPendente).toBe("2026-11-27T10:00:00.000Z")
  })
})

import { chaveDoc, chaveRc } from "./cobrados"

describe("chaves iguais às da Hoje (o histórico vale em qualquer tela)", () => {
  it("documento com id e revisão; RC com item", () => {
    expect(chaveDoc({ docId: 77, item: "DE-01", rev: "2" })).toBe("gd:77:2")
    expect(chaveDoc({ item: "DE-01" })).toBe("gd:DE-01:")
    expect(chaveRc({ rc: "1012345678", item: "10" })).toBe("rc:1012345678:10")
    expect(chaveRc({ rc: "1012345678" })).toBe("rc:1012345678:")
  })
})

describe("revisão da Etapa 2: casamento com os Enviados reais (29/11)", () => {
  const cadastro = [{ nome: "Sergio Vilela de Moura", email: "svilela@exemplo.com" }, { nome: "Renato Augusto Quintela", email: "rquintela@exemplo.com" }] as Pessoa[]
  it("C1: destinatário interno vem como 'Nome (Empx Brasil)' e o registro tem o e-mail", () => {
    expect(foiEnviada(cob({ para: "svilela@exemplo.com" }), [env({ para: "Sergio Vilela de Moura (Empx Brasil)", data: "2026-11-29 07:05" })], cadastro)).not.toBeNull()
  })
  it("C1: nome curto do Outlook casa com o nome completo do cadastro", () => {
    expect(foiEnviada(cob({ para: "rquintela@exemplo.com" }), [env({ para: "Renato Quintela (Empx Brasil)" })], cadastro)).not.toBeNull()
  })
  it("C2: um envio só vale para o registro mais recente antes dele (o rascunho antigo de outro item não vira enviado)", () => {
    const a = cob({ id: "a", itens: ["gd:A:"], criadaEm: "2026-11-01T10:00:00.000Z" })
    const b = cob({ id: "b", itens: ["gd:B:"], criadaEm: "2026-11-20T10:00:00.000Z" })
    const enviados = [env({ data: "2026-11-20T10:05:00.000Z" })]
    expect(historicoDoItem("gd:A:", [a, b], enviados).enviadas).toEqual([])
    expect(historicoDoItem("gd:B:", [a, b], enviados).enviadas).toHaveLength(1)
  })
  it("I1: copiar e depois criar o rascunho, com um envio só: 1ª vez", () => {
    const c1 = cob({ id: "c1", via: "copiado", criadaEm: "2026-11-29T10:00:00.000Z" })
    const c2 = cob({ id: "c2", via: "rascunho", criadaEm: "2026-11-29T10:01:00.000Z" })
    const h = historicoDoItem("gd:77", [c1, c2], [env({ data: "2026-11-29T10:05:00.000Z" })])
    expect(h.enviadas).toHaveLength(1)
    expect(h.rascunhoPendente).toBeNull()
  })
  it("C3: Para vazio nunca casa", () => {
    expect(foiEnviada(cob({ para: "" }), [env({ para: "Qualquer Um" })])).toBeNull()
  })
  it("I3: hora local do Outlook ('2026-11-29 10:05') comparada como data; rascunho antes do último envio não fica pendente", () => {
    const antes = cob({ id: "x", itens: ["k"], assunto: "Outro", criadaEm: new Date(2026, 10, 29, 8, 0).toISOString() })
    const depois = cob({ id: "y", itens: ["k"], criadaEm: new Date(2026, 10, 29, 10, 0).toISOString() })
    const h = historicoDoItem("k", [antes, depois], [env({ data: "2026-11-29 10:05" })])
    expect(h.enviadas).toHaveLength(1)
    expect(h.rascunhoPendente).toBeNull()
  })
  it("I4: envio já gravado no registro vale mesmo fora da janela de 90 dias dos Enviados", () => {
    expect(historicoDoItem("gd:77", [cob({ enviadaEm: "2026-07-01T10:00:00.000Z" })], []).enviadas).toHaveLength(1)
  })
  it("I2: cópia não achada tem texto próprio", () => {
    expect(rotuloHistorico({ enviadas: [], rascunhoPendente: "2026-11-27T13:00:00.000Z", pendenteVia: "copiado" }, "2026-11-29").pendente).toBe("e-mail copiado em 27/11 não achado nos Enviados")
  })
})
