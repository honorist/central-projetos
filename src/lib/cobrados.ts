// Cobranças da Central (29/11/2026): uma cobrança só conta como feita quando o e-mail aparece nos
// Itens Enviados do Outlook (decisão do usuário: rascunho criado ou texto copiado pode não ter saído).
// Reconhece pelo mesmo assunto e pelos mesmos destinatários, aceitando um pequeno desvio de hora.
//
// Revisão de 29/11: cada e-mail enviado vale para UM registro só, o mais recente (com o mesmo assunto e
// destinatários) criado antes dele; registro sem destinatário nunca casa; o destinatário é comparado pelas
// regras de nome do cadastro ("Fulano (Empresa Brasil)", nome curto, e-mail); hora local do Outlook
// ("2026-11-29 10:05") é lida como data; o envio achado fica gravado no registro (enviadaEm) e não se
// perde quando sai da janela de 90 dias dos Enviados.

import type { Cobrado, EmailEnviado, Pessoa } from "./tipos"
import { acharPessoa, casaNome, limparNome } from "./pessoas"

/** quanto antes da hora registrada o envio ainda vale (relógios diferentes; "pequeno desvio", sem número do usuário) */
export const TOLERANCIA_ENVIO_MIN = 10

type Cadastro = Pick<Pessoa, "id" | "nome" | "email" | "outrosNomes">[]

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim()
const partes = (s: string | undefined) => String(s ?? "").split(/[;,]/).map(x => x.trim()).filter(Boolean)
const RE_EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/
/** "2026-11-29 10:05" (hora local do Outlook) ou ISO -> milissegundos */
export const quando = (s: string | undefined) => (s ? Date.parse(/^\d{4}-\d{2}-\d{2} \d/.test(s) ? s.replace(" ", "T") : s) : NaN)

/** Um destinatário do registro aparece entre os do enviado? Por e-mail, pela mesma pessoa do cadastro ou pelo nome. */
function mesmoDestinatario(dest: string, doEnviado: string[], cadastro: Cadastro): boolean {
  const email = RE_EMAIL.exec(dest)?.[0]?.toLowerCase()
  const pessoa = acharPessoa(dest, cadastro as Pessoa[])
  const nomeDest = norm(limparNome(pessoa?.nome ?? dest))
  return doEnviado.some(e => {
    const emailE = RE_EMAIL.exec(e)?.[0]?.toLowerCase()
    if (email && emailE && email === emailE) return true
    const pE = acharPessoa(e, cadastro as Pessoa[])
    if (pessoa && pE && (pessoa.id ? pessoa.id === pE.id : pessoa.nome === pE.nome)) return true
    const nomeE = norm(limparNome(e.replace(new RegExp(RE_EMAIL.source, "g"), " ")))
    if (!nomeDest || !nomeE) return false
    return nomeDest === nomeE || casaNome(nomeE, nomeDest) || casaNome(nomeDest, nomeE)
  })
}

function casa(c: Cobrado, e: EmailEnviado, cadastro: Cadastro): boolean {
  const dests = partes(c.para)
  if (!dests.length) return false // sem destinatário não dá para saber se foi este e-mail
  if (norm(e.assunto) !== norm(c.assunto)) return false
  if (!(quando(e.data) >= Date.parse(c.criadaEm) - TOLERANCIA_ENVIO_MIN * 60000)) return false
  const doEnviado = [...partes(e.para), ...partes(e.cc)]
  return dests.every(d => mesmoDestinatario(d, doEnviado, cadastro))
}

/**
 * Liga os enviados aos registros, um para um: cada enviado (do mais antigo ao mais novo) vai para o registro
 * mais recente, ainda livre, que casa com ele. Registro com enviadaEm já gravado está ligado e "gasta" o
 * enviado correspondente. Devolve id do registro -> data do envio (ISO).
 */
export function ligarEnviados(cobrados: Cobrado[], enviados: EmailEnviado[], cadastro: Cadastro = []): Map<string, string> {
  const ligados = new Map<string, string>()
  const usados = new Set<number>()
  const ordem = enviados.map((e, i) => ({ e, i, t: quando(e.data) })).filter(x => !Number.isNaN(x.t)).sort((a, b) => a.t - b.t)
  for (const c of cobrados) {
    if (!c.enviadaEm) continue
    ligados.set(c.id, c.enviadaEm)
    const t = Date.parse(c.enviadaEm)
    const x = ordem.find(o => !usados.has(o.i) && Math.abs(o.t - t) < 60000 && casa(c, o.e, cadastro))
    if (x) usados.add(x.i)
  }
  for (const o of ordem) {
    if (usados.has(o.i)) continue
    const candidato = cobrados
      .filter(c => !ligados.has(c.id) && casa(c, o.e, cadastro))
      .sort((a, b) => Date.parse(b.criadaEm) - Date.parse(a.criadaEm))[0]
    if (candidato) { ligados.set(candidato.id, new Date(o.t).toISOString()); usados.add(o.i) }
  }
  return ligados
}

/** Data do envio de uma cobrança (considerando só ela), ou null. */
export function foiEnviada(c: Cobrado, enviados: EmailEnviado[], cadastro: Cadastro = []): string | null {
  return ligarEnviados([c], enviados, cadastro).get(c.id) ?? null
}

