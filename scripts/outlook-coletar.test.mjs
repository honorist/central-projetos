import { describe, expect, it } from "vitest"
import { entradaComPrevia, pontuar, selecionarEmails } from "./outlook-coletar.mjs"

describe("e-mails importantes (funções puras do coletor do Outlook)", () => {
  it("pontua: importância alta, sinalizado, remetente prioritário, enviado para mim e pedido de retorno", () => {
    const e = { importancia: "alta", sinalizado: true, de: "Bruno Quintanilha", para: "Ana Souza", assunto: "Favor confirmar o prazo?" }
    const p = pontuar(e)
    expect(p.pontos).toBe(3 + 3 + 3 + 2 + 1)
    expect(p.motivos).toEqual(["alta importância", "sinalizado", "remetente prioritário", "enviado para você", "pede retorno"])
    expect(pontuar({ de: "Alguém", assunto: "FYI" }).pontos).toBe(0)
  })

  it("seleciona só e-mail (classe 43) não lido, não respondido, não automático e sem resposta minha depois", () => {
    const base = { classe: 43, respondido: "nao", lido: false, recebido: "2026-10-23T10:00:00" }
    const entrada = [
      { ...base, id: "1", de: "Fulano", email_de: "fulano@x.com", assunto: "Pedido A", conversa: "Pedido A" },
      { ...base, id: "2", de: "no-reply", email_de: "noreply@zeev.it", assunto: "Notificação" }, // automático
      { ...base, id: "3", de: "Beltrano", email_de: "b@x.com", assunto: "Convite: reunião" }, // assunto automático
      { ...base, id: "4", de: "Ciclano", email_de: "c@x.com", assunto: "Pedido B", conversa: "Pedido B" }, // já respondi depois
      { ...base, id: "5", de: "Eu", email_de: "eu@exemplo.com", assunto: "Rascunho" }, // meu
      { ...base, id: "6", de: "Lido", email_de: "l@x.com", assunto: "Já li", lido: true },
      { ...base, id: "7", classe: 46, de: "Reunião", email_de: "r@x.com", assunto: "Convite" }, // não é e-mail
    ]
    const enviados = [{ conversa: "RE: Pedido B", recebido: "2026-10-23T11:00:00" }]
    const sel = selecionarEmails(entrada, enviados, "eu@exemplo.com")
    expect(sel.map(e => e.id)).toEqual(["1"])
    expect(sel[0]).toHaveProperty("pontos")
  })

  it("prévias: do cache quando nenhum e-mail é novo; relidas (uma vez) quando há novo; ids que saíram somem do cache", async () => {
    const chamadas = []
    const listar = async previa => { chamadas.push(previa); return { itens: [{ id: "a", assunto: "A", ...(previa ? { previa: "corpo A" } : {}) }, { id: "b", assunto: "B", ...(previa ? { previa: "corpo B" } : {}) }] } }
    const r1 = await entradaComPrevia(listar, { a: "corpo A antigo", c: "sumiu" })
    expect(chamadas).toEqual([false, true]) // "b" era novo: pediu as prévias
    expect(r1.doCache).toBe(false)
    expect(r1.previas).toEqual({ a: "corpo A", b: "corpo B" })
    chamadas.length = 0
    const r2 = await entradaComPrevia(listar, r1.previas)
    expect(chamadas).toEqual([false]) // nada novo: só a listagem leve
    expect(r2.doCache).toBe(true)
    expect(r2.itens.map(e => e.previa)).toEqual(["corpo A", "corpo B"])
  })
})

import { resumoEnviados } from "./outlook-coletar.mjs"

describe("enviados no snapshot, para conferir as cobranças (29/11/2026)", () => {
  it("só assunto, para, cc e data; sem corpo, prévia nem id", () => {
    const r = resumoEnviados([{ id: "X", classe: 43, assunto: "Pendências", para: "Fulano da Silva", cc: "Beltrano", recebido: "2026-11-29T10:05:00", previa: "texto", anexos: 2 }, { id: "Y", classe: 53, assunto: "Convite" }])
    expect(r).toEqual([{ assunto: "Pendências", para: "Fulano da Silva", cc: "Beltrano", data: new Date("2026-11-29T10:05:00").toISOString() }])
  })
  it("hora local do Outlook ('2026-11-29 10:05') vira ISO (revisão 29/11)", () => {
    expect(resumoEnviados([{ classe: 43, assunto: "a", recebido: "2026-11-29 10:05" }])[0].data).toBe(new Date(2026, 10, 29, 10, 5).toISOString())
  })
})

describe("Outlook em Trabalhar Offline (02/12/2026: caixa parada desde 27/11 sem aviso)", () => {
  it("online, ou religado pela coleta: sem aviso", async () => {
    const { avisoOutlookOffline } = await import("./outlook-coletar.mjs")
    expect(avisoOutlookOffline({ ok: true, offline: false, estavaOffline: false })).toBe("")
    expect(avisoOutlookOffline({ ok: true, offline: false, estavaOffline: true, religou: true })).toBe("")
  })
  it("continua offline: aviso diz o que fazer; a checagem que falhou não vira aviso", async () => {
    const { avisoOutlookOffline } = await import("./outlook-coletar.mjs")
    expect(avisoOutlookOffline({ ok: true, offline: true, estavaOffline: true, religou: false })).toMatch(/Trabalhar Offline.*Enviar\/Receber/)
    expect(avisoOutlookOffline({ ok: false, erro: "sem resposta" })).toBe("")
  })
})
