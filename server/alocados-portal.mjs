// Escrita no Portal dos Alocados (da contratada), só o status de uma OS, sempre a pedido do
// usuário na tela (confirmação a cada mudança: o portal é compartilhado com a contratada).
// Liberada pelo usuário em 22/10/2026 ("libera a escrita"). Mesma regra do
// MCP do portal (atualizar_projeto): status Concluído põe o avanço em 100% e a
// mudança entra no feed de atividades do portal.

import { obterConfig, primeiroNome, semAcento } from "./config.mjs"

/** Endereço do Firestore do portal: firebase.alocados.projeto da configuração (ALOCADOS_PROJECT_ID troca). */
export function baseAlocados() {
  const projeto = process.env.ALOCADOS_PROJECT_ID || obterConfig().firebase?.alocados?.projeto
  if (!projeto) throw new Error("Falta firebase.alocados.projeto em config/central.json (veja config/central.exemplo.json)")
  return `https://firestore.googleapis.com/v1/projects/${projeto}/databases/(default)/documents`
}
// quem aparece no feed do portal: o primeiro nome de pessoas.eu, sem acento
const usuarioPadrao = () => process.env.ALOCADOS_USER || `${semAcento(primeiroNome(obterConfig().pessoas.eu))} (via Central de Projetos)`

/** Status aceitos pelo portal (config/statusList); um deles leva o nome da contratada. */
export const statusPortal = () => ["Em Avaliação", "Aguardando", "Em Processo", "Em Execução", `Eng. ${obterConfig().contratada.nome}`, "Enviado", "Atrasado", "Concluído"]

const valor = v => (typeof v === "number" ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : { stringValue: String(v) })
const de = v => (!v ? undefined : "stringValue" in v ? v.stringValue : "integerValue" in v ? Number(v.integerValue) : "doubleValue" in v ? v.doubleValue : undefined)

