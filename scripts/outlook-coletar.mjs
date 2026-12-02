// Coleta do Outlook clássico já aberto (COM), sem o Claude e sem senha, usando
// o motor do MCP do Outlook (outlook.js via cscript, pasta mcps.outlook). Só ações de leitura.
//  - emails não lidos e ainda não respondidos (todos os da Entrada)
//  - agenda do mês atual até o fim do 6º mês à frente
//
// Uso: node scripts/outlook-coletar.mjs <saida.json>

import { execFile } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { escaparRegex, obterConfig, primeiroNome, regexNomeSolto, semAcento } from "../server/config.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const motorOutlook = () => process.env.OUTLOOK_MOTOR ?? path.join(obterConfig().mcps.outlook, "outlook.js")
const CSCRIPT = path.join(process.env.WINDIR || path.join(process.env.SystemDrive ?? "C:", path.sep, "Windows"), "System32", "cscript.exe")
// só leitura; salvar_anexos grava o anexo numa pasta local (temporária), não mexe no Outlook
const LEITURA = new Set(["status", "listar", "calendario", "ler", "salvar_anexos"])

/** Roda uma ação de LEITURA do motor do Outlook. */
export function outlook(entrada) {
  if (!LEITURA.has(entrada.acao)) return Promise.reject(new Error(`Ação não permitida: ${entrada.acao}`))
  return motor(entrada)
}

/**
 * Cria um RASCUNHO de email novo e abre a janela no Outlook para o usuário revisar.
 * Nunca envia: o motor não tem ação de envio (e o MCP recusa subir se tiver).
 */
export function rascunhoNovo({ para, cc, assunto, html, anexos }) {
  return motor({ acao: "rascunho_novo", para: para ?? "", cc: cc ?? "", assunto, corpo: html, html: true, abrir: true, ...(anexos?.length ? { anexos } : {}) })
}

function motor(entrada) {
  const arq = path.join(os.tmpdir(), `central-ol-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`)
  fs.writeFileSync(arq, JSON.stringify(entrada), "utf8")
  return new Promise((ok, falha) => {
    execFile(CSCRIPT, ["//nologo", "//U", "//E:JScript", motorOutlook(), arq],
      { encoding: "buffer", timeout: 180000, windowsHide: true, maxBuffer: 64 << 20 },
      (err, out) => {
        fs.rmSync(arq, { force: true })
        const txt = out?.length ? out.toString("utf16le").replace(/^\uFEFF/, "") : ""
        if (!txt) return falha(new Error(err?.killed ? "Tempo esgotado: o Outlook pode estar com um aviso aberto." : (err?.message || "Sem resposta do Outlook (ele está aberto?)")))
        let j
        try { j = JSON.parse(txt) } catch { return falha(new Error("Resposta inválida do Outlook: " + txt.slice(0, 200))) }
        return j.ok ? ok(j.r) : falha(new Error(j.erro))
      })
  })
}

// remetentes prioritários: pessoas.prioridadeEmail ("Fulano Tal" vira /fulano.*tal/i)
const prioritarios = () => obterConfig().pessoas.prioridadeEmail.map(regexNomeSolto)
const AUTOMATICOS = /no-?reply|nao-?responda|notifica|noreply|mailer|zeev|greendocs|w3k|sap\b|workflow|microsoft|teams|sharepoint|outlook|calendar|postmaster|newsletter|comunicado|rh@|ti@|suporte@/i
const ASSUNTO_AUTOMATICO = /^(resposta autom|automatic reply|auto.?reply|out of office|fora do escrit)|compartilhou (a pasta|o arquivo)|shared (a folder|a file)|pesquisa de|lembre-se de|aprenda como|convite:|aceito:|recusado:|provis[oó]rio:|accepted:|declined:|webinar|newsletter|pagamento realizado|confirma[cç][aã]o de pagamento|recibo|sua fatura/i
// comunicados em massa: a própria empresa (empresa.sigla) e os de sempre
const REMETENTE_EM_MASSA_FIXO = "gallup|voll|comunica[cç][aã]o|rh|recursos humanos|ti|seguran[cç]a da informa[cç][aã]o"
const remetenteEmMassa = () => new RegExp(`^(${escaparRegex(obterConfig().empresa.sigla.toLowerCase())}|${REMETENTE_EM_MASSA_FIXO})\\b`, "i")
const PEDIDO =/\?|favor|por gentileza|preciso|precisamos|urgente|prazo|aprova|retorno|aguardo|solicito|pode(ria)? (me )?(enviar|verificar|confirmar)/i

