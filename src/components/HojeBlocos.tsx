// Blocos da tela Hoje (redesenho de 06/11/2026): RCs dos meus projetos, Zeev pendentes e To-do.

import { useState } from "react"
import { ExternalLink } from "lucide-react"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { rcsDoHoje, zeevDoHoje, type ZeevDoHoje } from "@/lib/hoje"
import { hojeISO, parDaRc, tarefaAtrasada } from "@/lib/vinculos"
import { data } from "@/lib/format"
import { linkZeev } from "@/lib/zeev"
import { ir } from "@/lib/rota"
import { rotaRc, rotaZeev } from "@/lib/links"
import { cn } from "@/lib/utils"
import { ValorUsd, Vazio } from "./comum"
import { ListaTarefas, NovaTarefa } from "./TarefasView"

const Sub = ({ children }: { children: React.ReactNode }) => (
  <p className="-mx-4 border-y bg-muted/40 px-4 py-1 text-2xs font-bold uppercase tracking-wider text-muted-foreground">{children}</p>
)
const Etapas = ({ feitas = [], faltam = [], pedido = false }: { feitas?: string[]; faltam?: string[]; pedido?: boolean }) => (
  <span className="mt-1 flex flex-wrap gap-1">
    {feitas.map(e => <i key={`f${e}`} className="rounded bg-[#E3F1E7] px-1.5 text-3xs font-bold not-italic text-[#1E6B34]">{e}</i>)}
    {faltam.map((e, i) => <i key={`p${e}`} className={cn("rounded px-1.5 text-3xs font-bold not-italic", i === 0 ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)] ring-1 ring-[#E0A100]" : "bg-secondary text-muted-foreground")}>{e}</i>)}
    {pedido && <i className="rounded bg-secondary px-1.5 text-3xs font-bold not-italic text-muted-foreground">pedido</i>}
  </span>
)
const corDias = (d?: number, alerta = 7, perigo = 21) => (d === undefined ? "" : d >= perigo ? "text-destructive" : d >= alerta ? "text-[#8A6100]" : "")

/** RCs dos projetos ativos sem pedido: esperando liberação e liberadas sem pedido. */
export function BlocoRcs() {
  const { projetos, snaps } = useCentral(useShallow(s => ({ projetos: s.projetos, snaps: s.snaps })))
  const { esperando, semPedido } = rcsDoHoje(projetos, snaps.sap, hojeISO())
  if (!snaps.sap) return <Vazio>Sem coleta do SAP ainda.</Vazio>
  if (!esperando.length && !semPedido.length) return <Vazio>Nenhuma RC dos seus projetos esperando liberação ou pedido.</Vazio>
  const Linha = ({ r, esperandoLib }: { r: (typeof esperando)[number]; esperandoLib: boolean }) => (
    <button type="button" onClick={() => ir(rotaRc(r.rc))} title="Abrir a RC"
      className="grid w-full grid-cols-[1fr_auto] items-start gap-3 border-t px-1 py-2 text-left first:border-t-0 hover:bg-accent/40">
      <span>
        <span className="line-clamp-1 text-sm font-semibold" title={r.descricao}>RC {r.rc} · {r.descricao || "sem descrição"}</span>
        <span className="block text-xs text-muted-foreground">
          {r.projeto.nome}{r.criadaEm && ` · criada ${data(r.criadaEm)}`}
          {esperandoLib
            ? r.aguardando && <> · <b className="text-[var(--selo-aviso-texto-forte)]">{r.aguardando}</b></>
            : <> · {r.emCotacao ? "em cotação" : "liberada"} · <b className={corDias(r.dias)}>{r.dias ?? "?"} d sem pedido</b></>}
        </span>
        <Etapas feitas={r.liberadas} faltam={r.pendentes} pedido={!esperandoLib} />
      </span>
      <ValorUsd className="whitespace-nowrap text-sm font-bold tabular-nums" {...parDaRc(r, snaps.sap?.cambio?.usdBrl)} usdBrl={snaps.sap?.cambio?.usdBrl} />
    </button>
  )
  return (
    <div>
      {esperando.length > 0 && <><Sub>Esperando liberação · {esperando.length}</Sub>{esperando.map(r => <Linha key={`${r.rc}:${r.item}`} r={r} esperandoLib />)}</>}
      {semPedido.length > 0 && <><Sub>Liberadas, ainda sem pedido · {semPedido.length}</Sub>{semPedido.map(r => <Linha key={`${r.rc}:${r.item}`} r={r} esperandoLib={false} />)}</>}
    </div>
  )
}

const nomeCurto = (s?: string) => (s ?? "").split(",")[0].trim().toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase())
const numeroZ = (z: ZeevDoHoje) => `${/ordem de servi|\bOS\b/i.test(z.z.processo ?? "") ? "OS" : "Zeev"} #${z.z.id}`

function LinhaZeev({ l, comigo }: { l: ZeevDoHoje; comigo: boolean }) {
  const hoje = hojeISO()
  return (
    <a href={`#${rotaZeev(l.z.id)}`} title="Abrir aqui na Central (o botão para o site do Zeev fica no painel)" className="grid grid-cols-[1fr_auto] items-start gap-3 border-t px-1 py-2 first:border-t-0 hover:bg-accent/40">
      <span>
        <span className="line-clamp-1 text-sm font-semibold" title={l.descricao}>{numeroZ(l)} · {l.descricao}</span>
        <span className="line-clamp-1 text-xs text-muted-foreground">
          {l.etapa}
          {comigo
            ? l.dias !== undefined && <> · <b className={corDias(l.dias, 7, 30)}>parada há {l.dias} d</b></>
            : <>{l.comQuem && ` · com ${nomeCurto(l.comQuem)}`}{l.empresa && !l.comQuem?.includes(l.empresa.slice(0, 8)) && ` (${nomeCurto(l.empresa)})`}</>}
        </span>
      </span>
      <span className="flex items-center gap-1 whitespace-nowrap text-xs">
        {!comigo && l.prazo && (
          <span className={cn("rounded-full px-2 py-0.5 font-semibold", l.atrasada ? "bg-[#FDE7E7] text-destructive" : l.prazo === hoje ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)]" : "bg-secondary")}>
            {l.prazo === hoje ? "prazo hoje" : `${l.atrasada ? "venceu" : "prazo"} ${data(l.prazo)}`}
          </span>
        )}
      </span>
    </a>
  )
}

/** Zeev pendentes: tarefas comigo e minhas solicitações andando com outros. */
export function BlocoZeev() {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const z = zeevDoHoje(snaps.zeev, hojeISO())
  if (!snaps.zeev) return <Vazio>Sem coleta do Zeev ainda.</Vazio>
  return (
    <div>
      <Sub>Tarefas comigo · {z.nComigo}</Sub>
      {!z.nComigo && <p className="py-2 text-sm text-muted-foreground">Nada na sua caixa do Zeev.</p>}
      {z.comigo.map(l => <LinhaZeev key={l.z.id} l={l} comigo />)}
      {z.comigoRotina.map(g => (
        <a key={g.rotulo} href={linkZeev(g.itens[0].z)} target="_blank" rel="noreferrer" className="grid grid-cols-[1fr_auto] gap-3 border-t px-1 py-2 hover:bg-accent/40">
          <span>
            <span className="block text-sm font-semibold">{g.itens.length}× {g.rotulo.replace(/^Processo observações de práticas ambientais - /i, "")}</span>
            <span className="block text-xs text-muted-foreground">a mais antiga desde {data(g.itens[0].desde)} (#{g.itens[0].z.id}) · {g.itens.map(i => `#${i.z.id}`).slice(1).join(", ")}</span>
          </span>
          <ExternalLink className="size-3.5 text-muted-foreground" />
        </a>
      ))}
      <Sub>Minhas solicitações andando · {z.andando.length}</Sub>
      {!z.andando.length && <p className="py-2 text-sm text-muted-foreground">Nenhuma solicitação sua em aberto.</p>}
      {z.andando.map(l => <LinhaZeev key={l.z.id} l={l} comigo={false} />)}
      {z.visitantes > 0 && (
        <button type="button" onClick={() => ir("/zeev")} className="mt-1 w-full border-t px-1 pt-2 text-left text-xs text-muted-foreground hover:text-foreground">
          + {z.visitantes} acesso{z.visitantes === 1 ? "" : "s"} de visitante ainda aberto{z.visitantes === 1 ? "" : "s"}{z.maisAntigoVisitante && `, o mais antigo de ${data(z.maisAntigoVisitante)}`} →
        </button>
      )}
    </div>
  )
}

/** To-do: todas as tarefas em aberto (atrasadas, depois por prazo, sem prazo no fim), com o campo de nova tarefa. */
export function BlocoTodo() {
  const { tarefas } = useCentral(useShallow(s => ({ tarefas: s.tarefas })))
  const [todas, setTodas] = useState(false)
  const hoje = hojeISO()
  const abertas = tarefas.filter(t => !t.descartada && t.status !== "Feito")
    .sort((a, b) => Number(tarefaAtrasada(b, hoje)) - Number(tarefaAtrasada(a, hoje)) || (a.prazo || "9999").localeCompare(b.prazo || "9999"))
  const LIMITE = 12
  return (
    <>
      <NovaTarefa className="mb-3" />
      <ListaTarefas tarefas={todas ? abertas : abertas.slice(0, LIMITE)} vazio="Nada no To-do. Bom dia." />
      {abertas.length > LIMITE && (
        <button type="button" onClick={() => setTodas(v => !v)} className="mt-2 text-xs font-semibold text-primary hover:underline">
          {todas ? "mostrar menos" : `ver todas (${abertas.length})`}
        </button>
      )}
    </>
  )
}