async function req(caminho, { metodo = "GET", query = [], corpo } = {}) {
  const qs = query.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")
  const token = process.env.ALOCADOS_TOKEN?.trim()
  const headers = {
    ...(corpo ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
  const r = await fetch(`${baseAlocados()}${caminho}${qs ? `?${qs}` : ""}`, {
    method: metodo, headers: Object.keys(headers).length ? headers : undefined, body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(30000), // sem isto a tela ficava esperando para sempre quando o portal não responde
  })
  const t = await r.text()
  if (!r.ok) throw new Error(`Portal dos Alocados respondeu ${r.status}: ${t.slice(0, 200)}`)
  return t ? JSON.parse(t) : {}
}

/** Muda o status de uma OS no portal. Devolve { id, nome, de, para }. */
export async function alterarStatus(id, status) {
  if (!statusPortal().includes(status)) throw new Error(`Status inválido: ${status}`)
  const os = String(id).replace(/\D/g, "")
  if (!os) throw new Error("OS inválida")
  const atual = await req(`/projects/${os}`, { query: ["name", "status", "avanco", "completion"].map(f => ["mask.fieldPaths", f]) })
  const f = atual.fields ?? {}
  const antes = de(f.status)
  if (antes === status) return { id: os, nome: de(f.name), de: antes, para: status, semMudanca: true }
  // avanço: Concluído = 100%; senão mantém o que estava
  const avanco = status === "Concluído" ? 100 : Math.max(0, Math.min(100, Number(de(f.completion) ?? parseInt(de(f.avanco) ?? "0", 10)) || 0))
  const dados = { status, avanco: `${avanco}%`, "AVANÇO": `${avanco}%`, completion: avanco }
  const campo = k => (/^[A-Za-z_][A-Za-z_0-9]*$/.test(k) ? k : `\`${k}\``)
  await req(`/projects/${os}`, {
    metodo: "PATCH",
    query: [["currentDocument.exists", "true"], ...Object.keys(dados).map(k => ["updateMask.fieldPaths", campo(k)])],
    corpo: { fields: Object.fromEntries(Object.entries(dados).map(([k, v]) => [k, valor(v)])) },
  })
  // registro no feed do portal (se falhar, a mudança já foi feita)
  const idAtv = Date.now()
  await req(`/activities/${idAtv}`, {
    metodo: "PATCH",
    corpo: { fields: { id: valor(idAtv), text: valor(`Status de <strong>${os} - ${de(f.name) ?? ""}</strong>: ${antes ?? "-"} -> ${status}.`), time: valor("Agora mesmo"), user: valor(usuarioPadrao()), type: valor("edit") } },
  }).catch(() => null)
  return { id: os, nome: de(f.name), de: antes, para: status }
}

// --- edição dos campos da OS (tela "Editar no portal") ---------------------------------------
// Mesmas regras do MCP (atualizar_projeto e comentar): avanço vai em avanco/AVANÇO/completion,
// Concluído = 100%, mudar a data da contratada recalcula as horas (dias úteis x 8), comentário entra
// datado nas observações. Só grava o que mudou e registra "de -> para" no feed do portal.

const CAMPOS = ["name", "status", "avanco", "completion", "inicio", "previsao", "entrega", "projetista", "disciplina", "solicitante", "observacoes", "obs"]
// rótulos dos campos (a data de entrega leva o nome da contratada); a ordem é a do registro no feed
const CAMPOS_EDITAVEIS = ["status", "avanco", "previsao", "entrega", "projetista", "disciplina", "solicitante"]
const rotulo = c => ({ status: "Status", avanco: "Avanço", previsao: "Previsão (SLA)", entrega: `Data ${obterConfig().contratada.nome}`, projetista: "Projetista", disciplina: "Disciplina", solicitante: "Solicitante" })[c]
const DATA = /^\d{4}-\d{2}-\d{2}$/

const lista = v => (v?.arrayValue?.values ?? []).map(x => x.stringValue).filter(Boolean)
const ddmmaa = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ""); return m ? `${m[3]}/${m[2]}/${m[1].slice(2)}` : "-" }

export function horasUteis(inicio, entrega) {
  if (!inicio || !entrega) return 0
  const a = new Date(`${inicio}T00:00:00`), b = new Date(`${entrega}T00:00:00`)
  if (isNaN(a) || isNaN(b) || b < a) return 0
  let d = 0
  for (const c = new Date(a); c <= b; c.setDate(c.getDate() + 1)) if (c.getDay() !== 0 && c.getDay() !== 6) d++
  return d * 8
}

/** OS como está agora no portal (não na coleta). */
export async function lerOs(id) {
  const os = String(id).replace(/\D/g, "")
  if (!os) throw new Error("OS inválida")
  const f = (await req(`/projects/${os}`, { query: CAMPOS.map(c => ["mask.fieldPaths", c]) })).fields ?? {}
  const av = de(f.completion) ?? parseInt(de(f.avanco) ?? "0", 10)
  return {
    id: os, nome: de(f.name), status: de(f.status), avanco: Number.isFinite(Number(av)) ? Number(av) : 0,
    inicio: de(f.inicio) ?? "", previsao: de(f.previsao) ?? "", entrega: de(f.entrega) ?? "",
    projetista: de(f.projetista) ?? "", disciplina: de(f.disciplina) ?? "", solicitante: de(f.solicitante) ?? "",
    observacoes: de(f.observacoes) ?? de(f.obs) ?? "",
  }
}

/** Listas do portal: status, disciplinas e projetistas cadastrados lá. */
export async function opcoesPortal() {
  const ler = async nome => { try { return lista((await req(`/config/${nome}`)).fields?.list) } catch { return [] } }
  const [status, disciplinas, projetistas] = await Promise.all([ler("statusList"), ler("disciplines"), ler("projetistas")])
  return { status: status.length ? status : statusPortal(), disciplinas, projetistas }
}