/** Pontua o email: quanto mais alto, mais importante para responder. */
export function pontuar(e, meuNome = new RegExp(escaparRegex(semAcento(primeiroNome(obterConfig().pessoas.eu)).toLowerCase()), "i")) {
  const motivos = []
  let p = 0
  if (e.importancia === "alta") { p += 3; motivos.push("alta importância") }
  if (e.sinalizado) { p += 3; motivos.push("sinalizado") }
  if (prioritarios().some(r => r.test(e.de ?? ""))) { p += 3; motivos.push("remetente prioritário") }
  if (meuNome.test(e.para ?? "")) { p += 2; motivos.push("enviado para você") }
  if (PEDIDO.test(`${e.assunto ?? ""} ${e.previa ?? ""}`)) { p += 1; motivos.push("pede retorno") }
  return { pontos: p, motivos }
}

const normConversa = s => String(s ?? "").replace(/^(re|res|enc|fw|fwd|rv)\s*:\s*/gi, "").trim().toLowerCase()

/**
 * Enviados no snapshot (29/11/2026): só o que a Central precisa para saber se uma cobrança saiu
 * (assunto, para, cc e a hora do envio). Sem corpo, prévia nem id. Só e-mails (classe 43).
 */
export function resumoEnviados(itens) {
  // hora em ISO (o motor manda a hora local "2026-11-29 10:05"; comparar como texto com ISO dava errado; revisão 29/11)
  const iso = s => { const t = Date.parse(/^\d{4}-\d{2}-\d{2} \d/.test(s ?? "") ? s.replace(" ", "T") : s ?? ""); return Number.isNaN(t) ? (s ?? "") : new Date(t).toISOString() }
  return (itens ?? []).filter(e => e.classe === 43).map(e => ({ assunto: e.assunto ?? "", para: e.para ?? "", cc: e.cc ?? "", data: iso(e.recebido) }))
}

export function selecionarEmails(entrada, enviados, meuEmail = "") {
  // conversas em que já enviei algo depois de receber
  const ultimoEnvio = new Map()
  for (const s of enviados) {
    const k = normConversa(s.conversa || s.assunto)
    const t = Date.parse(s.recebido ?? "") || 0
    if (t > (ultimoEnvio.get(k) ?? 0)) ultimoEnvio.set(k, t)
  }
  const REMETENTE_EM_MASSA = remetenteEmMassa()
  return entrada
    .filter(e => e.classe === 43)
    .filter(e => e.respondido === "nao")
    .filter(e => !AUTOMATICOS.test(`${e.de ?? ""} ${e.email_de ?? ""}`))
    .filter(e => !ASSUNTO_AUTOMATICO.test(e.assunto ?? "") && !REMETENTE_EM_MASSA.test((e.de ?? "").trim()))
    .filter(e => !meuEmail || (e.email_de ?? "").toLowerCase() !== meuEmail.toLowerCase())
    .filter(e => (ultimoEnvio.get(normConversa(e.conversa || e.assunto)) ?? 0) < (Date.parse(e.recebido ?? "") || 0))
    // regra do usuário: deixa NÃO LIDO o que ainda vai ler ou responder; lido = desconsiderado
    .filter(e => !e.lido)
    .map(e => ({ ...e, ...pontuar(e) }))
    .sort((a, b) => String(b.recebido).localeCompare(String(a.recebido)))
    .slice(0, 80)
    .map(e => ({
      id: e.id, de: e.de, email_de: e.email_de, assunto: e.assunto, recebido: e.recebido, para: e.para, cc: e.cc,
      importancia: e.importancia, sinalizado: e.sinalizado, lido: e.lido, anexos: e.anexos, previa: e.previa,
      pontos: e.pontos, motivos: e.motivos,
    }))
}

