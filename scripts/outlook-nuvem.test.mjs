import { describe, expect, it } from "vitest"
import { emailDoConector, enviadoDoConector, eventoDoConector, horaLocal, montarSnapshotNuvem } from "./outlook-nuvem.mjs"

// tudo inventado; a configuração dos testes é a de exemplo (eu "Ana Souza", prioritário "Bruno Quintanilha")
const pad = n => String(n).padStart(2, "0")
const local = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` }

describe("hora do conector na hora local do servidor (AAAA-MM-DD HH:MM, como o motor do PC)", () => {
  it("com fuso (Z ou deslocamento) converte; sem fuso fica a hora de parede", () => {
    expect(horaLocal("2026-12-10T13:05:00Z")).toBe(local(Date.UTC(2026, 11, 10, 13, 5)))
    expect(horaLocal("2026-12-10T10:05:00-03:00")).toBe(local(Date.UTC(2026, 11, 10, 13, 5)))
    expect(horaLocal("2026-12-10T10:05:00.0000000")).toBe("2026-12-10 10:05")
    expect(horaLocal({ dateTime: "2026-12-10T13:05:00.0000000", timeZone: "UTC" })).toBe(local(Date.UTC(2026, 11, 10, 13, 5)))
    expect(horaLocal({ dateTime: "2026-12-10T10:05:00.0000000", timeZone: "E. South America Standard Time" })).toBe("2026-12-10 10:05")
    expect(horaLocal(undefined)).toBe("")
    expect(horaLocal("lixo")).toBe("")
  })
  it("dia inteiro fica no dia escrito, sem fuso (meia-noite UTC não vira o dia anterior)", () => {
    expect(horaLocal({ dateTime: "2026-12-10T00:00:00.0000000", timeZone: "UTC" }, true)).toBe("2026-12-10 00:00")
    expect(horaLocal("2026-12-10T00:00:00Z", true)).toBe("2026-12-10 00:00")
  })
})

describe("campos do conector nos campos do coletor", () => {
  it("email: remetente, para (só nomes), importância, anexos 0/1, prévia de 250, não respondido", () => {
    const e = emailDoConector({
      id: "m1", subject: "Favor revisar", sender: "fulano@exemplo.com", senderName: "Fulano Teste",
      recipients: ["ana@exemplo.com", "beltrano@exemplo.com"],
      namedRecipients: [{ name: "Ana Souza", email: "ana@exemplo.com" }, { name: "Beltrano", email: "beltrano@exemplo.com" }],
      receivedDateTime: "2026-12-10T10:05:00", summary: "x".repeat(300), hasAttachments: true, importance: "high", isRead: false, isDraft: false,
      webLink: "https://exemplo.com/m1",
    })
    expect(e).toEqual({
      id: "m1", de: "Fulano Teste", email_de: "fulano@exemplo.com", assunto: "Favor revisar", recebido: "2026-12-10 10:05",
      para: "Ana Souza; Beltrano", cc: "", importancia: "alta", sinalizado: false, lido: false, anexos: 1, previa: "x".repeat(250),
      conversa: "", respondido: "nao", classe: 43,
    })
  })
  it("email: sem nomes usa os endereços; rascunho não é e-mail recebido; remetente em objeto", () => {
    const e = emailDoConector({ id: "m2", sender: { emailAddress: { name: "Ciclano", address: "c@exemplo.com" } }, recipients: ["a@exemplo.com"], importance: "Low", isRead: "true", isDraft: true, hasAttachments: false })
    expect(e).toMatchObject({ de: "Ciclano", email_de: "c@exemplo.com", para: "a@exemplo.com", importancia: "baixa", lido: true, anexos: 0, previa: "" })
    expect(e.classe).not.toBe(43)
  })
  it("enviado: assunto, para e a hora do envio", () => {
    expect(enviadoDoConector({ id: "s1", subject: "RE: Pedido", namedRecipients: [{ name: "Fulano" }], sentDateTime: "2026-12-10T11:00:00", receivedDateTime: "2026-12-10T10:59:00" }))
      .toEqual({ assunto: "RE: Pedido", para: "Fulano", cc: "", recebido: "2026-12-10 11:00", conversa: "", classe: 43 })
  })
  it("evento: resposta, disponibilidade, recorrente, Teams pelo resumo ou local, participantes por nome", () => {
    const ev = eventoDoConector({
      id: "e1", subject: "Reunião de obra", organizer: "o@exemplo.com", organizerName: "Organizador Teste",
      attendees: [{ name: "Ana Souza", email: "a@exemplo.com" }, "b@exemplo.com"],
      start: { dateTime: "2026-12-11T14:00:00.0000000", timeZone: "E. South America Standard Time" },
      end: { dateTime: "2026-12-11T15:00:00.0000000", timeZone: "E. South America Standard Time" },
      location: { displayName: "Sala 1" }, summary: "Entrar na reunião do Microsoft Teams", showAs: "busy", isAllDay: false,
      isCancelled: false, isOrganizer: false, calendarOwnerResponse: "tentativelyAccepted", recurrence: { pattern: {} },
    })
    expect(ev).toEqual({
      id: "e1", assunto: "Reunião de obra", inicio: "2026-12-11 14:00", fim: "2026-12-11 15:00", dia_inteiro: false, local: "Sala 1",
      organizador: "Organizador Teste", minha_resposta: "provisorio", disponibilidade: "ocupado", recorrente: true, teams: true,
      participantes: "Ana Souza; b@exemplo.com",
    })
    expect(eventoDoConector({ id: "e2", isOrganizer: true, calendarOwnerResponse: { response: "none" }, start: "2026-12-12T00:00:00Z", isAllDay: true, location: "Sala 2" }))
      .toMatchObject({ minha_resposta: "organizador", dia_inteiro: true, inicio: "2026-12-12 00:00", local: "Sala 2", recorrente: false, teams: false })
    expect(eventoDoConector({ id: "e3", calendarOwnerResponse: "declined" })).toMatchObject({ minha_resposta: "recusado", fim: undefined })
    expect(eventoDoConector({ id: "e4", calendarOwnerResponse: "notResponded" }).minha_resposta).toBe("nao respondido")
  })
})

describe("snapshot da nuvem com a seleção do coletor do PC", () => {
  const bruto = {
    conta: "ana@exemplo.com",
    emails: [
      { id: "1", subject: "Pedido A", senderName: "Fulano", sender: "fulano@exemplo.com", namedRecipients: [{ name: "Ana Souza" }], receivedDateTime: "2026-12-10T10:00:00", isRead: false },
      { id: "2", subject: "Notificação", senderName: "no-reply", sender: "noreply@exemplo.com", receivedDateTime: "2026-12-10T09:00:00", isRead: false },
      { id: "3", subject: "Pedido B", senderName: "Ciclano", sender: "c@exemplo.com", receivedDateTime: "2026-12-10T08:00:00", isRead: false },
      { id: "4", subject: "Já li", senderName: "Beltrano", sender: "b@exemplo.com", receivedDateTime: "2026-12-10T07:00:00", isRead: true },
      { id: "5", subject: "Meu", senderName: "Ana Souza", sender: "ana@exemplo.com", receivedDateTime: "2026-12-10T06:00:00", isRead: false },
    ],
    enviados: [{ id: "s1", subject: "RE: Pedido B", namedRecipients: [{ name: "Ciclano" }], sentDateTime: "2026-12-10T11:00:00" }],
    agenda: [
      { id: "e1", subject: "Reunião", start: "2026-12-11T14:00:00", end: "2026-12-11T15:00:00" },
      { id: "e1", subject: "Reunião", start: "2026-12-11T14:00:00", end: "2026-12-11T15:00:00" },
    ],
  }
  it("seleciona, pontua e resume como o coletor; agenda sem repetição; naoLidos conta os não lidos lidos da caixa", () => {
    const s = montarSnapshotNuvem(bruto)
    expect(s.conta).toBe("ana@exemplo.com")
    expect(s.naoLidos).toBe(4)
    expect(s.emails.map(e => e.id)).toEqual(["1"])
    expect(s.emails[0]).toMatchObject({ pontos: 2, motivos: ["enviado para você"], recebido: "2026-12-10 10:00" })
    expect(s.agenda.map(e => e.id)).toEqual(["e1"])
    expect(s.enviados).toEqual([{ assunto: "RE: Pedido B", para: "Ciclano", cc: "", data: new Date(2026, 11, 10, 11, 0).toISOString() }])
  })
  it("listas ausentes viram vazias; conta ausente vira texto vazio", () => {
    expect(montarSnapshotNuvem({})).toEqual({ conta: "", naoLidos: 0, emails: [], agenda: [], enviados: [] })
  })
})
