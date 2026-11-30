// Paradas gerais de G1 e G2 (tela Hoje): a próxima de cada unidade, com início, duração, janela de
// atividade e os projetos envolvidos. Um arquivo só, dados/paradas.json, no molde de divisoes.mjs.
// atualizadoEm serve de versão: gravar com versão velha (o outro PC gravou depois) é recusado com 409.

import fs from "node:fs"
import fsp from "node:fs/promises"

export const UNIDADES = ["G1", "G2"]
export const PARADAS_VAZIAS = { G1: { projetoIds: [] }, G2: { projetoIds: [] } }

const DATA = /^\d{4}-\d{2}-\d{2}$/
const br = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
/** Soma dias em UTC (fim da parada = início + duração - 1). */
export function somarDias(iso, n) { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const data = v => (typeof v === "string" && DATA.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined)

function normalizarUma(u = {}, estrito = true) {
  const out = {}
  const inicio = data(u.inicio)
  if (inicio) out.inicio = inicio
  const dur = Math.round(Number(u.duracaoDias))
  if (Number.isFinite(dur) && dur >= 1 && dur <= 365) out.duracaoDias = dur
  const ji = data(u.janelaInicio), jf = data(u.janelaFim)
  if (ji && jf && jf < ji) throw new Error("A janela de atividade termina antes de começar")
  // a janela de atividade fica sempre dentro da parada (28/11/2026)
  if (estrito && (ji || jf)) {
    const fim = out.inicio && out.duracaoDias ? somarDias(out.inicio, out.duracaoDias - 1) : null
    if (!fim) throw new Error("Defina o início e a duração da parada antes da janela de atividade")
    if ((ji && (ji < out.inicio || ji > fim)) || (jf && (jf < out.inicio || jf > fim))) throw new Error(`A janela de atividade precisa ficar dentro da parada (${br(out.inicio)} a ${br(fim)})`)
  }
  if (ji) out.janelaInicio = ji
  if (jf) out.janelaFim = jf
  const vistos = new Set()
  out.projetoIds = (Array.isArray(u.projetoIds) ? u.projetoIds : []).map(x => String(x ?? "").trim()).filter(x => x && !vistos.has(x) && vistos.add(x))
  const obs = String(u.obs ?? "").trim().slice(0, 500)
  if (obs) out.obs = obs
  return out
}

/** As duas unidades limpas; unidade ausente vira vazia, chave desconhecida é descartada. */
export function normalizarParadas(obj, estrito = true) {
  if (!obj || typeof obj !== "object") throw new Error("Paradas inválidas")
  return Object.fromEntries(UNIDADES.map(u => [u, normalizarUma(obj[u], estrito)]))
}

/** O gravado; sem arquivo (ou ilegível), as vazias. */
export function lerParadas(arq) {
  try {
    const bruto = JSON.parse(fs.readFileSync(arq, "utf8"))
    // leitura tolerante: o que já está gravado aparece (a tela avisa se a janela ficou fora); só a gravação nova é recusada
    return { ...normalizarParadas(bruto, false), ...(bruto.atualizadoEm ? { atualizadoEm: bruto.atualizadoEm } : {}) }
  } catch {
    return structuredClone(PARADAS_VAZIAS)
  }
}

/** Grava atômico. versao = atualizadoEm que a tela leu; diferente do gravado = 409 (arquivo sem versão aceita qualquer uma). */
export async function gravarParadas(arq, obj, versao) {
  const limpa = normalizarParadas(obj)
  const atual = lerParadas(arq)
  if (atual.atualizadoEm && versao !== atual.atualizadoEm) {
    const e = new Error("As paradas foram alteradas em outro PC; recarregue")
    e.codigo = 409
    throw e
  }
  const gravado = { ...limpa, atualizadoEm: new Date().toISOString() }
  await fsp.writeFile(`${arq}.tmp`, JSON.stringify(gravado, null, 1), "utf8")
  await fsp.rename(`${arq}.tmp`, arq)
  return gravado
}
