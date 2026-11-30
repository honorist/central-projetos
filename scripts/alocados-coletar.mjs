// Coleta direta do Portal dos Alocados (da contratada), Firestore aberto, só leitura.
// Mesma fonte do MCP do portal; saída no formato do gravar-snapshot.mjs alocados.
//
// Uso: node scripts/alocados-coletar.mjs <saida.json>

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { alertaSumidos, conferirSumidos, listarSumidos, resumoSumidos } from "./sumidos.mjs"
import { baseAlocados } from "../server/alocados-portal.mjs"
import { obterConfig } from "../server/config.mjs"

function fromValue(v) {
  if (!v || "nullValue" in v) return null
  if ("booleanValue" in v) return v.booleanValue
  if ("integerValue" in v) return Number(v.integerValue)
  if ("doubleValue" in v) return v.doubleValue
  if ("stringValue" in v) return v.stringValue
  if ("timestampValue" in v) return v.timestampValue
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromValue)
  if ("mapValue" in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fromValue(x)]))
  return null
}

const CAMPOS = ["id", "name", "projetista", "disciplina", "status", "avanco", "completion", "inicio", "previsao", "entrega", "priority", "prioridade", "observacoes", "obs", "pinnedNote", "updatedAt"]
const DIAS_CONCLUIDOS = 21 // concluídas recentes entram em "concluidos" (o "realizado" da programação semanal)

async function projetos() {
  const out = []
  let pagina = ""
  do {
    const campos = [...new Set([...CAMPOS, obterConfig().contratada.campoResponsavel])]
    const q = [["pageSize", "300"], ...campos.map(c => ["mask.fieldPaths", c])]
    if (pagina) q.push(["pageToken", pagina])
    const r = await fetch(`${baseAlocados()}/projects?${q.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")}`, { signal: AbortSignal.timeout(30000) })
    if (!r.ok) throw new Error(`Alocados -> ${r.status}`)
    const j = await r.json()
    // updateTime do documento: o portal não guarda data de conclusão ("entrega" é a data prevista da contratada)
    for (const d of j.documents ?? []) out.push({ ...Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]) => [k, fromValue(v)])), _alteradoEm: d.updateTime })
    pagina = j.nextPageToken ?? ""
  } while (pagina)
  return out.filter(p => p.id !== null && p.id !== undefined)
}

const br = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ""); return m ? `${m[3]}/${m[2]}/${m[1]}` : "" }
const prioridade = p => { const v = String(p.priority ?? p.prioridade ?? ""); return /high|alta/i.test(v) ? "Alta" : /low|baixa/i.test(v) ? "Baixa" : /med/i.test(v) ? "Média" : v }

/**
 * Prioridade validada = marca "PRIORIDADE" anotada na observação ou na nota fixada
 * (o campo priority do portal vem "High Priority" em tudo e não serve).
 */
export const prioridadeValidada = p => /\bprioridade\b|\bpriorit/i.test(`${p.observacoes ?? p.obs ?? ""} ${p.pinnedNote ?? ""}`)

/** Última linha não vazia das observações (as linhas do portal são datadas, a mais nova no fim). */
export const ultimaObservacao = p => String(p.observacoes ?? p.obs ?? "").split(/\r?\n/).map(s => s.trim()).filter(Boolean).at(-1) ?? ""

const concluidoEm = p => String(p._alteradoEm || p.updatedAt || "").slice(0, 10)
const fechada = p => /conclu|cancel/i.test(p.status || "")

export function montar(lista, hoje = new Date()) {
  const ativos = lista.filter(p => !fechada(p))
  const corte = new Date(hoje.getTime() - DIAS_CONCLUIDOS * 864e5).toISOString().slice(0, 10)
  const concluidos = lista.filter(p => /conclu/i.test(p.status || "") && concluidoEm(p) >= corte)
  const porId = (a, b) => Number(b.id) - Number(a.id)
  return { projetos: ativos.map(itemAlocado).sort(porId), backlog: [], concluidos: concluidos.map(itemAlocado).sort(porId) }
}

