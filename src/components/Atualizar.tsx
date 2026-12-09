// Botões de atualização: "Atualizar tudo" (todos os sistemas ao mesmo tempo) e um
// por sistema (o serviço inteiro dele). A consulta de andamento fica em lib/execucoes.

import { useEffect, useState } from "react"
import { AlertTriangle, CheckCircle2, CircleStop, Clock, Loader2, RefreshCw, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SISTEMAS, cancelarFila, dispararAtualizacao, interromperAtualizacao, useExecucoes } from "@/lib/execucoes"
import type { PonteExecucao } from "@/lib/api"
import { textoAguardandoPc } from "@/lib/ponte"
import { cn } from "@/lib/utils"

/**
 * Para a coleta que está rodando (ou todas, com tarefa "tudo"). Dois cliques: o primeiro só arma
 * ("Parar?", por 4 s), para um clique sem querer não jogar fora uma coleta longa.
 */
export function BotaoParar({ tarefa, rotulo, compacto }: { tarefa: string; rotulo?: string; compacto?: boolean }) {
  const [armado, setArmado] = useState(false)
  const [parando, setParando] = useState(false)
  useEffect(() => {
    if (!armado) return
    const t = setTimeout(() => setArmado(false), 4000)
    return () => clearTimeout(t)
  }, [armado])
  const clicar = async () => {
    if (!armado) return setArmado(true)
    setParando(true)
    await interromperAtualizacao(tarefa)
    setParando(false)
    setArmado(false)
  }
  return (
    <Button size="sm" variant={armado ? "destructive" : "ghost"} disabled={parando} onClick={clicar}
      title={armado ? "Clique de novo para parar. O dado anterior fica." : "Interromper a atualização (pede confirmação)"}
      className={cn(compacto && "h-7 px-2", !armado && "text-destructive hover:text-destructive")}>
      {parando ? <Loader2 className="size-4 animate-spin" /> : armado ? <CircleStop className="size-4" /> : <Square className="size-3.5 fill-current" />}
      {(rotulo || armado) && <span>{parando ? "Parando..." : armado ? "Parar?" : rotulo}</span>}
    </Button>
  )
}

export function BotaoAtualizar({ tarefa, rotulo, variante = "outline", compacto, titulo }: {
  tarefa: string
  rotulo?: string
  variante?: "outline" | "default" | "ghost"
  compacto?: boolean
  titulo?: string
}) {
  const ex = useExecucoes()[tarefa]
  const rodando = ex?.estado === "rodando"
  const Icone = RefreshCw
  // na nuvem, fonte do PC: a campainha tocou e o pedido espera a Central do PC (cancela enquanto ela não pegou)
  if (ex?.estado === "ponte" && ex.ponte) {
    const pendente = ex.ponte.situacao === "pendente"
    return (
      <Button size="sm" variant={variante} disabled={!pendente}
        title={`${textoPonte(ex.ponte)}.${pendente ? " Clique para cancelar o pedido." : ""}`}
        onClick={() => cancelarFila(tarefa)} className={cn("border-dashed text-[var(--selo-info-texto)]", compacto && "h-7 px-2")}>
        {pendente ? <Clock className="size-4" /> : <Loader2 className="size-4 animate-spin" />}
        {rotulo && <span>{pendente ? "Chamando o PC" : "Coletando no PC"}</span>}
      </Button>
    )
  }
  if (ex?.estado === "fila") {
    return (
      <Button size="sm" variant={variante} title="Na fila, começa quando a coleta atual terminar. Clique para tirar da fila."
        onClick={() => cancelarFila(tarefa)} className={cn("border-dashed text-[var(--selo-info-texto)]", compacto && "h-7 px-2")}>
        <Clock className="size-4" />
        {rotulo ? <span>Na fila ({ex.posicao}º)</span> : <span className="text-2xs">{ex.posicao}º</span>}
      </Button>
    )
  }
  return (
    <span className="inline-flex items-center gap-1">
      <Button size="sm" variant={variante} disabled={rodando} title={`${titulo ?? ""}${ULTIMA(ex)}`.replace(/^ · /, "")} onClick={() => dispararAtualizacao(tarefa)}
        className={cn(compacto && "h-7 px-2")}>
        {rodando ? <Loader2 className="size-4 animate-spin" /> : <Icone className="size-4" />}
        {rotulo && <span>{rodando ? "Atualizando..." : rotulo}</span>}
      </Button>
      {rodando && <BotaoParar tarefa={tarefa} compacto={compacto} />}
    </span>
  )
}

