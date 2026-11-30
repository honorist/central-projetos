// Linha do tempo do projeto: o que aconteceu em cada sistema, numa lista só, do mais
// recente para o mais antigo (notas, tarefas, RCs do SAP, etapas do Zeev, documentos, FAST,
// Alocados da contratada, e-mails e agenda). Cada evento tem id estável e, quando faz sentido, a rota
// que abre o item na Central.

import type { Nota, Projeto, Snapshots, Tarefa } from "./tipos"
import { rotaEmail, rotaOs, rotaRc } from "./links"
import { alocadosDoProjeto, compromissosDoProjeto, docsDoProjeto, emailsDoProjeto, fastDoProjeto, financeiroDoProjeto, hojeISO, zeevDoProjeto } from "./vinculos"
import { config } from "@/lib/configPublica"

export type FonteEvento = "marco" | "nota" | "tarefa" | "sap" | "zeev" | "greendocs" | "engv10" | "alocados" | "outlook"
export interface Evento { id: string; data: string; fonte: FonteEvento; texto: string; detalhe?: string; rota?: string }

export const NOME_FONTE_EVENTO: Record<FonteEvento, string> = {
  marco: "Marco", nota: "Nota", tarefa: "Tarefa", sap: "SAP", zeev: "Zeev", greendocs: "GreenDocs", engv10: "EngV10", alocados: "Alocados", outlook: "Outlook",
}

/**
 * Dia do evento no fuso do PC. Um ISO completo em UTC ("2026-10-20T23:30:00Z") às 20h30 de Brasília é
 * dia 20, não 21: cortar os 10 primeiros caracteres jogava o evento para o dia seguinte.
 * Data curta ("2026-10-20") e "aaaa-mm-dd hh:mm" (etapas do Zeev, hora local) ficam como estão.
 */
export function diaLocal(iso: string): string {
  if (!/T.*(Z|[+-]\d{2}:?\d{2})$/.test(iso)) return iso.slice(0, 10)
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : hojeISO(d)
}

export function eventosDoProjeto(p: Projeto, snaps: Snapshots, tarefas: Tarefa[], notas: Nota[]): Evento[] {
  const ev: Evento[] = []
  const por = (id: string, data: string | undefined, fonte: FonteEvento, texto: string, detalhe?: string, rota?: string) => {
    if (data) ev.push({ id: `${fonte}:${id}`, data: diaLocal(data), fonte, texto, detalhe, rota })
  }

  // marcos gravados no próprio projeto (mudança de fase, ata de implantação, report, cronograma ligado)
  for (const [i, m] of (p.marcos ?? []).entries()) por(`${m.tipo}:${m.data}:${i}`, m.data, "marco", m.texto)
  for (const n of notas.filter(n => n.projetoId === p.id)) por(n.id, n.data, "nota", `${n.tipo ?? "Nota"}: ${n.titulo}`, undefined, `/reunioes/${n.id}`)
  for (const t of tarefas.filter(t => t.projetoId === p.id && !t.descartada)) {
    por(`${t.id}:feita`, t.concluidaEm, "tarefa", `Tarefa concluída: ${t.titulo}`, undefined, `/projeto/${p.id}/tarefas`)
    por(`${t.id}:criada`, t.criadoEm, "tarefa", `Tarefa criada: ${t.titulo}`, t.responsavel, `/projeto/${p.id}/tarefas`)
  }

  const fin = financeiroDoProjeto(p, snaps.sap)
  for (const rc of fin.rcs) {
    const nome = `RC ${rc.rc}${rc.descricao ? ` · ${rc.descricao}` : ""}`
    por(`${rc.rc}:${rc.item ?? ""}:criada`, rc.criadaEm, "sap", `RC ${rc.rc} criada`, rc.descricao, rotaRc(rc.rc))
    if (rc.liberadaDesdeOntem) por(`${rc.rc}:${rc.item ?? ""}:liberada`, snaps.sap?.data, "sap", `RC ${rc.rc} liberada`, nome, rotaRc(rc.rc))
    if (rc.eliminada) por(`${rc.rc}:${rc.item ?? ""}:eliminada`, snaps.sap?.data, "sap", `RC ${rc.rc} marcada para eliminação`, rc.descricao, rotaRc(rc.rc))
  }

  for (const z of zeevDoProjeto(p, snaps.zeev, fin.rcs)) {
    const nome = `#${z.id} ${z.titulo ?? z.processo ?? ""}`.trim()
    for (const [i, e] of (z.etapasZeev ?? []).entries()) {
      if (e.fim) por(`${z.id}:${i}`, e.fim, "zeev", `${e.etapa}: ${e.resultado ?? "concluída"}`, `${nome}${e.quem ? ` · ${e.quem}` : ""}${e.obs ? ` · ${e.obs}` : ""}`, `/zeev/${z.id}`)
    }
    if (!z.etapasZeev?.length && z.ultimaAtualizacao) por(`${z.id}:ultima`, z.ultimaAtualizacao, "zeev", `${z.etapa ?? z.situacao ?? "movimentação"}`, nome, `/zeev/${z.id}`)
  }

  for (const d of docsDoProjeto(p, snaps.greendocs)) {
    por(`${d.item}:${d.rev ?? ""}:${d.etapa ?? ""}`, d.desde, "greendocs", `${d.item}${d.rev ? ` rev ${d.rev}` : ""} entrou em ${d.etapa ?? "nova etapa"}`,
      d.comQuem ? `com ${d.comQuem}` : undefined, d.docId ? `/documentos/${d.docId}` : `/projeto/${p.id}/documentos`)
  }

  const f = fastDoProjeto(p, snaps.engv10)
  if (f) {
    por(`${f.numero}:atualizado`, f.atualizadoEm, "engv10", `FAST #${f.numero} atualizado (${f.status ?? "?"})`, undefined, `/estudos/${f.numero}`)
    por(`${f.numero}:aberto`, f.criadoEm, "engv10", `FAST #${f.numero} aberto`, undefined, `/estudos/${f.numero}`)
  }

  for (const a of alocadosDoProjeto(p, snaps.alocados)) {
    por(`${a.id}:recebido`, a.recebido, "alocados", `${a.nome} recebido pela ${config().contratada.nome}`, a.projetista, rotaOs(a.id))
    por(`${a.id}:concluido`, a.concluidoEm, "alocados", `${a.nome} concluído`, a.projetista, rotaOs(a.id))
  }

  for (const e of emailsDoProjeto(p, snaps.outlook)) por(e.id, e.recebido, "outlook", `E-mail: ${e.assunto ?? "(sem assunto)"}`, e.de, rotaEmail(e.id))
  for (const c of compromissosDoProjeto(p, snaps.outlook)) por(c.id, c.inicio, "outlook", `Reunião: ${c.assunto ?? "(sem assunto)"}`, c.organizador)

  return ev.sort((a, b) => b.data.localeCompare(a.data))
}
