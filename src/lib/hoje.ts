// Tela Hoje (redesenho de 06/11/2026, pedido do usuário): à esquerda as RCs dos meus projetos que ainda
// não viraram pedido, os Zeev pendentes, o GreenDocs comigo e o To-do; à direita a agenda.

import type { LiberacaoPedido, Projeto, SapRc, Snapshots, ZeevItem } from "./tipos"
import { memoUltima } from "./memo"
import { financeiroDoProjeto } from "./vinculos"
import { etapaAtual, ignorado, primeiraLinha, resumoOs } from "./zeev"
import { projetoAtivo } from "./projetoAtivo"
import { somaUsd } from "./format"

const dias = (de: string | undefined, hoje: string) => (de && /^\d{4}-\d{2}-\d{2}/.test(de) ? Math.max(0, Math.round((Date.parse(hoje) - Date.parse(de.slice(0, 10))) / 86400000)) : undefined)

export interface RcDoHoje extends SapRc { projeto: Projeto; dias?: number; emCotacao: boolean }
/** Pedido de uma RC dos meus projetos que ainda não foi liberado no SAP (09/12/2026). */
export interface PedidoEmAprovacao { pedido: string; rcs: RcDoHoje[]; projeto: Projeto; liberacao: LiberacaoPedido; valor?: number; moeda?: string }

/**
 * RCs dos projetos ativos sem pedido (e não eliminadas): "esperando" = falta etapa de liberação (a mais
 * antiga primeiro); "semPedido" = liberada e ainda sem pedido (há mais tempo primeiro). ME5A "A" = já tem cotação.
 */
export const rcsDoHoje = memoUltima(function rcsDoHoje(projetos: Projeto[], sap: Snapshots["sap"], hoje: string) {
  const vistas = new Set<string>()
  const todas: RcDoHoje[] = []
  // 09/12/2026: a RC que virou pedido saía da lista, mas o pedido ainda pode estar em aprovação (ou memorizado);
  // fica como pendência até o pedido ser liberado
  const pedidos = new Map<string, PedidoEmAprovacao>()
  const lib = sap?.liberacaoPedidos ?? {}
  for (const p of projetos.filter(projetoAtivo)) for (const r of financeiroDoProjeto(p, sap).rcs) {
    const chave = `${r.rc}:${r.item ?? ""}`
    const l = r.pedido ? lib[r.pedido] : undefined
    if (!r.eliminada && r.pedido && l && (l.memorizado || (l.pendentes?.length ?? 0) > 0) && !vistas.has(chave)) {
      vistas.add(chave)
      const ped = pedidos.get(r.pedido) ?? { pedido: r.pedido, rcs: [], projeto: p, liberacao: l, moeda: r.moeda }
      ped.rcs.push({ ...r, projeto: p, dias: dias(r.criadaEm, hoje), emCotacao: false })
      if (r.valor !== undefined && (ped.moeda ?? "BRL") === (r.moeda ?? "BRL")) ped.valor = (ped.valor ?? 0) + r.valor
      pedidos.set(r.pedido, ped)
      continue
    }
    if (r.eliminada || r.pedido || r.statusMe5a === "B" || vistas.has(chave)) continue
    vistas.add(chave)
    todas.push({ ...r, projeto: p, dias: dias(r.criadaEm, hoje), emCotacao: r.statusMe5a === "A" })
  }
  const esperando = todas.filter(r => (r.pendentes?.length ?? 0) > 0).sort((a, b) => (b.dias ?? 0) - (a.dias ?? 0))
  const semPedido = todas.filter(r => !(r.pendentes?.length ?? 0)).sort((a, b) => (b.dias ?? 0) - (a.dias ?? 0))
  // total em US$ pela PTAX do dia; sem câmbio, por moeda, sem misturar (29/11/2026)
  const pedidoEmAprovacao = [...pedidos.values()]
  return { esperando, semPedido, pedidoEmAprovacao, total: somaUsd(todas.map(r => ({ valor: r.valor ?? 0, moeda: r.moeda ?? "BRL" })), sap?.cambio?.usdBrl) }
})

export interface ZeevDoHoje { z: ZeevItem; descricao: string; empresa?: string; etapa: string; comQuem?: string; prazo?: string; atrasada: boolean; desde?: string; dias?: number }

/** Cartão + relatório do histórico (descrição, empresa e etapas com prazo), o mais completo vale. */
function completo(z: ZeevItem, hist: Map<string, ZeevItem>): ZeevItem {
  const h = hist.get(z.id)
  return h ? { ...z, ...h, situacao: z.situacao ?? h.situacao, aberta: z.aberta ?? h.aberta } : z
}

function linha(z: ZeevItem, hoje: string): ZeevDoHoje {
  const e = etapaAtual(z)
  const os = resumoOs(z)
  const texto = os.servico || z.descritivo || z.titulo || ""
  const descricao = texto.split("\n").map(l => l.trim()).find(l => l && !/:$/.test(l)) || primeiraLinha(texto) || z.processo || ""
  const prazo = e.prazo
  return {
    z, descricao, empresa: os.contratada || undefined, etapa: [e.codigo, e.nome].filter(Boolean).join(" "), comQuem: e.comQuem,
    prazo, atrasada: !!prazo && prazo < hoje, desde: e.desde ?? z.desde, dias: dias(e.desde ?? z.desde, hoje),
  }
}

/**
 * Zeev pendentes: "comigo" = tarefas na minha caixa (as iguais e de rotina, como OPA, viram um grupo);
 * "andando" = minhas solicitações abertas com outra pessoa (vencidas primeiro). Acessos de visitante
 * abertos só contam (ficam esquecidos abertos; o usuário decide se encerra).
 */
export const zeevDoHoje = memoUltima(function zeevDoHoje(zeev: Snapshots["zeev"], hoje: string) {
  const hist = new Map((zeev?.historico ?? []).map(z => [z.id, z]))
  const tarefas = (zeev?.tarefas ?? []).map(t => linha(completo(t, hist), hoje))
  const minhas = new Set(tarefas.map(t => t.z.id))
  // tarefas de rotina (OPA) num grupo só; as outras uma a uma
  const rotina = tarefas.filter(t => ignorado(t.z))
  const comigo = tarefas.filter(t => !ignorado(t.z)).sort((a, b) => (b.dias ?? 0) - (a.dias ?? 0))
  const grupos = new Map<string, ZeevDoHoje[]>()
  for (const t of rotina) { const k = `${t.z.processo ?? ""} · ${t.etapa || t.z.titulo || ""}`; grupos.set(k, [...(grupos.get(k) ?? []), t]) }
  const comigoRotina = [...grupos].map(([rotulo, itens]) => ({ rotulo, itens: itens.sort((a, b) => (b.dias ?? 0) - (a.dias ?? 0)) }))

  const abertas = (zeev?.solicitacoes ?? []).filter(s => s.aberta !== false && !/finaliz|conclu|cancel/i.test(s.situacao ?? ""))
  const visitantes = abertas.filter(s => /visitante/i.test(s.processo ?? ""))
  const andando = abertas.filter(s => !ignorado(s) && !minhas.has(s.id)).map(s => linha(completo(s, hist), hoje))
    .sort((a, b) => Number(b.atrasada) - Number(a.atrasada) || (a.prazo ?? "9").localeCompare(b.prazo ?? "9"))
  const maisAntigoVisitante = visitantes.map(s => linha(completo(s, hist), hoje).prazo).filter(Boolean).sort()[0]
  return { comigo, comigoRotina, nComigo: tarefas.length, andando, visitantes: visitantes.length, maisAntigoVisitante }
})