const pad = n => String(n).padStart(2, "0")
const dia = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** O Outlook clássico está rodando? (com ele fechado, o motor abre um sem janela) */
export function outlookRodando() {
  return new Promise(ok => execFile("tasklist", ["/FI", "IMAGENAME eq OUTLOOK.EXE", "/NH"], { windowsHide: true },
    (err, out) => ok(!err && /outlook\.exe/i.test(String(out)))))
}

/** Fecha o Outlook aberto pela coleta, se ninguém abriu janela dele nesse meio tempo. */
function fecharOutlook() {
  return new Promise(ok => execFile(CSCRIPT, ["//nologo", "//E:JScript", path.join(AQUI, "outlook-fechar.js")], { windowsHide: true, timeout: 60000 },
    (err, out) => ok(err ? `não fechou: ${err.message}` : String(out))))
}

// prévia de cada e-mail não lido: pedir ao Outlook custa por item, e os não lidos quase não mudam
// entre duas rodadas (a cada 5 min). Fica em cache por id; só se houver e-mail novo a rodada pede
// as prévias de novo (uma vez, para todos).
const ARQ_PREVIAS = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "CentralProjetos", "outlook-previas.json")
const lerPrevias = () => { try { return JSON.parse(fs.readFileSync(ARQ_PREVIAS, "utf8")) } catch { return {} } }
const guardarPrevias = p => { try { fs.mkdirSync(path.dirname(ARQ_PREVIAS), { recursive: true }); fs.writeFileSync(ARQ_PREVIAS, JSON.stringify(p)) } catch { /* fica sem cache */ } }

/** Itens da Entrada com prévia: do cache quando todos já são conhecidos; senão, uma listagem com prévia. */
export async function entradaComPrevia(listar, previas = lerPrevias()) {
  const semPrevia = await listar(false)
  const novos = semPrevia.itens.filter(e => !(e.id in previas))
  let itens = semPrevia.itens
  if (novos.length) {
    itens = (await listar(true)).itens
    for (const e of itens) previas[e.id] = e.previa ?? ""
  } else {
    itens = itens.map(e => ({ ...e, previa: previas[e.id] }))
  }
  // ids que saíram da lista não precisam mais do cache
  const vivos = new Set(itens.map(e => e.id))
  for (const id of Object.keys(previas)) if (!vivos.has(id)) delete previas[id]
  return { itens, previas, doCache: !novos.length }
}

/** Confere se o Outlook está online e, em "Trabalhar Offline", liga de novo (outlook-online.js). Nunca derruba a coleta. */
export function garantirOutlookOnline() {
  return new Promise(ok => execFile(CSCRIPT, ["//nologo", "//E:JScript", path.join(AQUI, "outlook-online.js")], { timeout: 90000, windowsHide: true },
    (err, out) => { try { ok(JSON.parse(String(out).trim().split(/\r?\n/).pop())) } catch { ok({ ok: false, erro: err?.message ?? "sem resposta" }) } }))
}

/** Aviso para a tela quando o Outlook continua offline (os e-mails novos não chegam). Exportado para teste. */
export function avisoOutlookOffline(r) {
  if (!r?.ok || !r.offline) return ""
  return `o Outlook está em "Trabalhar Offline" e não consegui ligar de novo: os e-mails novos não chegam (nem o código de acesso do sistema de demandas). No Outlook, guia Enviar/Receber, clique em "Trabalhar Offline" para desligar${r.erro ? ` (${r.erro})` : ""}`
}