/**
 * Cobranças enviadas de um item (mais antiga primeiro) e a cobrança mais nova que a última enviada, se não
 * saiu (com a via: rascunho ou copiado). ligacoes = ligarEnviados de todos os registros (passe pronto para não refazer).
 */
export function historicoDoItem(chave: string, cobrados: Cobrado[], enviados: EmailEnviado[], cadastro: Cadastro = [], ligacoes = ligarEnviados(cobrados, enviados, cadastro)) {
  const doItem = cobrados.filter(c => c.itens.includes(chave)).sort((a, b) => Date.parse(a.criadaEm) - Date.parse(b.criadaEm))
  const enviadas: { em: string; assunto: string }[] = []
  let pendente: Cobrado | null = null
  for (const c of doItem) {
    const em = ligacoes.get(c.id)
    if (em) enviadas.push({ em, assunto: c.assunto })
    else pendente = c
  }
  enviadas.sort((a, b) => Date.parse(a.em) - Date.parse(b.em))
  const ultima = enviadas.length ? Date.parse(enviadas.at(-1)!.em) : -Infinity
  // só conta como pendente a cobrança criada depois do último envio (a antiga sem envio foi superada)
  const vale = pendente && Date.parse(pendente.criadaEm) > ultima ? pendente : null
  return { enviadas, rascunhoPendente: vale?.criadaEm ?? null, pendenteVia: vale?.via }
}

/** Histórico de uma linha com vários itens (ex.: todos os documentos de uma pessoa): o mesmo e-mail conta uma vez. */
export function historicoDosItens(chaves: string[], cobrados: Cobrado[], enviados: EmailEnviado[], cadastro: Cadastro = [], ligacoes = ligarEnviados(cobrados, enviados, cadastro)) {
  const hs = chaves.map(k => historicoDoItem(k, cobrados, enviados, cadastro, ligacoes))
  const porEm = new Map(hs.flatMap(h => h.enviadas).map(e => [`${e.em}|${e.assunto}`, e]))
  const enviadas = [...porEm.values()].sort((a, b) => Date.parse(a.em) - Date.parse(b.em))
  const ultima = enviadas.length ? Date.parse(enviadas.at(-1)!.em) : -Infinity
  const pend = hs.filter(h => h.rascunhoPendente && Date.parse(h.rascunhoPendente) > ultima)
    .sort((a, b) => Date.parse(a.rascunhoPendente!) - Date.parse(b.rascunhoPendente!)).at(-1)
  return { enviadas, rascunhoPendente: pend?.rascunhoPendente ?? null, pendenteVia: pend?.pendenteVia }
}

/** Chaves no registro de cobranças: as mesmas de Acao.chave (src/lib/acoesHoje.ts), para o histórico valer em qualquer tela. */
export const chaveDoc = (d: { docId?: number | string; item: string; rev?: string }) => `gd:${d.docId ?? d.item}:${d.rev ?? ""}`
export const chaveRc = (r: { rc: string; item?: string }) => `rc:${r.rc}:${r.item ?? ""}`

/** Recobrança de um e-mail com vários itens: a cobrança enviada mais recente entre eles (ou nenhuma). */
export function anteriorDosItens(chaves: string[], cobrados: Cobrado[], enviados: EmailEnviado[], cadastro: Cadastro = [], ligacoes = ligarEnviados(cobrados, enviados, cadastro)) {
  const todas = chaves.flatMap(k => historicoDoItem(k, cobrados, enviados, cadastro, ligacoes).enviadas)
  return todas.sort((a, b) => Date.parse(a.em) - Date.parse(b.em)).at(-1)
}

const diaLocal = (iso: string) => { const d = new Date(quando(iso)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
const ddmm = (iso: string) => { const d = new Date(quando(iso)); return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}` }

/** Texto ao lado do Cobrar: "cobrado há 3 dias (2ª vez)" e, em amarelo, a cobrança que não saiu. hoje = AAAA-MM-DD local. */
export function rotuloHistorico(h: { enviadas: { em: string; assunto?: string }[]; rascunhoPendente: string | null; pendenteVia?: Cobrado["via"] }, hoje: string) {
  const ultima = h.enviadas.at(-1)
  let enviado: string | null = null
  if (ultima) {
    const dias = Math.round((Date.parse(`${hoje}T12:00:00`) - Date.parse(`${diaLocal(ultima.em)}T12:00:00`)) / 86400000)
    enviado = `cobrado ${dias <= 0 ? "hoje" : dias === 1 ? "há 1 dia" : `há ${dias} dias`} (${h.enviadas.length}ª vez)`
  }
  const p = h.rascunhoPendente
  const pendente = !p ? null : h.pendenteVia === "copiado" ? `e-mail copiado em ${ddmm(p)} não achado nos Enviados` : `rascunho de ${ddmm(p)} não enviado`
  return { enviado, pendente }
}

/** O que a janela grava: o Para e o Assunto que ficaram nos campos dela (o usuário pode ter editado). */
export function registroDaCobranca(d: { itens: string[]; quem: string; para: string; assunto: string; via: Cobrado["via"] }, agora = new Date()) {
  return { ...d, criadaEm: agora.toISOString() }
}