const DURACAO = (ms: number) => {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}min ${String(s % 60).padStart(2, "0")}s`
}
const TEMPO = (ini?: string, fim?: string | null) => (ini ? DURACAO((fim ? Date.parse(fim) : Date.now()) - Date.parse(ini)) : "")
const ULTIMA = (ex?: { ultimaDuracaoMs?: number }) => (ex?.ultimaDuracaoMs ? ` · última levou ${DURACAO(ex.ultimaDuracaoMs)}` : "")
const textoPonte = (p: PonteExecucao) => textoAguardandoPc(p, Date.now())
/** Falha de outro dia leva a data na frente (09/12/2026: erro de 07/12 parecia de agora). */
const VELHA = (fim?: string | null) => {
  const d = fim ? new Date(fim) : null
  if (!d || isNaN(d.getTime()) || d.toDateString() === new Date().toDateString()) return ""
  const p = (n: number) => String(n).padStart(2, "0")
  return `falhou em ${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}: `
}

/** Topo da Central: dispara todos os sistemas ao mesmo tempo e mostra o painel da rodada. */
/** comRotulo: mostra "Atualizar tudo" mesmo em tela estreita (rodapé do menu do celular, 02/12/2026). */
export function BotaoAtualizarTudo({ comRotulo = false }: { comRotulo?: boolean } = {}) {
  const ex = useExecucoes()
  const [aberto, setAberto] = useState(false)
  const ativos = SISTEMAS.filter(f => ex[f]?.estado === "rodando" || ex[f]?.estado === "fila" || ex[f]?.estado === "ponte").length
  return (
    <div className="relative flex items-center">
      <Button size="sm" variant="ghost" title="Atualiza todos os sistemas ao mesmo tempo (SAP, Zeev, GreenDocs, Alocados, EngV10, Outlook)"
        onClick={() => { if (!ativos) dispararAtualizacao("tudo"); setAberto(true) }}>
        {ativos ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
        <span className={ativos || comRotulo ? undefined : "hidden xl:inline"}>{ativos ? `Atualizando (${ativos})` : "Atualizar tudo"}</span>
      </Button>
      {ativos > 0 && <BotaoParar tarefa="tudo" />}
      <Button size="sm" variant="ghost" className="px-1.5 text-xs" onClick={() => setAberto(a => !a)} title="Andamento por sistema">{aberto ? "▲" : "▼"}</Button>
      {aberto && (
        <div className="absolute right-0 top-10 z-40 w-[min(720px,90vw)] rounded-xl border bg-card p-3 shadow-[0_12px_32px_rgba(43,46,43,.18)]">
          <div className="mb-2 flex items-center gap-2">
            <p className="font-semibold">Atualização por sistema</p>
            <span className="text-xs text-muted-foreground">rodam juntos; cada um aparece na Central assim que termina</span>
            <span className="ml-auto" />
            {ativos > 0 && <BotaoParar tarefa="tudo" rotulo="Parar tudo" />}
            <Button size="sm" variant="ghost" onClick={() => setAberto(false)}>Fechar</Button>
          </div>
          <PainelAtualizacao />
        </div>
      )}
    </div>
  )
}

/** Painel da rodada: uma linha por sistema, com estado, andamento e tempos. */
export function PainelAtualizacao() {
  const ex = useExecucoes()
  return (
    <div className="divide-y rounded-lg border">
      {SISTEMAS.map(f => {
        const e = ex[f]
        const p = e?.progresso
        const pct = p && p.total ? Math.round((p.feito / p.total) * 100) : 0
        return (
          <div key={f} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
            <span className="w-28 font-semibold">{e?.rotulo ?? f}</span>
            <span className="w-5">
              {e?.estado === "rodando" ? <Loader2 className="size-4 animate-spin text-[var(--selo-info-texto)]" />
                : e?.estado === "ok" ? <CheckCircle2 className="size-4 text-[var(--marca-verde-escuro)]" />
                  : e?.estado === "erro" ? <AlertTriangle className="size-4 text-destructive" />
                    : e?.estado === "fila" ? <Clock className="size-4 text-muted-foreground" />
                      : e?.estado === "ponte" ? <Clock className="size-4 text-[var(--selo-info-texto)]" />
                      : e?.estado === "interrompido" ? <CircleStop className="size-4 text-muted-foreground" />
                        : e?.estado === "pulado" ? <AlertTriangle className="size-4 text-[var(--selo-aviso-texto-forte)]" /> : null}
            </span>
            <div className="min-w-48 flex-1">
              {e?.estado === "rodando" && p ? (
                <div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-[var(--marca-verde-escuro)] transition-all" style={{ width: `${pct}%` }} /></div>
                  <p className="mt-0.5 truncate text-2xs text-muted-foreground">{p.feito}/{p.total} {p.texto}</p>
                </div>
              ) : e?.alertas?.length ? (
                <p className="truncate text-2xs text-[var(--selo-perigo-texto)]" title={e.alertas.join("\n")}>{e.alertas[0]}{e.alertas.length > 1 && ` (+${e.alertas.length - 1})`}</p>
              ) : null}
            </div>
            <EstadoExecucao tarefa={f} />
            <BotaoAtualizar tarefa={f} compacto titulo={`Atualizar só ${e?.rotulo ?? f} (o serviço inteiro dele)`} />
            {f === "sap" && <PartesSap />}
          </div>
        )
      })}
    </div>
  )
}

/** As partes do SAP, para não rodar tudo (que leva uns 15 min): cada uma lê só o que diz e mantém o resto. */
const PARTES_SAP = [
  { tarefa: "sap", rotulo: "SAP completo", titulo: "Tudo: carteira dos PEPs, RCs (ME5A + ME53N) e contratos" },
  { tarefa: "sap-rcs", rotulo: "RCs em liberação", titulo: "Só confere na ME53N se as RCs já catalogadas que estão em liberação foram liberadas" },
  { tarefa: "sap-contratos", rotulo: "Contratos", titulo: "Só a situação dos contratos: pedidos na ME2N, RCs e o texto de cada uma" },
  { tarefa: "sap-budget", rotulo: "Budget dos projetos", titulo: "Só o financeiro dos projetos: orçamento, real e compromisso dos PEPs (S_ALR)" },
  { tarefa: "sap-pedidos", rotulo: "Situação de todos os pedidos", titulo: "Confere no SAP (ME2N completa, uma consulta para todos) os pedidos dos projetos em aberto ou ainda não conferidos (concluídos e cancelados não; os de contrato vêm da ME2N)" },
] as const

export function PartesSap() {
  return (
    <div className="flex w-full flex-wrap items-center gap-2 pt-1 md:pl-[8.5rem]">
      {PARTES_SAP.map(p => (
        <span key={p.tarefa} className="inline-flex items-center gap-1.5">
          <BotaoAtualizar tarefa={p.tarefa} rotulo={p.rotulo} compacto titulo={p.titulo} variante={p.tarefa === "sap" ? "default" : "outline"} />
          {p.tarefa !== "sap" && <EstadoExecucao tarefa={p.tarefa} curto />}
        </span>
      ))}
    </div>
  )
}

export function EstadoExecucao({ tarefa, curto }: { tarefa: string; curto?: boolean }) {
  const ex = useExecucoes()[tarefa]
  const [verLog, setVerLog] = useState(false)
  if (!ex || ex.estado === "parado") {
    if (curto) return null
    return <span className="text-xs text-muted-foreground">{ex?.ultimaDuracaoMs ? `última levou ${DURACAO(ex.ultimaDuracaoMs)}` : "sem execução nesta sessão"}</span>
  }
  if (ex.estado === "ponte" && ex.ponte) {
    return <span className={cn(curto ? "text-2xs" : "text-xs font-semibold", "text-[var(--selo-info-texto)]")}>{textoPonte(ex.ponte)}</span>
  }
  if (curto) {
    return (
      <span className={cn("text-2xs", ex.estado === "erro" ? "text-destructive" : "text-muted-foreground")} title={ex.log?.slice(-600)}>
        {ex.estado === "fila" ? `na fila (${ex.posicao}º)` : ex.estado === "rodando" ? `conferindo, ${TEMPO(ex.inicio)}${ULTIMA(ex)}` : ex.estado === "ok" ? "conferida agora" : ex.estado === "interrompido" ? "interrompida" : ex.estado === "pulado" ? "pulada neste PC" : ex.motivo ? `${VELHA(ex.fim)}${ex.motivo}` : "falhou (passe o mouse)"}
      </span>
    )
  }
  const cor = { fila: "text-muted-foreground", rodando: "text-[var(--selo-info-texto)]", ok: "text-[var(--marca-verde-escuro)]", erro: "text-destructive", interrompido: "text-muted-foreground", pulado: "text-[var(--selo-aviso-texto-forte)]", parado: "", ponte: "text-[var(--selo-info-texto)]" }[ex.estado]
  return (
    <span className="text-xs">
      <span className={cn("font-semibold", cor)}>
        {ex.estado === "fila" ? `na fila (${ex.posicao}º), começa quando a atual terminar` : ex.estado === "rodando" ? `rodando há ${TEMPO(ex.inicio)}${ULTIMA(ex)}`
          : ex.estado === "ok" ? `ok em ${TEMPO(ex.inicio, ex.fim)}` : ex.estado === "interrompido" ? `interrompida por você após ${TEMPO(ex.inicio, ex.fim)} (ficou o dado anterior)`
            : ex.estado === "pulado" ? `pulada: ${ex.motivo ?? "falta pré-requisito neste PC"}` : ex.motivo ? `${VELHA(ex.fim)}${ex.motivo}` : `falhou${ULTIMA(ex)}`}
      </span>
      {ex.log && (
        <button type="button" className="ml-2 text-muted-foreground underline" onClick={() => setVerLog(v => !v)}>{verLog ? "ocultar log" : "log"}</button>
      )}
      {verLog && (
        <pre className="mt-1 max-h-64 max-w-[42rem] overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-2xs leading-snug">{ex.log}</pre>
      )}
    </span>
  )
}
