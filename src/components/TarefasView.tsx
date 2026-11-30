// TO DO vinculado aos projetos: lista e quadro, com criação rápida.

import { useMemo, useState } from "react"
import { Check, Columns3, List, Loader2, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { PRIORIDADES, STATUS_TAREFA, type LinkTarefa, type StatusTarefa, type Tarefa } from "@/lib/tipos"
import { hojeISO, tarefaAtrasada } from "@/lib/vinculos"
import { cn } from "@/lib/utils"
import { CampoData, CampoOpcao, CampoTexto, Pilula, Vazio } from "./comum"
import { ir } from "@/lib/rota"
import { linksDaTarefa, rotaRc } from "@/lib/links"
import { BotaoLixeira } from "./Lixeira"
import { LinkProjeto } from "./Links"
import { data } from "@/lib/format"
import { useLembrado } from "@/lib/lembrar"

const ORDEM_PRIORIDADE = { Alta: 0, Média: 1, Baixa: 2 } as const

/** Onde abrir o que a reunião citou: a RC no painel dela, a OS no Zeev, o documento no GreenDocs. */
function rotaDoLink(l: LinkTarefa): string {
  if (l.tipo === "zeev") return `/zeev/${l.id}`
  if (l.tipo === "doc") return /^\d+$/.test(l.id) ? `/documentos/${l.id}` : "/documentos"
  return rotaRc(l.id)
}

function ordenar(a: Tarefa, b: Tarefa) {
  if ((a.status === "Feito") !== (b.status === "Feito")) return a.status === "Feito" ? 1 : -1
  const pa = a.prazo ?? "9999", pb = b.prazo ?? "9999"
  if (pa !== pb) return pa < pb ? -1 : 1
  return (ORDEM_PRIORIDADE[a.prioridade ?? "Baixa"] ?? 3) - (ORDEM_PRIORIDADE[b.prioridade ?? "Baixa"] ?? 3)
}

export function NovaTarefa({ projetoId, className }: { projetoId?: string; className?: string }) {
  const { criar, projetos, pessoas } = useCentral(useShallow(s => ({ criar: s.criar, projetos: s.projetos, pessoas: s.pessoas })))
  const [titulo, setTitulo] = useState("")
  // responsável (29/11/2026): vazio = você; outra pessoa = tarefa delegada, aparece na Hoje com Cobrar
  const [responsavel, setResponsavel] = useState("")
  const [proj, setProj] = useState(projetoId ?? "")
  const [prazo, setPrazo] = useState("")
  const [enviando, setEnviando] = useState(false)
  async function enviar() {
    const t = titulo.trim()
    if (!t || enviando) return
    setEnviando(true)
    try {
      const criada = await criar("tarefas", {
        titulo: t, status: "A fazer", origem: "manual",
        projetoId: proj || undefined, prazo: prazo || undefined, responsavel: responsavel || undefined,
      })
      // se não gravou (o aviso de erro já saiu), o texto fica para tentar de novo
      if (criada) { setTitulo(""); setPrazo(""); setResponsavel("") }
    } finally { setEnviando(false) }
  }
  return (
    <form className={cn("flex flex-wrap gap-2", className)} onSubmit={e => { e.preventDefault(); enviar() }}>
      <input
        className="h-8 min-w-60 flex-1 rounded-md border bg-card px-2 text-sm"
        placeholder="Nova tarefa e Enter"
        value={titulo}
        onChange={e => setTitulo(e.target.value)}
      />
      {!projetoId && (
        <select aria-label="Projeto da tarefa" className="h-8 max-w-64 rounded-md border bg-card px-2 text-sm" value={proj} onChange={e => setProj(e.target.value)}>
          <option value="">Sem projeto</option>
          {projetos.filter(p => !p.arquivado).sort((a, b) => a.nome.localeCompare(b.nome)).map(p => (
            <option key={p.id} value={p.id}>{p.nome}</option>
          ))}
        </select>
      )}
      <select aria-label="Responsável da tarefa" className="h-8 max-w-52 rounded-md border bg-card px-2 text-sm" value={responsavel} onChange={e => setResponsavel(e.target.value)} title="Vazio = você. Outra pessoa: a tarefa aparece na Hoje com ela, e com Cobrar">
        <option value="">Eu</option>
        {pessoas.map(p => p.nome).sort((a, b) => a.localeCompare(b, "pt-BR")).map(n => <option key={n} value={n}>{n}</option>)}
      </select>
      <input aria-label="Prazo da tarefa" type="date" className="h-8 rounded-md border bg-card px-2 text-sm" value={prazo} onChange={e => setPrazo(e.target.value)} />
      <Button type="submit" size="sm" disabled={enviando}>{enviando ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}{enviando ? "Gravando" : "Adicionar"}</Button>
    </form>
  )
}

export function ListaTarefas({ tarefas, mostrarProjeto = true, vazio = "Nenhuma tarefa." }: {
  tarefas: Tarefa[]
  mostrarProjeto?: boolean
  vazio?: string
}) {
  const { salvar, remover, projetos, snaps, pessoas } = useCentral(useShallow(s => ({ salvar: s.salvar, remover: s.remover, projetos: s.projetos, snaps: s.snaps, pessoas: s.pessoas })))
  const nomeProjeto = (id?: string) => projetos.find(p => p.id === id)?.nome
  const nomesPessoas = pessoas.map(p => p.nome).sort((a, b) => a.localeCompare(b, "pt-BR"))
  if (!tarefas.length) return <Vazio>{vazio}</Vazio>
  return (
    <ul className="cp-cascata divide-y rounded-xl border bg-card">
      {[...tarefas].sort(ordenar).map(t => {
        const feito = t.status === "Feito"
        const atrasada = tarefaAtrasada(t)
        return (
          <li key={t.id} className={cn("group flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2 py-1.5", feito && "opacity-60")}>
            <button
              type="button"
              title={feito ? "Reabrir" : "Concluir"}
              onClick={() => salvar("tarefas", { ...t, status: feito ? "A fazer" : "Feito", concluidaEm: feito ? undefined : hojeISO() })}
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full border-2 transition-colors",
                feito ? "border-primary bg-primary text-white" : "border-[var(--neutral-300)] hover:border-primary",
              )}
            >
              {feito && <Check className="size-3" strokeWidth={3} />}
            </button>
            <CampoTexto
              valor={t.titulo}
              aoSalvar={v => salvar("tarefas", { ...t, titulo: v })}
              className={cn("min-w-0 flex-[1_1_16rem]", feito && "line-through")}
            />
            {t.origem === "sugerida" && <span className="rounded bg-accent px-1.5 text-2xs font-bold uppercase text-accent-foreground">sugerida</span>}
            {t.notaId && (
              <button type="button" title="Abrir a ata de onde veio" className="rounded bg-[#E3F2E8] px-1.5 text-2xs font-bold uppercase text-[#1E5E36] hover:underline" onClick={() => ir(`/reunioes/${t.notaId}`)}>ata</button>
            )}
            {linksDaTarefa(t, snaps).map(l => (
              <button key={`${l.tipo}${l.id}`} type="button" title="Abrir o que esta tarefa cita" className="rounded border px-1.5 text-2xs font-semibold text-[#1D4ED8] hover:bg-secondary"
                onClick={() => ir(rotaDoLink(l))}>{l.rotulo}</button>
            ))}
            {mostrarProjeto && t.projetoId && (
              <button type="button" className="max-w-48 truncate text-xs font-semibold text-[var(--marca-verde-escuro)] hover:underline" title={nomeProjeto(t.projetoId) ?? "projeto removido"} onClick={() => ir(`/projeto/${t.projetoId}`)}>
                {nomeProjeto(t.projetoId) ?? "projeto removido"}
              </button>
            )}
            <CampoOpcao className="w-24 text-xs" valor={t.prioridade} opcoes={PRIORIDADES} vazio="prioridade" aoSalvar={v => salvar("tarefas", { ...t, prioridade: v })} />
            {/* responsável (29/11/2026): vazio = você; outra pessoa = delegada (Hoje mostra com ela, com Cobrar) */}
            <CampoOpcao className="w-36 text-xs" valor={t.responsavel} opcoes={t.responsavel && !nomesPessoas.includes(t.responsavel) ? [t.responsavel, ...nomesPessoas] : nomesPessoas} vazio="eu" aoSalvar={v => salvar("tarefas", { ...t, responsavel: v })} />
            <CampoOpcao className="w-28 text-xs" valor={t.status} opcoes={STATUS_TAREFA} aoSalvar={v => salvar("tarefas", { ...t, status: v ?? "A fazer" })} />
            <CampoData className={cn("w-32 text-xs", atrasada && "font-bold text-destructive")} valor={t.prazo} aoSalvar={v => salvar("tarefas", { ...t, prazo: v })} />
            <button type="button" title="Excluir" className="rounded p-1 text-muted-foreground opacity-0 hover:bg-secondary group-hover:opacity-100 focus:opacity-100 group-focus-within:opacity-100" onClick={() => remover("tarefas", t.id)}>
              <Trash2 className="size-4" />
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export function TarefasView() {
  const { tarefas, projetos, salvar } = useCentral(useShallow(s => ({ tarefas: s.tarefas, projetos: s.projetos, salvar: s.salvar })))
  // modo e filtros ficam lembrados entre uma visita e outra (antes voltavam ao padrão a cada troca de aba)
  const [modo, setModo] = useLembrado<"lista" | "quadro">("tarefas-modo", "lista")
  const [projetoId, setProjetoId] = useLembrado("tarefas-projeto", "")
  const [verFeitas, setVerFeitas] = useLembrado("tarefas-feitas", false)

  const visiveis = useMemo(
    () => tarefas
      .filter(t => !t.descartada)
      .filter(t => verFeitas || t.status !== "Feito")
      .filter(t => !projetoId || (projetoId === "_sem" ? !t.projetoId : t.projetoId === projetoId)),
    [tarefas, projetoId, verFeitas],
  )
  const atrasadas = visiveis.filter(t => tarefaAtrasada(t)).length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-full border bg-card p-0.5">
          {([["lista", "Lista", List], ["quadro", "Quadro", Columns3]] as const).map(([id, rotulo, Icone]) => (
            <button key={id} type="button" onClick={() => setModo(id)}
              className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold", modo === id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent")}>
              <Icone className="size-4" />{rotulo}
            </button>
          ))}
        </div>
        <select aria-label="Filtrar por projeto" className="h-8 rounded-md border bg-card px-2 text-sm" value={projetoId} onChange={e => setProjetoId(e.target.value)}>
          <option value="">Todos os projetos</option>
          <option value="_sem">Sem projeto</option>
          {projetos.filter(p => !p.arquivado).sort((a, b) => a.nome.localeCompare(b.nome)).map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
        </select>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={verFeitas} onChange={e => setVerFeitas(e.target.checked)} /> mostrar feitas
        </label>
        <BotaoLixeira<Tarefa> colecao="tarefas" nome="tarefas" rotulo={t => t.titulo} detalhe={t => projetos.find(p => p.id === t.projetoId)?.nome} className="ml-auto" />
        <p className="text-sm text-muted-foreground">
          {visiveis.filter(t => t.status !== "Feito").length} abertas
          {atrasadas > 0 && <span className="ml-1 font-bold text-destructive">· {atrasadas} atrasadas</span>}
        </p>
      </div>
      <NovaTarefa projetoId={projetoId && projetoId !== "_sem" ? projetoId : undefined} />
      {modo === "lista" ? (
        <ListaTarefas tarefas={visiveis} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {STATUS_TAREFA.filter(s => verFeitas || s !== "Feito").map(s => (
            <ColunaTarefas key={s} status={s} tarefas={visiveis.filter(t => t.status === s)} mover={t => salvar("tarefas", { ...t, status: s, concluidaEm: s === "Feito" ? hojeISO() : undefined })} />
          ))}
        </div>
      )}
    </div>
  )
}

function ColunaTarefas({ status, tarefas, mover }: { status: StatusTarefa; tarefas: Tarefa[]; mover: (t: Tarefa) => void }) {
  const { projetos, salvar } = useCentral(useShallow(s => ({ projetos: s.projetos, salvar: s.salvar })))
  const [sobre, setSobre] = useState(false)
  return (
    <div
      onDragOver={e => { e.preventDefault(); setSobre(true) }}
      onDragLeave={() => setSobre(false)}
      onDrop={e => {
        e.preventDefault()
        setSobre(false)
        const id = e.dataTransfer.getData("text/plain")
        const t = useCentral.getState().tarefas.find(x => x.id === id)
        if (t && t.status !== status) mover(t)
      }}
      className={cn("rounded-xl border bg-muted/60 p-2", sobre && "border-primary bg-accent")}
    >
      <p className="mb-2 flex items-center px-1"><Pilula texto={status} /><span className="ml-auto text-xs text-muted-foreground">{tarefas.length}</span></p>
      <div className="cp-cascata space-y-2">
        {[...tarefas].sort(ordenar).map(t => (
          <div key={t.id} draggable onDragStart={e => e.dataTransfer.setData("text/plain", t.id)}
            className="cursor-grab rounded-lg border bg-card p-2 text-sm shadow-[0_1px_2px_rgba(43,46,43,.06)]">
            <p className="font-semibold">{t.titulo}</p>
            {/* mover pelo teclado (o arrastar não serve a quem navega sem mouse) */}
            <CampoOpcao className="mt-1 w-full text-xs" valor={t.status} opcoes={STATUS_TAREFA} aoSalvar={v => salvar("tarefas", { ...t, status: v ?? "A fazer", concluidaEm: v === "Feito" ? hojeISO() : undefined })} />
            <p className="mt-1 flex gap-2 text-xs text-muted-foreground">
              {t.projetoId && projetos.some(p => p.id === t.projetoId) && <LinkProjeto id={t.projetoId} className="truncate text-[var(--marca-verde-escuro)]" />}
              {t.prazo && <span className={cn("ml-auto whitespace-nowrap", tarefaAtrasada(t) && "font-bold text-destructive")}>{data(t.prazo)}</span>}
            </p>
          </div>
        ))}
      </div>
    </div>
  )
}
