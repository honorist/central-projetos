// Tarefas ligadas aos projetos: lista em grupos e quadro, com detalhe e subtarefas (refeito em 05/12/2026
// no desenho do app de tarefas que o usuário já usava; o grupo que lá era categoria aqui é o projeto).

import { useMemo, useState, type ReactNode } from "react"
import { ArrowRight, Check, ChevronDown, Clock, Columns3, List, ListChecks, Loader2, Plus, RotateCcw, Search, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { PRIORIDADES, STATUS_TAREFA, type LinkTarefa, type StatusTarefa, type Subtarefa, type Tarefa } from "@/lib/tipos"
import { hojeISO, tarefaAtrasada } from "@/lib/vinculos"
import { agruparTarefas, comStatus, filtrarTarefas, iniciais, ordenarTarefas, progressoSubtarefas, proximoPasso, type ModoGrupo } from "@/lib/tarefasQuadro"
import { cn } from "@/lib/utils"
import { CampoData, CampoOpcao, CampoTexto, Pilula, Vazio } from "./comum"
import { ir } from "@/lib/rota"
import { linksDaTarefa, rotaRc } from "@/lib/links"
import { BotaoLixeira } from "./Lixeira"
import { PainelLateral, SecaoPainel } from "./PainelLateral"
import { data } from "@/lib/format"
import { useLembrado } from "@/lib/lembrar"

/** Onde abrir o que a reunião citou: a RC no painel dela, a OS no Zeev, o documento no GreenDocs. */
function rotaDoLink(l: LinkTarefa): string {
  if (l.tipo === "zeev") return `/zeev/${l.id}`
  if (l.tipo === "doc") return /^\d+$/.test(l.id) ? `/documentos/${l.id}` : "/documentos"
  return rotaRc(l.id)
}

const COR_PRIORIDADE = { Alta: "bg-destructive", Média: "bg-[var(--status-warning)]", Baixa: "bg-[var(--neutral-300)]" } as const
const selectBase = "h-8 rounded-md border bg-card px-2 text-sm"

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

/** Anel de concluir: um toque conclui, outro reabre. */
function Anel({ feito, aoClicar, titulo, pequeno }: { feito: boolean; aoClicar: () => void; titulo: string; pequeno?: boolean }) {
  return (
    <button type="button" title={feito ? "Reabrir" : "Concluir"} aria-label={`${feito ? "Reabrir" : "Concluir"}: ${titulo}`} aria-pressed={feito} onClick={aoClicar}
      className={cn("grid shrink-0 place-items-center rounded-full border-2 transition-colors", pequeno ? "size-4" : "size-5",
        feito ? "border-primary bg-primary text-white" : "border-[var(--neutral-300)] hover:border-primary")}>
      {feito && <Check className={pequeno ? "size-2.5" : "size-3"} strokeWidth={3} />}
    </button>
  )
}

/** A linha de selos da tarefa: prioridade, prazo, passos, de onde veio, projeto. */
function SelosTarefa({ t, mostrarProjeto, semSituacao }: { t: Tarefa; mostrarProjeto: boolean; semSituacao?: boolean }) {
  const { projetos, snaps } = useCentral(useShallow(s => ({ projetos: s.projetos, snaps: s.snaps })))
  const projeto = t.projetoId ? projetos.find(p => p.id === t.projetoId) : undefined
  const passos = progressoSubtarefas(t.subtarefas)
  const atrasada = tarefaAtrasada(t)
  return (
    <>
      {t.prioridade && <span className="inline-flex items-center gap-1"><span className={cn("size-2 rounded-full", COR_PRIORIDADE[t.prioridade])} />{t.prioridade}</span>}
      {t.prazo && <span className={cn("inline-flex items-center gap-1 whitespace-nowrap", atrasada && "font-bold text-destructive")}><Clock className="size-3" />{atrasada ? "Atrasada, " : ""}{data(t.prazo)}</span>}
      {passos && <span className="inline-flex items-center gap-1" title="Passos feitos"><ListChecks className="size-3" />{passos.feitas}/{passos.total}</span>}
      {!semSituacao && t.status !== "A fazer" && t.status !== "Feito" && <Pilula texto={t.status} className="py-0 text-2xs" />}
      {t.origem === "sugerida" && <span className="rounded bg-accent px-1.5 text-2xs font-bold uppercase text-accent-foreground">sugerida</span>}
      {t.notaId && (
        <button type="button" title="Abrir a ata de onde veio" className="rounded bg-[#E3F2E8] px-1.5 text-2xs font-bold uppercase text-[#1E5E36] hover:underline" onClick={e => { e.stopPropagation(); ir(`/reunioes/${t.notaId}`) }}>ata</button>
      )}
      {linksDaTarefa(t, snaps).map(l => (
        <button key={`${l.tipo}${l.id}`} type="button" title="Abrir o que esta tarefa cita" className="rounded border px-1.5 text-2xs font-semibold text-[#1D4ED8] hover:bg-secondary"
          onClick={e => { e.stopPropagation(); ir(rotaDoLink(l)) }}>{l.rotulo}</button>
      ))}
      {mostrarProjeto && t.projetoId && (
        <button type="button" className="max-w-56 truncate font-semibold text-[var(--marca-verde-escuro)] hover:underline" title="Abrir o projeto" onClick={e => { e.stopPropagation(); ir(`/projeto/${t.projetoId}`) }}>
          {projeto?.nome ?? "projeto removido"}
        </button>
      )}
    </>
  )
}

function Bolinha({ nome }: { nome?: string }) {
  if (!nome) return null
  return <span title={`Com ${nome}`} className="grid size-6 shrink-0 place-items-center rounded-full bg-secondary text-2xs font-bold text-secondary-foreground">{iniciais(nome)}</span>
}

function LinhaTarefa({ t, mostrarProjeto, abrir }: { t: Tarefa; mostrarProjeto: boolean; abrir: () => void }) {
  const salvar = useCentral(s => s.salvar)
  const feito = t.status === "Feito"
  return (
    <li className={cn("flex items-start gap-2.5 px-3 py-2", feito && "opacity-60")}>
      <span className="pt-0.5"><Anel feito={feito} titulo={t.titulo} aoClicar={() => salvar("tarefas", comStatus(t, feito ? "A fazer" : "Feito", hojeISO()))} /></span>
      <div className="min-w-0 flex-1">
        <button type="button" onClick={abrir} title="Abrir a tarefa" className={cn("block w-full truncate text-left text-sm font-semibold hover:underline", feito && "line-through")}>{t.titulo}</button>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground"><SelosTarefa t={t} mostrarProjeto={mostrarProjeto} /></div>
      </div>
      <Bolinha nome={t.responsavel} />
    </li>
  )
}

/**
 * Lista de tarefas. Com `agrupar`, em grupos que recolhem (por prazo ou por projeto); sem, corrida.
 * O clique no título abre o detalhe, onde ficam a edição e as subtarefas.
 */
export function ListaTarefas({ tarefas, mostrarProjeto = true, vazio = "Nenhuma tarefa.", agrupar }: {
  tarefas: Tarefa[]
  mostrarProjeto?: boolean
  vazio?: ReactNode
  agrupar?: ModoGrupo
}) {
  const projetos = useCentral(s => s.projetos)
  const [abertaId, setAbertaId] = useState<string | null>(null)
  const [fechados, setFechados] = useLembrado<string[]>("tarefas-grupos-fechados", [])
  const grupos = useMemo(
    () => agrupar ? agruparTarefas([...tarefas], agrupar, hojeISO(), id => projetos.find(p => p.id === id)?.nome) : [{ id: "_", rotulo: "", tarefas: [...tarefas].sort(ordenarTarefas) }],
    [tarefas, agrupar, projetos],
  )
  if (!tarefas.length) return <Vazio>{vazio}</Vazio>
  return (
    <div className="space-y-3">
      {grupos.map(g => {
        const chave = `${agrupar}:${g.id}`
        const fechado = !!agrupar && fechados.includes(chave)
        return (
          <section key={g.id}>
            {agrupar && (
              <h3 className="mb-1 flex items-center gap-2 px-1">
                <button type="button" aria-expanded={!fechado} onClick={() => setFechados(fechado ? fechados.filter(x => x !== chave) : [...fechados, chave])}
                  className={cn("flex items-center gap-1 text-sm font-bold hover:underline", g.id === "atrasadas" && "text-destructive")}>
                  <ChevronDown className={cn("size-4 transition-transform", fechado && "-rotate-90")} />{g.rotulo}
                </button>
                <span className="text-xs text-muted-foreground">{g.tarefas.length}</span>
              </h3>
            )}
            {!fechado && (
              <ul className="cp-cascata divide-y rounded-xl border bg-card">
                {g.tarefas.map(t => <LinhaTarefa key={t.id} t={t} mostrarProjeto={mostrarProjeto && agrupar !== "projeto"} abrir={() => setAbertaId(t.id)} />)}
              </ul>
            )}
          </section>
        )
      })}
      {abertaId && <DetalheTarefa id={abertaId} onFechar={() => setAbertaId(null)} />}
    </div>
  )
}

// --- Detalhe -----------------------------------------------------------------

function Campo({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return <label className="grid grid-cols-[7rem_1fr] items-center gap-2"><span className="text-xs font-semibold text-muted-foreground">{rotulo}</span><span className="min-w-0">{children}</span></label>
}

/** Painel da tarefa: tudo o que antes se editava na linha, mais as notas e os passos. */
export function DetalheTarefa({ id, onFechar }: { id: string; onFechar: () => void }) {
  const { tarefa, projetos, pessoas, salvar, remover } = useCentral(useShallow(s => ({ tarefa: s.tarefas.find(x => x.id === id), projetos: s.projetos, pessoas: s.pessoas, salvar: s.salvar, remover: s.remover })))
  const [novoPasso, setNovoPasso] = useState("")
  if (!tarefa) return null
  const t = tarefa
  const nomes = pessoas.map(p => p.nome).sort((a, b) => a.localeCompare(b, "pt-BR"))
  const passos = t.subtarefas ?? []
  const gravarPassos = (lista: Subtarefa[]) => salvar("tarefas", { ...t, subtarefas: lista.length ? lista : undefined })
  const passo = proximoPasso(t.status)
  function adicionarPasso() {
    const titulo = novoPasso.trim()
    if (!titulo) return
    gravarPassos([...passos, { id: crypto.randomUUID().slice(0, 8), titulo, feito: false }])
    setNovoPasso("")
  }
  return (
    <PainelLateral
      titulo={<span className={cn(t.status === "Feito" && "line-through")}>{t.titulo}</span>}
      subtitulo={<>Tarefa {t.origem === "ata" ? "de ata" : t.origem === "sugerida" ? "sugerida" : "criada à mão"}{t.concluidaEm ? `, concluída em ${data(t.concluidaEm)}` : ""}</>}
      acoes={<Button size="sm" onClick={() => salvar("tarefas", comStatus(t, passo.status, hojeISO()))}>{passo.status === "A fazer" ? <RotateCcw className="size-4" /> : passo.status === "Feito" ? <Check className="size-4" /> : <ArrowRight className="size-4" />}{passo.verbo}</Button>}
      onFechar={onFechar}
    >
      <div className="space-y-2">
        <Campo rotulo="Título"><CampoTexto valor={t.titulo} aoSalvar={v => v.trim() && salvar("tarefas", { ...t, titulo: v.trim() })} /></Campo>
        <Campo rotulo="Projeto">
          <select aria-label="Projeto da tarefa" className={cn(selectBase, "w-full")} value={t.projetoId ?? ""} onChange={e => salvar("tarefas", { ...t, projetoId: e.target.value || undefined })}>
            <option value="">Sem projeto</option>
            {t.projetoId && !projetos.some(p => p.id === t.projetoId) && <option value={t.projetoId}>projeto removido</option>}
            {projetos.filter(p => !p.arquivado || p.id === t.projetoId).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Situação"><CampoOpcao valor={t.status} opcoes={STATUS_TAREFA} aoSalvar={v => salvar("tarefas", comStatus(t, v ?? "A fazer", hojeISO()))} /></Campo>
        <Campo rotulo="Prioridade"><CampoOpcao valor={t.prioridade} opcoes={PRIORIDADES} vazio="sem prioridade" aoSalvar={v => salvar("tarefas", { ...t, prioridade: v })} /></Campo>
        <Campo rotulo="Responsável"><CampoOpcao valor={t.responsavel} opcoes={t.responsavel && !nomes.includes(t.responsavel) ? [t.responsavel, ...nomes] : nomes} vazio="eu" aoSalvar={v => salvar("tarefas", { ...t, responsavel: v })} /></Campo>
        <Campo rotulo="Prazo"><CampoData className={cn(tarefaAtrasada(t) && "font-bold text-destructive")} valor={t.prazo} aoSalvar={v => salvar("tarefas", { ...t, prazo: v })} /></Campo>
      </div>

      <SecaoPainel titulo={`Passos${passos.length ? ` (${passos.filter(s => s.feito).length}/${passos.length})` : ""}`}>
        <ul className="space-y-1">
          {passos.map(s => (
            <li key={s.id} className="group flex items-center gap-2">
              <Anel pequeno feito={s.feito} titulo={s.titulo} aoClicar={() => gravarPassos(passos.map(x => x.id === s.id ? { ...x, feito: !x.feito } : x))} />
              <CampoTexto className={cn("flex-1", s.feito && "text-muted-foreground line-through")} valor={s.titulo} aoSalvar={v => v.trim() && gravarPassos(passos.map(x => x.id === s.id ? { ...x, titulo: v.trim() } : x))} />
              <button type="button" title="Tirar este passo" aria-label={`Tirar o passo ${s.titulo}`} className="rounded p-1 text-muted-foreground opacity-0 hover:bg-secondary focus:opacity-100 group-hover:opacity-100" onClick={() => gravarPassos(passos.filter(x => x.id !== s.id))}><X className="size-3.5" /></button>
            </li>
          ))}
        </ul>
        <form className="mt-2 flex gap-2" onSubmit={e => { e.preventDefault(); adicionarPasso() }}>
          <input aria-label="Novo passo" className="h-8 min-w-0 flex-1 rounded-md border bg-card px-2 text-sm" placeholder="Novo passo e Enter" value={novoPasso} onChange={e => setNovoPasso(e.target.value)} />
          <Button type="submit" size="sm" variant="outline"><Plus className="size-4" />Adicionar</Button>
        </form>
      </SecaoPainel>

      <SecaoPainel titulo="Notas">
        <CampoTexto multilinha valor={t.notas} placeholder="Anotações da tarefa" aoSalvar={v => salvar("tarefas", { ...t, notas: v || undefined })} />
      </SecaoPainel>

      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        {t.projetoId && projetos.some(p => p.id === t.projetoId) && <Button size="sm" variant="outline" onClick={() => { onFechar(); ir(`/projeto/${t.projetoId}`) }}>Abrir o projeto</Button>}
        <Button size="sm" variant="ghost" className="ml-auto text-destructive" title="Vai para a lixeira das tarefas" onClick={() => { remover("tarefas", t.id); onFechar() }}><Trash2 className="size-4" />Excluir</Button>
      </div>
    </PainelLateral>
  )
}

// --- Quadro ------------------------------------------------------------------

function ColunaTarefas({ status, tarefas, mostrarProjeto, fechada, alternar, abrir }: {
  status: StatusTarefa; tarefas: Tarefa[]; mostrarProjeto: boolean; fechada: boolean; alternar: () => void; abrir: (id: string) => void
}) {
  const salvar = useCentral(s => s.salvar)
  const [sobre, setSobre] = useState(false)
  return (
    <div
      onDragOver={e => { e.preventDefault(); setSobre(true) }}
      onDragLeave={() => setSobre(false)}
      onDrop={e => {
        e.preventDefault()
        setSobre(false)
        const t = useCentral.getState().tarefas.find(x => x.id === e.dataTransfer.getData("text/plain"))
        if (t && t.status !== status) salvar("tarefas", comStatus(t, status, hojeISO()))
      }}
      className={cn("rounded-xl border bg-muted/60 p-2", sobre && "border-primary bg-accent", fechada ? "md:w-14 md:flex-none" : "min-w-0 md:flex-1")}
    >
      <button type="button" aria-expanded={!fechada} title={fechada ? "Abrir a coluna" : "Recolher a coluna"} onClick={alternar}
        className={cn("flex w-full items-center gap-2 px-1", fechada ? "md:flex-col" : "mb-2")}>
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", fechada && "-rotate-90")} />
        <Pilula texto={status} className={cn(fechada && "md:[writing-mode:vertical-rl] md:px-0.5 md:py-2")} />
        <span className={cn("text-xs text-muted-foreground", !fechada && "ml-auto")}>{tarefas.length}</span>
      </button>
      {!fechada && (
        <div className="cp-cascata space-y-2">
          {tarefas.map(t => {
            const passo = proximoPasso(t.status)
            return (
              <div key={t.id} draggable onDragStart={e => e.dataTransfer.setData("text/plain", t.id)}
                className={cn("cursor-grab rounded-lg border bg-card p-2.5 shadow-[0_1px_2px_rgba(43,46,43,.06)]", t.status === "Feito" && "opacity-70")}>
                <button type="button" onClick={() => abrir(t.id)} title="Abrir a tarefa" className={cn("block w-full text-left text-sm font-semibold hover:underline", t.status === "Feito" && "line-through")}>{t.titulo}</button>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground"><SelosTarefa t={t} mostrarProjeto={mostrarProjeto} semSituacao /></div>
                <div className="mt-2 flex items-center gap-2">
                  <Bolinha nome={t.responsavel} />
                  {/* o próximo passo num toque: o arrastar não serve a quem navega sem mouse nem ao celular */}
                  <button type="button" aria-label={`${passo.verbo}: ${t.titulo}`} onClick={() => salvar("tarefas", comStatus(t, passo.status, hojeISO()))}
                    className="ml-auto inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold text-muted-foreground hover:border-primary hover:text-foreground">
                    {passo.status === "A fazer" ? <RotateCcw className="size-3" /> : passo.status === "Feito" ? <Check className="size-3" /> : <ArrowRight className="size-3" />}{passo.verbo}
                  </button>
                </div>
              </div>
            )
          })}
          {!tarefas.length && <p className="px-1 py-3 text-center text-xs text-muted-foreground">Solte uma tarefa aqui</p>}
        </div>
      )}
    </div>
  )
}

/** Quadro por situação: arrastar entre colunas ou usar o botão do cartão; a coluna recolhe. */
export function QuadroTarefas({ tarefas, mostrarProjeto = true, vazio }: { tarefas: Tarefa[]; mostrarProjeto?: boolean; vazio?: ReactNode }) {
  const [abertaId, setAbertaId] = useState<string | null>(null)
  const [fechadas, setFechadas] = useLembrado<string[]>("tarefas-colunas-fechadas", [])
  if (!tarefas.length && vazio) return <Vazio>{vazio}</Vazio>
  return (
    <>
      <div className="flex flex-col gap-3 md:flex-row md:items-start">
        {STATUS_TAREFA.map(s => (
          <ColunaTarefas key={s} status={s} mostrarProjeto={mostrarProjeto} abrir={setAbertaId}
            tarefas={tarefas.filter(t => t.status === s).sort(ordenarTarefas)}
            fechada={fechadas.includes(s)} alternar={() => setFechadas(fechadas.includes(s) ? fechadas.filter(x => x !== s) : [...fechadas, s])} />
        ))}
      </div>
      {abertaId && <DetalheTarefa id={abertaId} onFechar={() => setAbertaId(null)} />}
    </>
  )
}

// --- Tela --------------------------------------------------------------------

/**
 * Tarefas com busca, filtros, lista em grupos e quadro. Com `projetoId` é a aba do projeto: some o
 * filtro de projeto, a tarefa nova já nasce no projeto e a lista agrupa só por prazo.
 */
export function PainelTarefas({ projetoId }: { projetoId?: string }) {
  const { tarefas, projetos, pessoas } = useCentral(useShallow(s => ({ tarefas: s.tarefas, projetos: s.projetos, pessoas: s.pessoas })))
  const noProjeto = !!projetoId
  // modo e filtros ficam lembrados entre uma visita e outra; a aba do projeto tem os seus
  const pre = noProjeto ? "projeto-tarefas" : "tarefas"
  const [modo, setModo] = useLembrado<"lista" | "quadro">(`${pre}-modo`, "lista")
  const [grupo, setGrupo] = useLembrado<ModoGrupo>("tarefas-grupo", "prazo")
  const [filtroProjeto, setFiltroProjeto] = useLembrado("tarefas-projeto", "")
  const [verFeitas, setVerFeitas] = useLembrado(noProjeto ? "projeto-tarefas-concluidas" : "tarefas-feitas", false)
  const [prioridade, setPrioridade] = useLembrado(`${pre}-prioridade`, "")
  const [responsavel, setResponsavel] = useLembrado(`${pre}-responsavel`, "")
  const [busca, setBusca] = useState("")

  const doEscopo = useMemo(() => tarefas.filter(t => !t.descartada && (!projetoId || t.projetoId === projetoId)), [tarefas, projetoId])
  const visiveis = useMemo(
    () => filtrarTarefas(doEscopo, { busca, projetoId: noProjeto ? undefined : filtroProjeto, prioridade, responsavel, verFeitas }),
    [doEscopo, busca, noProjeto, filtroProjeto, prioridade, responsavel, verFeitas],
  )
  // no quadro, com as feitas escondidas, a coluna Feito mostra só as concluídas hoje (o que acabou de sair da mão)
  const noQuadro = useMemo(
    () => verFeitas ? visiveis : filtrarTarefas(doEscopo, { busca, projetoId: noProjeto ? undefined : filtroProjeto, prioridade, responsavel, verFeitas: true })
      .filter(t => t.status !== "Feito" || t.concluidaEm === hojeISO()),
    [verFeitas, visiveis, doEscopo, busca, noProjeto, filtroProjeto, prioridade, responsavel],
  )
  const abertas = visiveis.filter(t => t.status !== "Feito").length
  const atrasadas = visiveis.filter(t => tarefaAtrasada(t)).length
  const feitas = doEscopo.filter(t => t.status === "Feito").length
  const comFiltro = !!(busca.trim() || prioridade || responsavel || (!noProjeto && filtroProjeto))
  const limpar = () => { setBusca(""); setPrioridade(""); setResponsavel(""); if (!noProjeto) setFiltroProjeto("") }
  const responsaveis = [...new Set([...pessoas.map(p => p.nome), ...doEscopo.map(t => t.responsavel).filter((x): x is string => !!x)])].sort((a, b) => a.localeCompare(b, "pt-BR"))
  const vazio = comFiltro
    ? <>Nenhuma tarefa com esses filtros. <button type="button" className="font-semibold underline" onClick={limpar}>Limpar filtros</button></>
    : feitas && !verFeitas ? "Nada pendente; as feitas estão escondidas." : noProjeto ? "Nenhuma tarefa neste projeto." : "Nenhuma tarefa."

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-full border bg-card p-0.5">
          {([["lista", "Lista", List], ["quadro", "Quadro", Columns3]] as const).map(([id, rotulo, Icone]) => (
            <button key={id} type="button" aria-pressed={modo === id} onClick={() => setModo(id)}
              className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold", modo === id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent")}>
              <Icone className="size-4" />{rotulo}
            </button>
          ))}
        </div>
        <label className="relative min-w-44 flex-1 sm:max-w-72">
          <Search className="pointer-events-none absolute left-2 top-2 size-4 text-muted-foreground" />
          <input type="search" aria-label="Buscar tarefa" placeholder="Buscar tarefa" className="h-8 w-full rounded-md border bg-card pl-8 pr-2 text-sm" value={busca} onChange={e => setBusca(e.target.value)} />
        </label>
        {!noProjeto && (
          <select aria-label="Filtrar por projeto" className={cn(selectBase, "max-w-56")} value={filtroProjeto} onChange={e => setFiltroProjeto(e.target.value)}>
            <option value="">Todos os projetos</option>
            <option value="_sem">Sem projeto</option>
            {projetos.filter(p => !p.arquivado).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        )}
        <select aria-label="Filtrar por prioridade" className={selectBase} value={prioridade} onChange={e => setPrioridade(e.target.value)}>
          <option value="">Toda prioridade</option>
          {PRIORIDADES.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
        <select aria-label="Filtrar por responsável" className={cn(selectBase, "max-w-44")} value={responsavel} onChange={e => setResponsavel(e.target.value)}>
          <option value="">Todos os responsáveis</option>
          <option value="_eu">Eu</option>
          {responsaveis.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        {modo === "lista" && !noProjeto && (
          <select aria-label="Agrupar a lista" className={selectBase} value={grupo} onChange={e => setGrupo(e.target.value as ModoGrupo)}>
            <option value="prazo">Agrupar por prazo</option>
            <option value="projeto">Agrupar por projeto</option>
          </select>
        )}
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={verFeitas} onChange={e => setVerFeitas(e.target.checked)} /> mostrar feitas ({feitas})
        </label>
        {!noProjeto && <BotaoLixeira<Tarefa> colecao="tarefas" nome="tarefas" rotulo={t => t.titulo} detalhe={t => projetos.find(p => p.id === t.projetoId)?.nome} className="ml-auto" />}
        <p className={cn("text-sm text-muted-foreground", noProjeto && "ml-auto")}>
          {abertas} abertas
          {atrasadas > 0 && <span className="ml-1 font-bold text-destructive">· {atrasadas} atrasadas</span>}
        </p>
      </div>
      <NovaTarefa projetoId={projetoId ?? (filtroProjeto && filtroProjeto !== "_sem" ? filtroProjeto : undefined)} />
      {modo === "lista"
        ? <ListaTarefas tarefas={visiveis} mostrarProjeto={!noProjeto} agrupar={noProjeto ? "prazo" : grupo} vazio={vazio} />
        : <QuadroTarefas tarefas={noQuadro} mostrarProjeto={!noProjeto} />}
    </div>
  )
}

export function TarefasView() {
  return <PainelTarefas />
}
