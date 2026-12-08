// Peças da aba Zeev usadas pelas listas e pelo painel: situação, etapa atual e a cadeia RC -> pedido.

import { ArrowRight } from "lucide-react"
import type { ZeevItem } from "@/lib/tipos"
import type { Cadeia } from "@/lib/zeev"
import { etapaAcimaDoNormal, etapaAtual, seloSituacao, type tempoTipicoEtapas } from "@/lib/zeev"
import { data, formatValor } from "@/lib/format"
import { diasEntre, hojeISO } from "@/lib/vinculos"
import { cn } from "@/lib/utils"
import { NomePessoa } from "../NomePessoa"
import { SituacaoPedido } from "../SituacaoPedido"
import { LinkPedido, LinkRc } from "../Links"
import { useCentral } from "@/store/useCentral"

export function Situacao({ z }: { z: ZeevItem }) {
  const selo = seloSituacao(z)
  const cor = { andamento: "bg-accent text-accent-foreground", perigo: "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]",
    aviso: "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)]", ok: "bg-[var(--green-100)] text-[var(--green-900)]" }[selo.tom]
  return <span title={selo.titulo} className={cn("inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold", cor)}>{selo.texto}</span>
}

/**
 * Etapa atual: código (T05), nome, com quem e há quantos dias; vermelho se passou do prazo.
 * Com o tempo típico da etapa, avisa quando está bem acima do normal.
 */
export function EtapaAtual({ z, tipico }: { z: ZeevItem; tipico?: ReturnType<typeof tempoTipicoEtapas> }) {
  if (z.aberta === false) return <Situacao z={z} />
  const e = etapaAtual(z)
  const dias = e.desde ? diasEntre(e.desde, hojeISO()) : undefined
  const sla = tipico ? etapaAcimaDoNormal(z, tipico, hojeISO()) : null
  return (
    <div className="min-w-44">
      <p className="leading-snug">
        {e.codigo && <span className={cn("mr-1 rounded px-1 py-0.5 text-2xs font-bold", e.atrasada ? "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" : "bg-secondary")}>{e.codigo}</span>}
        {e.nome}
      </p>
      <p className="text-xs text-muted-foreground">
        {e.comQuem && <>com <NomePessoa nome={e.comQuem} /></>}
        {dias !== undefined && <> · há {dias} {dias === 1 ? "dia" : "dias"}</>}
        {e.atrasada && e.prazo && <span className="font-semibold text-[var(--selo-perigo-texto)]"> · prazo {data(e.prazo)}</span>}
      </p>
      {sla?.acima && (
        <p className="text-2xs font-semibold text-[#B98900]" title={`Mediana desta etapa: ${sla.mediana} dias (${sla.casos} casos no histórico)`}>
          acima do normal (costuma levar {sla.mediana} {sla.mediana === 1 ? "dia" : "dias"})
        </p>
      )}
    </div>
  )
}

/** RC no SAP -> situação -> pedido(s), como chips. */
export function CadeiaRc({ c, compacto }: { c: Cadeia; compacto?: boolean }) {
  const statusPedidos = useCentral(s => s.snaps.sap?.statusPedidos)
  if (!c.rc) return <span className="text-xs text-muted-foreground">RC ainda não identificada</span>
  return (
    <div className={cn("flex flex-wrap items-center gap-1", compacto ? "text-xs" : "text-sm")}>
      <span className={cn("rounded px-1.5 py-0.5", c.situacaoRc === "eliminada" ? "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)] line-through" : "bg-secondary")}>
        <LinkRc rc={c.rc}>RC {c.rc}</LinkRc><span className="text-muted-foreground">{c.situacaoRc ? ` · ${c.situacaoRc}` : " · fora dos PEPs da Central"}</span>
      </span>
      {(c.pedidos.length > 0 || c.pedidosSoNumero.length > 0) && <ArrowRight className="size-3 text-muted-foreground" />}
      {c.pedidos.map(p => (
        <span key={p.pedido} className="rounded bg-[var(--green-100)] px-1.5 py-0.5 text-[var(--green-900)]">
          <LinkPedido pedido={p.pedido}>Pedido {p.pedido}</LinkPedido>{p.fornecedor && ` · ${p.fornecedor}`}{(p.compromissoUsd || p.realUsd) ? ` · ${formatValor((p.compromissoUsd ?? 0) + (p.realUsd ?? 0), "USD")}` : ""}
          {statusPedidos?.[p.pedido] && <span className="ml-1"><SituacaoPedido pedido={p.pedido} status={statusPedidos[p.pedido]} comBotao={false} /></span>}
        </span>
      ))}
      {c.pedidosSoNumero.map(n => (
        <span key={n} className="rounded bg-[var(--green-100)] px-1.5 py-0.5 text-[var(--green-900)]">
          <LinkPedido pedido={n}>Pedido {n}</LinkPedido>{statusPedidos?.[n] && <span className="ml-1"><SituacaoPedido pedido={n} status={statusPedidos[n]} comBotao={false} /></span>}
        </span>
      ))}
    </div>
  )
}