/**
 * Atividade que sumiu da lista do portal (29/11/2026): lida pelo id (o nome do documento é o id).
 * 404 sai; concluída/cancelada sai das ativas; ainda ativa volta atualizada; outro erro sobe. Exportado para teste.
 */
export function conferidorDeAlocadoSumido(lerDoc) {
  return async velho => {
    let d
    try { d = await lerDoc(velho.id) } catch (e) {
      if (/\b404\b/.test(e.message)) return { estado: "inexistente" }
      throw e
    }
    if (!d || fechada(d)) return { estado: "inexistente" }
    return { estado: "atual", item: itemAlocado(d) }
  }
}

async function lerAtividade(id) {
  const r = await fetch(`${baseAlocados()}/projects/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(30000) })
  if (!r.ok) throw new Error(`Alocados -> ${r.status}`)
  const d = await r.json()
  return { ...Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]) => [k, fromValue(v)])), _alteradoEm: d.updateTime }
}

function itemAlocado(p) {
  return {
    id: String(p.id),
    nome: p.name,
    projetista: p.projetista || undefined,
    disciplina: p.disciplina || undefined,
    // o portal chama o campo do jeito dele (contratada.campoResponsavel); na Central é responsavelEmpresa
    responsavelEmpresa: p[obterConfig().contratada.campoResponsavel] || undefined,
    status: p.status,
    avanco: typeof p.completion === "number" ? p.completion : Number(String(p.avanco ?? "0").replace("%", "")) || 0,
    previsao: br(p.previsao),
    entrega: br(p.entrega),
    recebido: br(p.inicio),
    prioridade: prioridade(p) || undefined,
    prioridadeValidada: prioridadeValidada(p),
    observacao: ultimaObservacao(p) || undefined,
    observacoes: String(p.observacoes ?? p.obs ?? "").trim() || undefined,
    ...(/conclu/i.test(p.status || "") ? { concluidoEm: br(concluidoEm(p)) } : {}),
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const saida = process.argv[2]
  try {
    const r = montar(await projetos())
    // atividade ativa da coleta anterior que não veio agora: conferida pelo id antes de sair (29/11/2026)
    const DADOS = process.env.CENTRAL_DADOS ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dados")
    // ultimo.json corrompido ou no meio da sincronização: segue sem conferir (não derruba a coleta; revisão 29/11)
    let anterior = null
    try { anterior = JSON.parse((await fs.readFile(path.join(DADOS, "integracoes", "alocados", "ultimo.json"), "utf8")).replace(/^﻿/, "")) } catch { /* sem anterior */ }
    const sumidas = listarSumidos(anterior?.projetos, [...r.projetos, ...r.concluidos], p => String(p.id), () => true)
    if (sumidas.length) {
      const c = await conferirSumidos(sumidas, conferidorDeAlocadoSumido(lerAtividade))
      r.projetos.push(...c.atualizados, ...c.mantidos)
      r.projetos.sort((a, b) => Number(b.id) - Number(a.id))
      console.log(`Alocados: ${resumoSumidos("atividades", c)}`)
      const a = alertaSumidos("Alocados", c)
      if (a) console.log(`ALERTA: ${a}`)
    }
    await fs.writeFile(saida, JSON.stringify(r, null, 1), "utf8")
    console.log(`Alocados: ${r.projetos.length} atividades ativas e ${r.concluidos.length} concluídas nos últimos ${DIAS_CONCLUIDOS} dias gravadas em ${saida}`)
  } catch (e) {
    // falha vira ALERTA: a tela mostra o motivo (antes só dizia "a coleta falhou")
    console.log(`ALERTA: Alocados não foi lido (${e.message})`)
    console.error(e.message)
    process.exit(1)
  }
}
