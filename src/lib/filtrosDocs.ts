// Filtrar e agrupar os documentos do projeto na aba Documentos (29/11/2026, pedido do usuário: "deixa eu poder filtrar,
// agrupar etc"). Os filtros somam (E). Documento com várias pessoas aparece no filtro e no grupo de cada uma.

import type { GdItem } from "./tipos"

export const SEM_INFO = "Sem informação"
export type CampoDoc = "comQuem" | "etapa" | "empresa" | "disciplina" | "projetoGd"
export type AgruparDocs = "nada" | CampoDoc | "parado"
export interface FiltrosDoc { comQuem?: string; etapa?: string; empresa?: string; disciplina?: string; projetoGd?: string; parado?: number }

export const ROTULO_AGRUPAR: Record<AgruparDocs, string> = {
  nada: "Sem agrupar", comQuem: "Com quem está", etapa: "Etapa", empresa: "Empresa", disciplina: "Disciplina", projetoGd: "Projeto do GreenDocs", parado: "Tempo parado",
}

const etapaLimpa = (e?: string) => String(e ?? "").replace(/\[(DE|DOC)\]\s*/g, "").trim()
/** os valores do documento em cada campo (pessoa pode ser mais de uma) */
function valores(d: GdItem, c: CampoDoc): string[] {
  if (c === "comQuem") {
    const ps = String(d.comQuem ?? "").split(/[,;]/).map(s => s.trim()).filter(s => s && s !== "?")
    return ps.length ? ps : [SEM_INFO]
  }
  const v = c === "etapa" ? etapaLimpa(d.etapa) : c === "projetoGd" ? d.agrupamento ?? d.projeto : d[c]
  return [String(v ?? "").trim() || SEM_INFO]
}

const FAIXAS = [{ min: 30, rotulo: "mais de 30 dias" }, { min: 15, rotulo: "15 a 30 dias" }, { min: 7, rotulo: "7 a 15 dias" }, { min: 0, rotulo: "até 7 dias" }]
const faixa = (dias = 0) => FAIXAS.find(f => dias >= f.min)!.rotulo

/** Opções de cada filtro, com quantos documentos têm cada valor (o mais comum primeiro). */
export function opcoesDosDocs(docs: GdItem[]): Record<CampoDoc, { valor: string; n: number }[]> {
  const campos: CampoDoc[] = ["comQuem", "etapa", "empresa", "disciplina", "projetoGd"]
  return Object.fromEntries(campos.map(c => {
    const m = new Map<string, number>()
    for (const d of docs) for (const v of new Set(valores(d, c))) m.set(v, (m.get(v) ?? 0) + 1)
    return [c, [...m].map(([valor, n]) => ({ valor, n })).sort((a, b) => b.n - a.n || a.valor.localeCompare(b.valor, "pt-BR"))]
  })) as Record<CampoDoc, { valor: string; n: number }[]>
}

export function filtrarDocs(docs: GdItem[], f: FiltrosDoc): GdItem[] {
  return docs.filter(d =>
    (["comQuem", "etapa", "empresa", "disciplina", "projetoGd"] as CampoDoc[]).every(c => !f[c] || valores(d, c).includes(f[c]!))
    && (!f.parado || (d.diasParado ?? 0) >= f.parado))
}

/** Grupos para a tabela: o maior primeiro (tempo parado: do mais parado para o menos). */
export function agruparDocs(docs: GdItem[], por: AgruparDocs): { chave: string; itens: GdItem[] }[] {
  if (por === "nada") return [{ chave: "", itens: docs }]
  const m = new Map<string, GdItem[]>()
  for (const d of docs) for (const k of por === "parado" ? [faixa(d.diasParado)] : new Set(valores(d, por))) m.set(k, [...(m.get(k) ?? []), d])
  const grupos = [...m].map(([chave, itens]) => ({ chave, itens }))
  if (por === "parado") return grupos.sort((a, b) => FAIXAS.findIndex(f => f.rotulo === a.chave) - FAIXAS.findIndex(f => f.rotulo === b.chave))
  return grupos.sort((a, b) => b.itens.length - a.itens.length || a.chave.localeCompare(b.chave, "pt-BR"))
}
