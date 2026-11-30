// Avisos do Windows (notificação do navegador): o que merece interromper mesmo com a Central minimizada.
// RC liberada desde a última coleta, documento que chegou a 15 dias parado e coleta que falhou.
// Cada aviso tem uma chave: aparece uma vez só (as já vistas ficam guardadas neste PC). Puro, para teste.

import type { Fonte, Snapshots, StatusIntegracoes } from "./tipos"
import { nomesFonte } from "@/lib/configPublica"

export interface Aviso { chave: string; titulo: string; corpo: string; rota?: string }

export const DIAS_AVISO_DOC = 15

export function avisosAgora(snaps: Snapshots, status: StatusIntegracoes | null): Aviso[] {
  const out: Aviso[] = []
  const sap = snaps.sap
  for (const r of sap?.rcs ?? []) {
    if (!r.liberadaDesdeOntem) continue
    out.push({ chave: `rc:${r.rc}:${r.item ?? ""}:${sap!.data}`, titulo: `RC ${r.rc} liberada`, corpo: r.descricao ?? "Liberada desde a última coleta do SAP", rota: "/financeiro" })
  }
  for (const d of snaps.greendocs?.itens ?? []) {
    if (d.concluido || (d.diasParado ?? 0) < DIAS_AVISO_DOC) continue
    out.push({ chave: `doc:${d.item}:${d.rev ?? ""}:${d.etapa ?? ""}`, titulo: `Documento parado há ${d.diasParado} dias`, corpo: `${d.item}${d.titulo ? ` · ${d.titulo}` : ""}${d.comQuem ? ` (com ${d.comQuem})` : ""}`, rota: d.docId ? `/documentos/${d.docId}` : "/documentos" })
  }
  for (const [f, s] of Object.entries(status?.fontes ?? {}) as [Fonte, NonNullable<StatusIntegracoes["fontes"][Fonte]>][]) {
    if (!s || s.ok) continue
    out.push({ chave: `falha:${f}:${s.coletadoEm || s.data}:${(s.erro ?? "").slice(0, 40)}`, titulo: `Coleta do ${nomesFonte()[f as Fonte] ?? f} falhou`, corpo: s.erro?.slice(0, 160) ?? "Veja em Integrações", rota: "/integracoes" })
  }
  return out
}

/** Os avisos que ainda não apareceram; sem nada visto ainda (primeira vez), nenhum: só marca tudo como visto. */
export function avisosNovos(atuais: Aviso[], vistos: string[] | null): { novos: Aviso[]; vistos: string[] } {
  const todos = [...new Set([...(vistos ?? []), ...atuais.map(a => a.chave)])].slice(-1000)
  if (vistos === null) return { novos: [], vistos: todos }
  const ja = new Set(vistos)
  return { novos: atuais.filter(a => !ja.has(a.chave)), vistos: todos }
}