/**
 * Grava no portal os campos que mudaram. `novos`: { status, avanco, previsao, entrega,
 * projetista, disciplina, solicitante, comentario }. Devolve { id, nome, mudancas: [{campo, de, para}] }.
 */
export async function alterarCampos(id, novos, { usuario = usuarioPadrao(), hoje = new Date() } = {}) {
  const v = { ...novos }
  if (v.status !== undefined && !statusPortal().includes(v.status)) throw new Error(`Status inválido: ${v.status}`)
  for (const c of ["previsao", "entrega"]) if (v[c] !== undefined && v[c] !== "" && !DATA.test(v[c])) throw new Error(`${rotulo(c)}: use AAAA-MM-DD`)
  if (v.avanco !== undefined) {
    const n = Number(v.avanco)
    if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error("Avanço deve ir de 0 a 100")
    v.avanco = Math.round(n)
  }
  for (const c of ["projetista", "disciplina", "solicitante"]) if (v[c] !== undefined) v[c] = String(v[c]).trim()

  const atual = await lerOs(id)
  const mudancas = CAMPOS_EDITAVEIS.filter(c => v[c] !== undefined && String(v[c]) !== String(atual[c] ?? ""))
    .map(c => ({ campo: c, de: atual[c], para: v[c] }))
  const dados = {}
  for (const m of mudancas) if (m.campo !== "avanco") dados[m.campo] = m.para
  const mudou = c => mudancas.some(m => m.campo === c)
  if (mudou("avanco") || mudou("status")) {
    const status = v.status ?? atual.status
    const p = status === "Concluído" ? 100 : (v.avanco ?? atual.avanco)
    Object.assign(dados, { avanco: `${p}%`, "AVANÇO": `${p}%`, completion: p })
  }
  if (mudou("entrega")) dados.hours = horasUteis(atual.inicio, v.entrega)
  const comentario = String(v.comentario ?? "").trim()
  if (comentario) {
    const dia = `${String(hoje.getDate()).padStart(2, "0")}/${String(hoje.getMonth() + 1).padStart(2, "0")}/${String(hoje.getFullYear()).slice(2)}`
    const nv = `${atual.observacoes.trim() ? `${atual.observacoes.trim()}\n` : ""}[${dia}] ${comentario}`
    Object.assign(dados, { observacoes: nv, obs: nv })
    mudancas.push({ campo: "comentario", de: undefined, para: comentario })
  }
  if (!mudancas.length) return { id: atual.id, nome: atual.nome, mudancas, semMudanca: true }

  const campo = k => (/^[A-Za-z_][A-Za-z_0-9]*$/.test(k) ? k : `\`${k}\``)
  await req(`/projects/${atual.id}`, {
    metodo: "PATCH",
    query: [["currentDocument.exists", "true"], ...Object.keys(dados).map(k => ["updateMask.fieldPaths", campo(k)])],
    corpo: { fields: Object.fromEntries(Object.entries(dados).map(([k, x]) => [k, valor(x)])) },
  })
  const texto = mudancas.map(m => (m.campo === "comentario" ? `comentário: "${m.para.slice(0, 80)}"`
    : `${rotulo(m.campo)}: ${["previsao", "entrega"].includes(m.campo) ? `${ddmmaa(m.de)} -> ${ddmmaa(m.para)}` : `${m.de || "-"} -> ${m.para || "-"}`}`)).join("; ")
  const idAtv = Date.now()
  await req(`/activities/${idAtv}`, {
    metodo: "PATCH",
    corpo: { fields: { id: valor(idAtv), text: valor(`<strong>${atual.id} - ${atual.nome ?? ""}</strong>: ${texto}.`), time: valor("Agora mesmo"), user: valor(usuario), type: valor("edit") } },
  }).catch(() => null)
  return { id: atual.id, nome: atual.nome, mudancas }
}