async function coletar(saida) {
  const inicio = Date.now()
  const st = await outlook({ acao: "status" })
  // Outlook em "Trabalhar Offline" não recebe e-mail (27/11 a 02/12/2026 ficou parado e ninguém viu): liga de novo
  const on = await garantirOutlookOnline()
  const aviso = avisoOutlookOffline(on)
  if (aviso) console.log(`ALERTA: ${aviso}`)
  if (on.religou) { console.log("  Outlook estava em Trabalhar Offline: religado; esperando 20 s os e-mails novos chegarem"); await new Promise(r => setTimeout(r, 20000)) }
  const [entrada, enviados] = await Promise.all([
    // todos os não lidos, sem janela de dias: não lido = ainda pendente (regra do usuário)
    entradaComPrevia(previa => outlook({ acao: "listar", pasta: "entrada", nao_lidos: true, limite: 200, previa })),
    outlook({ acao: "listar", pasta: "enviados", dias: 90, limite: 200, previa: false }),
  ])
  guardarPrevias(entrada.previas)
  if (entrada.doCache) console.log("  prévias dos e-mails: do cache (nenhum e-mail novo)")
  const emails = selecionarEmails(entrada.itens, enviados.itens, st.conta)
  let tEtapa = Date.now()
  console.log(`ETAPA emails ${tEtapa - inicio}`) // tempo por etapa (painel de saúde)
  // agenda: do mês atual ao 6º à frente. Cada chamada ao motor custa uns 5 s (cscript + COM),
  // então vai em janelas de 2 meses (eram 7 chamadas, uma por mês); o motor devolve até 300
  // eventos por chamada, e uma janela que bate nesse teto é dividida ao meio e lida de novo.
  const agenda = []
  const hoje = new Date()
  const mes = (m, fimDoMes) => new Date(hoje.getFullYear(), hoje.getMonth() + m + (fimDoMes ? 1 : 0), fimDoMes ? 0 : 1)
  const lerAgenda = async (de, ate) => {
    const r = await outlook({ acao: "calendario", inicio: dia(mes(de)), fim: dia(mes(ate, true)), limite: 300 })
    if (r.eventos.length < 300 || de === ate) return r.eventos
    const meio = Math.floor((de + ate) / 2)
    return [...await lerAgenda(de, meio), ...await lerAgenda(meio + 1, ate)]
  }
  for (let m = 0; m <= 6; m += 2) agenda.push(...await lerAgenda(m, Math.min(m + 1, 6)))
  console.log(`ETAPA agenda ${Date.now() - tEtapa}`)
  const vistos = new Set()
  const agendaUnica = agenda.filter(e => { const k = `${e.id}|${e.inicio}`; if (vistos.has(k)) return false; vistos.add(k); return true })
  fs.writeFileSync(saida, JSON.stringify({ conta: st.conta, naoLidos: st.entrada_nao_lidos, emails, agenda: agendaUnica, enviados: resumoEnviados(enviados.itens) }, null, 1), "utf8")
  console.log(`Outlook: ${emails.length} emails não lidos sem resposta (de ${entrada.itens.length} não lidos na Entrada), ${agendaUnica.length} compromissos até ${dia(new Date(hoje.getFullYear(), hoje.getMonth() + 7, 0))}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Outlook fechado: o motor abre um em segundo plano (sem janela) e, no fim, ele é fechado de novo
  const jaAberto = await outlookRodando()
  try {
    await coletar(process.argv[2])
  } catch (e) {
    // falha vira ALERTA: a tela mostra o motivo (antes só dizia "a coleta falhou")
    console.log(`ALERTA: Outlook não foi lido (${e.message})`)
    console.error(e.message)
    process.exitCode = 1
  } finally {
    // o Outlook aberto por automação costuma fechar sozinho segundos depois de solto: espera
    // até 15 s conferindo a cada 2 s (era uma espera fixa de 15 s); só se continuar rodando é
    // que o script de fechar entra (e ele respeita janela aberta)
    if (!jaAberto) {
      let rodando = true
      for (let t = 0; t < 15 && (rodando = await outlookRodando()); t += 2) await new Promise(r => setTimeout(r, 2000))
      console.log(`Outlook aberto em segundo plano para a coleta: ${rodando ? await fecharOutlook() : "fechou sozinho"}`)
    }
  }
}
