// Outlook lido pela tarefa na nuvem (conector Microsoft 365), montado no servidor: a tarefa entrega as respostas do
// conector como vieram ({ bruto: { conta, emails, enviados, agenda } }, ver scripts/outlook-nuvem-entregar.mjs) e
// aqui os campos do conector viram os do coletor do PC (scripts/outlook-coletar.mjs). Depois a seleção e a
// pontuação são as mesmas do coletor, com a configuração do servidor: ela nunca sai dele.
//
// Campos (tabela em docs/superpowers/plans/2026-12-12-etapa0-resultado.md): o conector junta para e cc em
// recipients (cc fica vazio), dá anexos só como sim/não (0 ou 1) e não traz sinalizado, conversa nem respondido
// (sinalizado falso; conversa vazia, e o coletor usa o assunto sem RE:/ENC:; "já respondi" continua pelos enviados).

import { resumoEnviados, selecionarEmails } from "./outlook-coletar.mjs"

const texto = v => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v))
const sim = v => v === true || /^(true|sim|yes|1)$/i.test(texto(v).trim())
const obj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {})

/** Nome de uma pessoa do conector: texto, { name }, { emailAddress: { name, address } } ou { email }. */
function nomeDe(p) {
  if (typeof p === "string") return p.trim()
  const o = obj(p)
  const ea = obj(o.emailAddress)
  return texto(o.name || o.displayName || ea.name || o.address || o.email || ea.address).trim()
}

/** Endereço de uma pessoa do conector ("Nome <a@b>" também vale). */
function enderecoDe(p) {
  if (typeof p === "string") return (p.match(/<([^>]+)>/)?.[1] ?? p).trim()
  const o = obj(p)
  return texto(o.address || o.email || obj(o.emailAddress).address).trim()
}

const lista = v => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v])
const nomes = v => lista(v).map(nomeDe).filter(Boolean).join("; ")

const pad = n => String(n).padStart(2, "0")
const formatar = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
const COM_FUSO = /(Z|[+-]\d{2}:?\d{2})$/i
const UTC = /^(utc|etc\/utc|gmt|z)$/i
const PAREDE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/

/**
 * Hora do conector como o motor do PC grava: "AAAA-MM-DD HH:MM" na hora local do processo (TZ do servidor). Texto
 * ou { dateTime, timeZone }: com fuso (Z, deslocamento ou timeZone UTC) converte; sem fuso fica a hora de parede.
 * Dia inteiro fica no dia escrito (meia-noite UTC convertida cairia no dia anterior). Sem hora legível: "".
 */
export function horaLocal(v, diaInteiro = false) {
  const o = obj(v)
  const bruto = typeof v === "string" ? v.trim() : texto(o.dateTime).trim()
  const m = bruto.match(PAREDE)
  if (!m) return ""
  if (diaInteiro) return `${m[1]} 00:00`
  const utc = typeof v !== "string" && UTC.test(texto(o.timeZone).trim())
  if (COM_FUSO.test(bruto) || utc) {
    const t = Date.parse(utc && !COM_FUSO.test(bruto) ? `${bruto}Z` : bruto)
    return Number.isNaN(t) ? "" : formatar(new Date(t))
  }
  return `${m[1]} ${m[2] ?? "00"}:${m[3] ?? "00"}`
}

const IMPORTANCIA = { high: "alta", low: "baixa" }
const RESPOSTA = {
  organizer: "organizador", accepted: "aceito", declined: "recusado", tentativelyaccepted: "provisorio", tentative: "provisorio",
  notresponded: "nao respondido", none: "nenhuma",
}
const DISPONIBILIDADE = { free: "livre", tentative: "provisorio", busy: "ocupado", oof: "ausente", workingelsewhere: "em outro local" }
const TEAMS = /teams\.microsoft\.com|microsoft teams|\bteams\b/i

/** Email da Entrada do conector no formato do motor do PC (o que selecionarEmails lê). */
export function emailDoConector(x) {
  const e = obj(x)
  return {
    id: texto(e.id),
    de: texto(e.senderName).trim() || nomeDe(e.sender),
    email_de: enderecoDe(e.sender),
    assunto: texto(e.subject),
    recebido: horaLocal(e.receivedDateTime),
    para: nomes(lista(e.namedRecipients).length ? e.namedRecipients : e.recipients),
    cc: "",
    importancia: IMPORTANCIA[texto(e.importance).toLowerCase()] ?? "normal",
    sinalizado: false,
    lido: sim(e.isRead),
    anexos: sim(e.hasAttachments) ? 1 : 0,
    previa: texto(e.summary).slice(0, 250),
    conversa: "",
    respondido: "nao",
    // 43 é a classe do e-mail no motor do PC; rascunho não é e-mail recebido
    classe: sim(e.isDraft) ? 0 : 43,
  }
}

/** Item dos Enviados do conector no formato do motor do PC (o que selecionarEmails e resumoEnviados leem). */
export function enviadoDoConector(x) {
  const e = obj(x)
  return {
    assunto: texto(e.subject),
    para: nomes(lista(e.namedRecipients).length ? e.namedRecipients : e.recipients),
    cc: "",
    recebido: horaLocal(e.sentDateTime || e.receivedDateTime),
    conversa: "",
    classe: 43,
  }
}

/** Evento da agenda do conector no formato do motor do PC. */
export function eventoDoConector(x) {
  const e = obj(x)
  const diaInteiro = sim(e.isAllDay)
  const resposta = texto(typeof e.calendarOwnerResponse === "string" ? e.calendarOwnerResponse : obj(e.calendarOwnerResponse).response).toLowerCase()
  const local = typeof e.location === "string" ? e.location : texto(obj(e.location).displayName)
  const recorrencia = e.recurrence
  return {
    id: texto(e.id),
    assunto: texto(e.subject),
    inicio: horaLocal(e.start, diaInteiro),
    // sem fim, sem o campo (a tela usa `fim ?? inicio`)
    fim: horaLocal(e.end, diaInteiro) || undefined,
    dia_inteiro: diaInteiro,
    local,
    organizador: texto(e.organizerName).trim() || nomeDe(e.organizer),
    minha_resposta: sim(e.isOrganizer) ? "organizador" : (RESPOSTA[resposta] ?? ""),
    disponibilidade: DISPONIBILIDADE[texto(e.showAs).toLowerCase()] ?? "",
    recorrente: !!recorrencia && (typeof recorrencia !== "object" || Object.keys(recorrencia).length > 0),
    teams: TEAMS.test(`${texto(e.summary)} ${local}`),
    participantes: nomes(e.attendees),
  }
}

/**
 * { conta, naoLidos, emails, agenda, enviados } como o outlook-coletar.mjs grava, a partir do bruto do conector.
 * naoLidos são os não lidos entre os e-mails que a tarefa leu da Entrada (o conector não dá o total da caixa).
 */
export function montarSnapshotNuvem(bruto) {
  const b = obj(bruto)
  const conta = texto(b.conta).trim()
  const entrada = lista(b.emails).map(emailDoConector)
  const enviados = lista(b.enviados).map(enviadoDoConector)
  const vistos = new Set()
  const agenda = lista(b.agenda).map(eventoDoConector).filter(e => {
    const k = `${e.id}|${e.inicio}`
    if (vistos.has(k)) return false
    vistos.add(k)
    return true
  })
  return {
    conta,
    naoLidos: entrada.filter(e => e.classe === 43 && !e.lido).length,
    emails: selecionarEmails(entrada, enviados, conta),
    agenda,
    enviados: resumoEnviados(enviados),
  }
}
