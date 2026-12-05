// Aba Mapa mental: o grafo como o do Obsidian, com os projetos e tudo que se liga a eles
// (reuniões, pedidos, empresas, documentos, @pessoas e #temas); a mesma empresa ou pessoa liga
// um projeto no outro. Escolher um projeto mostra só a rede dele. Clicar numa reunião, pedido
// ou documento abre o detalhe numa janela no meio da tela. O modo Atas lista as reuniões.

import { useEffect, useMemo, useState } from "react"
import { FileText, List, Loader2, Mail, Network, Pencil, Search, Sparkles, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import * as api from "@/lib/api"
import { ir } from "@/lib/rota"
import { data } from "@/lib/format"
import type { Nota, Projeto } from "@/lib/tipos"
import { EU, chaveNome, etiquetas, nomesConhecidos, relacionadas } from "@/lib/rede"
import { grafoDosProjetos, type NoGrafo, type RefFolha } from "@/lib/mapaMental"
import { DetalheItem, GrafoObsidian } from "./MapaMental"
import { DetalheTarefa } from "./TarefasView"
import { useVinculosDemandas } from "@/lib/useVinculosDemandas"
import { Etiqueta, TextoLegivel } from "./TextoLegivel"
import { CampoTexto, Vazio } from "./comum"
import { ListaTarefas } from "./TarefasView"
import { BotaoLixeira } from "./Lixeira"

type Filtro = { tipo: "tag" | "pessoa"; valor: string } | null

export function ReunioesView({ rota }: { rota: string[] }) {
  const { notas, pessoas, projetos, snaps, tarefas } = useCentral(useShallow(s => ({ notas: s.notas, pessoas: s.pessoas, projetos: s.projetos, snaps: s.snaps, tarefas: s.tarefas })))
  const { vinculos } = useVinculosDemandas()
  const [busca, setBusca] = useState("")
  const [modo, setModo] = useState<"mapa" | "lista">(() => (localStorage.getItem("central-reunioes-modo") === "lista" ? "lista" : "mapa"))
  useEffect(() => { try { localStorage.setItem("central-reunioes-modo", modo) } catch { /* só nesta sessão */ } }, [modo])

  const filtro: Filtro = useMemo(() => (rota[1] === "tag" || rota[1] === "pessoa" ? { tipo: rota[1], valor: decodeURIComponent(rota[2] ?? "") } : null), [rota])
  // link antigo /reunioes/<nota> abre a ata por cima do mapa do projeto dela
  const notaDaRota = !filtro && rota[1] && rota[1] !== "projeto" ? notas.find(n => n.id === rota[1]) : undefined
  const projetoId = rota[1] === "projeto" ? rota[2] : notaDaRota?.projetoId
  const projeto = projetos.find(p => p.id === projetoId)
  const conhecidos = useMemo(() => nomesConhecidos(notas, pessoas), [notas, pessoas])
  const grafo = useMemo(() => grafoDosProjetos(projeto ? [projeto] : projetos.filter(p => !p.arquivado), notas, snaps, conhecidos, { soltas: !projeto, tarefas, pessoas, vinculosDemandas: vinculos }),
    [projeto, projetos, notas, snaps, conhecidos, tarefas, pessoas, vinculos])
  const acoes = useAcoesMapa(conhecidos, notaDaRota?.id)

  const filtradas = useMemo(() => {
    const termos = chaveNome(busca).split(/\s+/).filter(Boolean)
    return [...notas].sort((a, b) => b.data.localeCompare(a.data) || b.atualizadoEm.localeCompare(a.atualizadoEm)).filter(n => {
      if (projeto && n.projetoId !== projeto.id) return false
      if (filtro) {
        const e = etiquetas(n, conhecidos)
        if (filtro.tipo === "tag" ? !e.tags.includes(filtro.valor) : !e.pessoas.some(p => chaveNome(p) === chaveNome(filtro.valor))) return false
      }
      if (!termos.length) return true
      const t = chaveNome([n.titulo, n.texto, n.transcricao, ...(n.tags ?? []), ...(n.participantes ?? [])].join(" "))
      return termos.every(x => t.includes(x))
    })
  }, [notas, projeto, filtro, busca, conhecidos])

  const ativos = projetos.filter(p => !p.arquivado).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
  const verLista = modo === "lista" || !!filtro
  const base = projeto ? `/reunioes/projeto/${projeto.id}` : "/reunioes"

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h2 className="text-xl">Mapa mental</h2>
          <p className="text-xs text-muted-foreground">Cada projeto com as reuniões, pedidos, empresas e documentos ligados a ele</p>
        </div>
        <select aria-label="Projeto das reuniões" className="h-9 min-w-56 max-w-80 rounded-full border bg-card px-3 text-sm" value={projeto?.id ?? ""}
          onChange={e => ir(e.target.value ? `/reunioes/projeto/${e.target.value}` : "/reunioes")}>
          <option value="">Todos os projetos</option>
          {ativos.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
        </select>
        {projeto && <Button size="sm" variant="ghost" className="h-8" onClick={() => ir(`/projeto/${projeto.id}`)}>Página do projeto</Button>}
        <label className="ml-auto flex min-w-64 items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-sm">
          <Search className="size-4 text-muted-foreground" />
          <input aria-label="Buscar nas reuniões" className="flex-1 bg-transparent outline-none" placeholder={verLista ? "Buscar nas atas e transcrições" : "Achar no mapa"} value={busca} onChange={e => setBusca(e.target.value)} />
        </label>
        <div className="flex rounded-full border bg-card p-0.5">
          <Button size="sm" variant={!verLista ? "default" : "ghost"} className="h-7 rounded-full" onClick={() => { setModo("mapa"); if (filtro) ir(base) }}><Network className="size-4" />Mapa</Button>
          <Button size="sm" variant={verLista ? "default" : "ghost"} className="h-7 rounded-full" onClick={() => setModo("lista")}><List className="size-4" />Atas</Button>
        </div>
        <BotaoLixeira<Nota> colecao="notas" nome="notas e atas" rotulo={n => n.titulo} detalhe={n => [n.tipo, data(n.data)].filter(Boolean).join(" · ")} />
      </div>
      {filtro && (
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Atas com</span>
          <Etiqueta tipo={filtro.tipo} texto={filtro.tipo === "tag" ? `#${filtro.valor}` : `@${filtro.valor}`} />
          <span className="text-muted-foreground">({filtradas.length})</span>
          <Button size="sm" variant="ghost" className="h-7" onClick={() => ir(base)}><X className="size-4" />Tirar filtro</Button>
        </div>
      )}
      {!notas.length && !projetos.length ? <Vazio>Nada ainda. Cadastre um projeto ou escreva uma nota de reunião.</Vazio>
        : verLista
          ? <ListaReunioes notas={filtradas} conhecidos={conhecidos} aoAbrir={acoes.abrirNota} aoFiltrar={acoes.filtrar} />
          : grafo.nos.length < 2 ? <Vazio>Nada ligado {projeto ? "a este projeto" : "aos projetos"} ainda: reuniões, pedidos do SAP e documentos do GreenDocs aparecem aqui.</Vazio>
            : <GrafoObsidian nos={grafo.nos} ligacoes={grafo.ligacoes} busca={busca} aoClicar={acoes.clicar} />}
      {acoes.dialogos}
    </div>
  )
}

/** Mapa de um projeto só, para a aba "Mapa" da página do projeto. */
export function MapaDoProjeto({ p }: { p: Projeto }) {
  const { notas, pessoas, snaps, tarefas } = useCentral(useShallow(s => ({ notas: s.notas, pessoas: s.pessoas, snaps: s.snaps, tarefas: s.tarefas })))
  const { vinculos } = useVinculosDemandas()
  const conhecidos = useMemo(() => nomesConhecidos(notas, pessoas), [notas, pessoas])
  const grafo = useMemo(() => grafoDosProjetos([p], notas, snaps, conhecidos, { tarefas, pessoas, vinculosDemandas: vinculos }), [p, notas, snaps, conhecidos, tarefas, pessoas, vinculos])
  const acoes = useAcoesMapa(conhecidos)
  if (grafo.nos.length < 2) return <Vazio>Nada ligado a este projeto ainda: reuniões, pedidos do SAP e documentos do GreenDocs aparecem aqui.</Vazio>
  return <><GrafoObsidian nos={grafo.nos} ligacoes={grafo.ligacoes} aoClicar={acoes.clicar} altura="h-[64vh] min-h-[420px]" />{acoes.dialogos}</>
}

/** Clique no mapa: reunião e itens abrem numa janela; projeto abre o mapa dele; pessoa e tema listam as atas. */
function useAcoesMapa(conhecidos: string[], notaInicial?: string) {
  const { notas } = useCentral(useShallow(s => ({ notas: s.notas })))
  // a ata da rota abre sozinha; fechar ou trocar vale até a rota mudar de novo
  const [escolha, setEscolha] = useState<{ id?: string; rota?: string }>({ id: notaInicial, rota: notaInicial })
  const notaId = escolha.rota === notaInicial ? escolha.id : notaInicial
  const setNotaId = (id?: string) => setEscolha({ id, rota: notaInicial })
  const [item, setItem] = useState<RefFolha | null>(null)
  const [tarefaId, setTarefaId] = useState<string | null>(null)
  const nota = notaId ? notas.find(n => n.id === notaId) : undefined
  const filtrar = (tipo: "tag" | "pessoa", valor: string) => { setNotaId(undefined); ir(`/reunioes/${tipo}/${encodeURIComponent(valor)}`) }
  const clicar = (no: NoGrafo) => {
    const r = no.ref
    if (!r) return
    if (r.tipo === "reuniao") setNotaId(r.nota.id)
    else if (r.tipo === "projeto") ir(`/reunioes/projeto/${r.projeto.id}`)
    else if (r.tipo === "pessoa") filtrar("pessoa", r.nome)
    else if (r.tipo === "tag") filtrar("tag", r.tag)
    else if (r.tipo === "tarefa") setTarefaId(r.t.id)
    else setItem(r)
  }
  const dialogos = (
    <>
      {nota && (
        <Dialog open onOpenChange={a => { if (!a) setNotaId(undefined) }}>
          <DialogContent className="max-h-[90vh] overflow-y-auto p-0 sm:max-w-3xl" showCloseButton={false}>
            <DialogTitle className="sr-only">{nota.titulo}</DialogTitle>
            <DetalheReuniao key={nota.id} n={nota} conhecidos={conhecidos} aoFiltrar={filtrar} aoAbrir={setNotaId} aoFechar={() => setNotaId(undefined)} />
          </DialogContent>
        </Dialog>
      )}
      <DetalheItem item={item} aoFechar={() => setItem(null)} />
      {tarefaId && <DetalheTarefa id={tarefaId} onFechar={() => setTarefaId(null)} />}
    </>
  )
  return { clicar, filtrar, abrirNota: setNotaId, dialogos }
}

// --- lista ------------------------------------------------------------------------------

function ListaReunioes({ notas, conhecidos, aoAbrir, aoFiltrar }: { notas: Nota[]; conhecidos: string[]; aoAbrir: (id: string) => void; aoFiltrar: (t: "tag" | "pessoa", v: string) => void }) {
  const { projetos } = useCentral(useShallow(s => ({ projetos: s.projetos })))
  if (!notas.length) return <Vazio>Nenhuma reunião com esse filtro.</Vazio>
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {notas.map(n => {
        const e = etiquetas(n, conhecidos)
        const proj = projetos.find(p => p.id === n.projetoId)
        const resumo = /^Resumo:\s*(.+)$/m.exec(n.texto ?? "")?.[1] ?? (n.texto ?? "").split("\n").find(Boolean) ?? ""
        return (
          <li key={n.id} className="cursor-pointer px-3 py-2.5 hover:bg-muted/40" onClick={() => aoAbrir(n.id)}>
            <div className="flex items-baseline gap-2">
              <span className="text-xs tabular-nums text-muted-foreground">{data(n.data)}</span>
              <b className="truncate">{n.titulo}</b>
              {n.tipo && n.tipo !== "Nota" && <span className="rounded bg-secondary px-1.5 text-3xs font-bold uppercase">{n.tipo}</span>}
              {proj && <span className="ml-auto truncate text-xs text-[var(--marca-verde-escuro)]">{proj.nome}</span>}
            </div>
            <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{resumo.replace(/@(?=\p{L})/gu, "")}</p>
            <div className="mt-1 flex flex-wrap gap-1 text-xs" onClick={ev => ev.stopPropagation()}>
              {e.tags.map(t => <Etiqueta key={t} tipo="tag" texto={`#${t}`} onClick={() => aoFiltrar("tag", t)} />)}
              {e.pessoas.filter(p => !EU.test(p)).map(p => <Etiqueta key={p} tipo="pessoa" texto={`@${p}`} onClick={() => aoFiltrar("pessoa", p)} />)}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

// --- detalhe da reunião --------------------------------------------------------------------

export function DetalheReuniao({ n, conhecidos, aoFiltrar, aoAbrir, aoFechar }: {
  n: Nota; conhecidos: string[]; aoFiltrar: (t: "tag" | "pessoa", v: string) => void; aoAbrir: (id: string) => void; aoFechar: () => void
}) {
  const { notas, tarefas, projetos, salvar, carregar } = useCentral(useShallow(s => ({ notas: s.notas, tarefas: s.tarefas, projetos: s.projetos, salvar: s.salvar, carregar: s.carregar })))
  const [editando, setEditando] = useState(false)
  const [ocupado, setOcupado] = useState<"" | "rascunho" | "tags">("")
  const proj = projetos.find(p => p.id === n.projetoId)
  const daAta = tarefas.filter(t => t.notaId === n.id && !t.descartada)
  const rel = useMemo(() => relacionadas(n, notas, conhecidos).slice(0, 8), [n, notas, conhecidos])
  const temTags = etiquetas(n, conhecidos).tags.length > 0

  const rascunho = async () => {
    setOcupado("rascunho")
    try {
      const r = await api.rascunhoAta(n.id)
      toast.success(`Rascunho aberto no Outlook${r.para.length ? ` para ${r.para.length} pessoa(s)` : " (sem destinatários: complete no Outlook)"}. Revise e envie você.`)
    } catch (e) { toast.error((e as Error).message) } finally { setOcupado("") }
  }
  const gerarTags = async () => {
    setOcupado("tags")
    try { await api.etiquetarNota(n.id); await carregar(); toast.success("Tags e pessoas geradas") } catch (e) { toast.error((e as Error).message) } finally { setOcupado("") }
  }

  return (
    <div className="space-y-4 p-5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">{data(n.data)}{n.tipo ? ` · ${n.tipo}` : ""}{proj && <> · <button type="button" className="font-semibold text-[var(--marca-verde-escuro)] hover:underline" onClick={() => ir(`/projeto/${proj.id}`)}>{proj.nome}</button></>}</p>
          <h3 className="text-lg leading-tight">{n.titulo}</h3>
        </div>
        <Button size="sm" variant="ghost" onClick={aoFechar} title="Fechar"><X className="size-4" /></Button>
      </div>
      <div className="flex flex-wrap gap-2">
        {n.tipo === "Ata" && <Button size="sm" variant="outline" disabled={!!ocupado} onClick={rascunho}>{ocupado === "rascunho" ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />}Rascunho da ata no Outlook</Button>}
        <Button size="sm" variant="outline" disabled={!!ocupado} onClick={gerarTags} title="O Claude lê a nota e sugere #temas e @pessoas">{ocupado === "tags" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}{temTags ? "Mais #tags" : "Gerar #tags"}</Button>
        <Button size="sm" variant="ghost" onClick={() => setEditando(e => !e)}><Pencil className="size-4" />{editando ? "Ver" : "Editar"}</Button>
      </div>
      {editando
        ? <div className="space-y-1">
            <p className="text-2xs text-muted-foreground">Escreva #tema e @Nome no texto que eles entram na rede.</p>
            <CampoTexto multilinha valor={n.texto} aoSalvar={v => salvar("notas", { ...n, texto: v })} />
          </div>
        : <TextoLegivel texto={n.texto} conhecidos={conhecidos} aoClicar={aoFiltrar} className="text-sm leading-6" />}
      {daAta.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-bold uppercase text-muted-foreground">Tarefas desta reunião ({daAta.length})</p>
          <ListaTarefas tarefas={daAta} mostrarProjeto={false} />
        </div>
      )}
      {rel.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-bold uppercase text-muted-foreground">Reuniões ligadas</p>
          <ul className="space-y-1 text-sm">
            {rel.map(r => (
              <li key={r.nota.id} className="flex flex-wrap items-baseline gap-1">
                <button type="button" className="font-semibold hover:underline" onClick={() => aoAbrir(r.nota.id)}>{r.nota.titulo}</button>
                <span className="text-xs text-muted-foreground">{data(r.nota.data)}</span>
                <span className="text-xs">{r.comuns.slice(0, 4).map(c => <Etiqueta key={c} tipo={c.startsWith("#") ? "tag" : "pessoa"} texto={c} />)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {n.transcricao && (
        <details className="rounded-lg border bg-muted/20 px-3 py-2">
          <summary className="cursor-pointer text-xs font-semibold text-muted-foreground"><FileText className="mr-1 inline size-3.5" />Transcrição completa ({n.transcricao.split("\n").length} falas)</summary>
          <pre className="mt-2 max-h-[50vh] overflow-y-auto whitespace-pre-wrap font-sans text-sm leading-6">{n.transcricao}</pre>
        </details>
      )}
    </div>
  )
}
