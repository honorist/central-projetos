// Portfólio no estilo Notion: a mesma lista vista como tabela, quadro,
// galeria ou linha do tempo, com filtros, colunas à escolha e visões salvas.

import { Fragment, useDeferredValue, useEffect, useMemo, useState, type DragEvent } from "react"
import {
  Archive, ArchiveRestore, CalendarRange, Columns3, Copy, CopyPlus, LayoutGrid, MoreHorizontal, Pencil, Pin, PinOff, Plus, Save, ScanSearch, Search,
  Settings2, Star, Table2, Trash2, X,
} from "lucide-react"
import { alternarFavorito, favoritosPrimeiro, useFavoritos } from "@/lib/favoritos"
import { toast } from "sonner"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useCentral } from "@/store/useCentral"
import * as api from "@/lib/api"
import { FASES, PRIORIDADES, STATUS_PROJETO, type Projeto, type Tarefa, type Visao } from "@/lib/tipos"
import { docPendente, docsDoProjeto, financeiroDoProjeto, hojeISO, zeevDoProjeto, type Financeiro } from "@/lib/vinculos"
import { assinaturaFiltros, filtrarProjetos, pesoPrioridade, type FiltrosProjeto } from "@/lib/projetosLista"
import { data, somaUsd, textoSoma } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useLembrado } from "@/lib/lembrar"
import { alternar, ordenarPor, type Ordem } from "@/lib/ordenar"
import { Barra, CampoOpcao, Pilula, ThOrdenavel, ValorUsd, Vazio } from "./comum"
import { BotaoExportar } from "./BotaoExportar"
import { BolinhaSaude } from "./Semaforo"
import { saudeProjeto, type SaudeProjeto } from "@/lib/saudeProjeto"
import { comMarcosDaMudanca } from "@/lib/marcos"
import { ir } from "@/lib/rota"
import { DialogoLixeira } from "./Lixeira"
import { NomePessoa } from "./NomePessoa"
import { visoesDeProjetos } from "@/lib/preferencias"
import { rotaProjeto } from "@/lib/links"
import { Elo } from "./Links"
import { docsParados } from "@/lib/projetosHoje"
import { useSerieSap } from "@/lib/useSerieSap"
import { curvaDoProjeto, previsaoEstouro } from "@/lib/sap-serie"

type Tipo = Visao["tipo"]
type Agrupar = NonNullable<Visao["agruparPor"]>
type Filtros = FiltrosProjeto

const TIPOS: { id: Tipo; rotulo: string; icone: typeof Table2 }[] = [
  { id: "tabela", rotulo: "Tabela", icone: Table2 },
  { id: "quadro", rotulo: "Quadro", icone: Columns3 },
  { id: "galeria", rotulo: "Galeria", icone: LayoutGrid },
  { id: "linha", rotulo: "Linha do tempo", icone: CalendarRange },
]

/** Link de verdade para o projeto: Ctrl+clique e "abrir em nova aba" funcionam; J e K param nele (data-linha). */
const linkProjeto = (p: Projeto) => `#/projeto/${p.id}`

const ROTULO_AGRUPAR: Record<Agrupar, string> = { fase: "Fase", status: "Status", responsavel: "Responsável", prioridade: "Prioridade" }

type Dialogo = { modo: "salvar" | "renomear"; visao?: Visao; nome: string } | null

export function ProjetosView() {
  const { projetos, visoes: todasVisoes, notas, snaps } = useCentral(useShallow(s => ({ projetos: s.projetos, visoes: s.visoes, notas: s.notas, snaps: s.snaps })))
  // a coleção também guarda as visões das outras tabelas e os favoritos (lib/preferencias): aqui só as desta lista
  const visoes = useMemo(() => visoesDeProjetos(todasVisoes), [todasVisoes])
  const { criar, salvar, remover } = useCentral(useShallow(s => ({ criar: s.criar, salvar: s.salvar, remover: s.remover })))
  // visão, filtros, ordem, colunas e "arquivados" ficam lembrados entre uma visita e outra
  const [tipo, setTipo] = useLembrado<Tipo>("projetos-tipo", "tabela")
  // o Quadro agrupa por fase, status, responsável ou prioridade (lembrado)
  const [agrupar, setAgrupar] = useLembrado<Agrupar>("projetos-agrupar", "fase")
  const [filtros, setFiltros] = useLembrado<Filtros>("projetos-filtros", {})
  const [arquivados, setArquivados] = useLembrado("projetos-arquivados", false)
  const [ordem, setOrdem] = useLembrado<Ordem<Coluna>>("projetos-ordem", { col: "nome", desc: false })
  const [colunasLembradas, setColunas] = useLembrado<Coluna[]>("projetos-colunas", COLUNAS_PADRAO)
  const colunas = useMemo(() => ["nome" as Coluna, ...colunasLembradas.filter(c => c !== "nome" && COLUNAS.some(x => x.col === c))], [colunasLembradas])
  const [dialogo, setDialogo] = useState<Dialogo>(null)
  const [lixeiraAberta, setLixeiraAberta] = useState(false)

  // a busca grava no localStorage e filtra com atraso: a cada tecla só muda o campo
  const [busca, setBusca] = useState(filtros.texto ?? "")
  const [textoAnterior, setTextoAnterior] = useState(filtros.texto)
  if (filtros.texto !== textoAnterior) { setTextoAnterior(filtros.texto); setBusca(filtros.texto ?? "") } // Limpar ou visão aplicada
  useEffect(() => {
    if ((busca || undefined) === (filtros.texto || undefined)) return
    const t = setTimeout(() => setFiltros({ ...filtros, texto: busca || undefined }), 250)
    return () => clearTimeout(t)
  }, [busca, filtros, setFiltros])
  const filtrosAdiados = useDeferredValue(filtros)

  // as notas do projeto entram na busca (título e texto; a transcrição não)
  const textoNotas = useMemo(() => {
    const m = new Map<string, string>()
    for (const n of notas) if (n.projetoId) m.set(n.projetoId, `${m.get(n.projetoId) ?? ""} ${n.titulo} ${n.texto}`)
    return m
  }, [notas])
  const lista = useMemo(() => filtrarProjetos(projetos, filtrosAdiados, arquivados, p => textoNotas.get(p.id)), [projetos, filtrosAdiados, arquivados, textoNotas])
  const areas = useMemo(() => [...new Set(projetos.map(p => p.area).filter(Boolean) as string[])].sort(), [projetos])
  const responsaveis = useMemo(() => [...new Set(projetos.map(p => p.responsavel).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, "pt-BR")), [projetos])
  const ind = useIndicadores(projetos)
  const tarefasAbertas = useMemo(() => lista.reduce((s, p) => s + ind(p).tarefas, 0), [lista, ind])
  // Quadro, Galeria e Linha do tempo seguem a mesma ordem da Tabela (a Tabela ordena sozinha ao clicar no cabeçalho)
  const ordenada = useMemo(() => ordenarPor(lista.map(p => ({ p, i: ind(p) })), ordem, ({ p, i }, col) => chaveColuna(p, i, col)).map(x => x.p), [lista, ind, ordem])
  const colunasQuadro: readonly string[] = agrupar === "fase" ? FASES : agrupar === "status" ? STATUS_PROJETO : agrupar === "prioridade" ? PRIORIDADES : responsaveis
  const moverPara = (p: Projeto, v: string) => salvar("projetos", { ...p, ...comMarcosDaMudanca(p, { [agrupar]: v || undefined }) } as Projeto)

  async function novo() {
    const p = await criar("projetos", { nome: "Novo projeto", status: "Planejado", fase: "Ideia" })
    if (p) ir(`/projeto/${p.id}`)
  }

  async function confirmarDialogo() {
    const d = dialogo
    setDialogo(null)
    const nome = d?.nome.trim()
    if (!d || !nome) return
    if (d.modo === "salvar") await criar("visoes", { nome, tipo, filtros, ordem, arquivados, colunas })
    else if (d.visao) await salvar("visoes", { ...d.visao, nome })
  }

  function aplicar(v: Visao) {
    setTipo(v.tipo)
    const f = v.filtros ?? {}
    setFiltros({ texto: f.texto, fase: f.fase, status: f.status, responsavel: f.responsavel, area: f.area })
    if (v.ordem && COLUNAS.some(c => c.col === v.ordem!.col)) setOrdem(v.ordem as Ordem<Coluna>)
    if (v.arquivados !== undefined) setArquivados(v.arquivados)
    if (v.colunas) setColunas(v.colunas.filter((c): c is Coluna => COLUNAS.some(x => x.col === c)))
  }

  const temFiltro = Object.values(filtros).some(Boolean)
  const visaoAtiva = visoes.find(v => v.tipo === tipo && assinaturaFiltros(v.filtros) === assinaturaFiltros(filtros) && !!v.arquivados === arquivados)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-full border bg-card p-0.5" role="tablist" aria-label="Como ver os projetos">
          {TIPOS.map(({ id, rotulo, icone: Icone }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tipo === id}
              onClick={() => setTipo(id)}
              className={cn(
                "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold transition-colors",
                tipo === id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent",
              )}
            >
              <Icone className="size-4" />{rotulo}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="absolute left-2.5 top-2 size-4 text-muted-foreground" />
          <input
            className="h-8 w-full rounded-md border bg-card pl-8 pr-2 text-sm sm:w-56" aria-label="Buscar projeto"
            placeholder="Buscar nome, PEP, FAST, tag, nota"
            value={busca}
            onChange={e => setBusca(e.target.value)}
          />
        </div>
        <Filtro rotulo="Fase" valor={filtros.fase} opcoes={FASES} mudar={v => setFiltros({ ...filtros, fase: v })} />
        <Filtro rotulo="Status" valor={filtros.status} opcoes={STATUS_PROJETO} mudar={v => setFiltros({ ...filtros, status: v })} />
        {responsaveis.length > 0 && <Filtro rotulo="Responsável" valor={filtros.responsavel} opcoes={responsaveis} mudar={v => setFiltros({ ...filtros, responsavel: v })} />}
        {areas.length > 0 && <Filtro rotulo="Área" valor={filtros.area} opcoes={areas} mudar={v => setFiltros({ ...filtros, area: v })} />}
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={arquivados} onChange={e => setArquivados(e.target.checked)} /> arquivados
        </label>
        {tipo === "quadro" && (
          <select className="h-8 rounded-md border bg-card px-2 text-sm" aria-label="Agrupar o quadro por" value={agrupar} onChange={e => setAgrupar(e.target.value as Agrupar)}>
            {(Object.keys(ROTULO_AGRUPAR) as Agrupar[]).map(a => <option key={a} value={a}>Colunas: {ROTULO_AGRUPAR[a]}</option>)}
          </select>
        )}
        {tipo !== "tabela" && <SeletorOrdem ordem={ordem} setOrdem={setOrdem} />}
        {temFiltro && (
          <Button variant="ghost" size="sm" onClick={() => setFiltros({})}><X className="size-4" />Limpar</Button>
        )}
        <div className="ml-auto flex gap-2">
          {tipo === "tabela" && <EscolherColunas colunas={colunas} mudar={setColunas} />}
          <Button variant="ghost" size="sm" onClick={() => setLixeiraAberta(true)} title="Projetos excluídos nos últimos 90 dias, com Restaurar"><Trash2 className="size-4" />Lixeira</Button>
          <Button variant="outline" size="sm" onClick={() => setDialogo({ modo: "salvar", nome: "" })}><Save className="size-4" />Salvar visão</Button>
          <BotaoExportar nome="Projetos" className="h-8" linhas={lista} colunas={[
            { titulo: "Projeto", valor: p => p.nome }, { titulo: "PEP", valor: p => p.pep }, { titulo: "Fase", valor: p => p.fase }, { titulo: "Status", valor: p => p.status },
            { titulo: "Responsável", valor: p => p.responsavel }, { titulo: "Área", valor: p => p.area }, { titulo: "FAST", valor: p => p.fast },
            { titulo: "Orçamento", valor: p => p.budget }, { titulo: "Início", valor: p => p.inicio }, { titulo: "Fim", valor: p => p.fim }, { titulo: "Arquivado", valor: p => !!p.arquivado },
          ]} />
          <Button size="sm" onClick={novo}><Plus className="size-4" />Novo projeto</Button>
        </div>
      </div>
      {lixeiraAberta && <DialogoLixeira<Projeto> colecao="projetos" nome="projetos" rotulo={p => p.nome} detalhe={p => p.pep} aviso="tarefas e notas ligadas voltam a aparecer" fechar={() => setLixeiraAberta(false)} />}
      <Dialog open={dialogo !== null} onOpenChange={aberto => !aberto && setDialogo(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{dialogo?.modo === "renomear" ? "Renomear visão" : "Salvar visão"}</DialogTitle>
            <DialogDescription>
              {dialogo?.modo === "renomear"
                ? "Só o nome muda; o que a visão guarda continua igual."
                : `Guarda o tipo (${TIPOS.find(t => t.id === tipo)?.rotulo}), os filtros, a ordem, as colunas e a caixa "arquivados" com um nome.`}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={e => { e.preventDefault(); confirmarDialogo() }} className="space-y-3">
            <input autoFocus className="h-9 w-full rounded-md border bg-card px-2 text-sm" placeholder="Nome da visão" aria-label="Nome da visão"
              value={dialogo?.nome ?? ""} onChange={e => setDialogo(d => (d ? { ...d, nome: e.target.value } : d))} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setDialogo(null)}>Cancelar</Button>
              <Button type="submit" size="sm" disabled={!dialogo?.nome.trim()}>{dialogo?.modo === "renomear" ? "Renomear" : "Salvar"}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {visoes.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="list" aria-label="Visões salvas">
          {visoes.map(v => {
            const ativa = visaoAtiva?.id === v.id
            return (
              <span key={v.id} role="listitem" className={cn("group inline-flex items-center gap-0.5 rounded-full border bg-card pl-3 pr-1 text-sm", ativa && "border-primary bg-[var(--green-050)] text-[var(--green-900)]")}>
                <button type="button" className="py-1 font-semibold" aria-pressed={ativa} title={ativa ? "Visão em uso" : "Aplicar esta visão"} onClick={() => aplicar(v)}>{v.nome}</button>
                <button type="button" className="rounded-full p-0.5 text-muted-foreground opacity-0 hover:bg-secondary group-hover:opacity-100 focus:opacity-100 group-focus-within:opacity-100"
                  onClick={() => setDialogo({ modo: "renomear", visao: v, nome: v.nome })} title="Renomear visão" aria-label={`Renomear a visão ${v.nome}`}>
                  <Pencil className="size-3" />
                </button>
                <button type="button" className="rounded-full p-0.5 text-muted-foreground opacity-0 hover:bg-secondary group-hover:opacity-100 focus:opacity-100 group-focus-within:opacity-100"
                  onClick={() => remover("visoes", v.id)} title="Apagar visão" aria-label={`Apagar a visão ${v.nome}`}>
                  <X className="size-3" />
                </button>
              </span>
            )
          })}
        </div>
      )}

      {lista.length === 0 ? (
        <Vazio>{projetos.length ? "Nenhum projeto com esses filtros." : "Nenhum projeto ainda. Crie o primeiro ou rode a migração do Notion."}</Vazio>
      ) : tipo === "tabela" ? (
        <Tabela lista={lista} ind={ind} colunas={colunas} ordem={ordem} setOrdem={setOrdem} />
      ) : tipo === "quadro" ? (
        <Quadro lista={ordenada} ind={ind} agrupar={agrupar} colunas={colunasQuadro} mover={moverPara} />
      ) : tipo === "galeria" ? (
        <Galeria lista={ordenada} ind={ind} />
      ) : (
        <LinhaDoTempo lista={ordenada} />
      )}
      <p className="text-xs text-muted-foreground">
        {lista.length} de {projetos.filter(p => arquivados || !p.arquivado).length} projetos
        {snaps.sap && ` · SAP de ${data(snaps.sap.data)}`}
        {snaps.greendocs && ` · GreenDocs de ${data(snaps.greendocs.data)}`}
        {` · ${tarefasAbertas} tarefas abertas nestes projetos`}
      </p>
    </div>
  )
}

function Filtro({ rotulo, valor, opcoes, mudar }: {
  rotulo: string
  valor?: string
  opcoes: readonly string[]
  mudar: (v: string | undefined) => void
}) {
  return (
    <select
      className={cn("h-8 rounded-md border bg-card px-2 text-sm", valor && "border-primary text-[var(--green-900)]")}
      aria-label={`Filtrar por ${rotulo.toLowerCase()}`}
      value={valor ?? ""}
      onChange={e => mudar(e.target.value || undefined)}
    >
      <option value="">{rotulo}</option>
      {opcoes.map(o => <option key={o} value={o}>{o}</option>)}
    </select>
  )
}

// --- Indicadores ------------------------------------------------------------------------

export interface Indicadores {
  fin: Financeiro
  /** a carteira do SAP é em dólar; o orçamento cadastrado segue a mesma moeda */
  moeda: string
  docsParados: number
  docs: number
  tarefas: number
  atrasadas: number
  rcsAbertas: number
  zeev: number
  /** semáforo (prazo, custo, documentos, RCs, tarefas): a pior cor vira a bolinha ao lado do nome */
  saude: SaudeProjeto
}
type Ind = (p: Projeto) => Indicadores

/**
 * Índices de todos os projetos, calculados UMA vez por snapshot e passados por prop às linhas e cartões.
 * Antes cada cartão chamava o hook e refazia os índices de todos os projetos (O(n²) no Quadro e na Galeria).
 */
function useIndicadores(projetos: Projeto[]): Ind {
  const { snaps, tarefas } = useCentral(useShallow(s => ({ snaps: s.snaps, tarefas: s.tarefas })))
  // série do SAP: a mesma previsão de estouro da página do projeto e da Hoje (29/11/2026)
  const { dados: serieSap } = useSerieSap(snaps.sap?.coletadoEm ?? "")
  return useMemo(() => {
    const hoje = hojeISO()
    const abertasPor = new Map<string, Tarefa[]>()
    for (const t of tarefas) if (t.projetoId && t.status !== "Feito" && !t.descartada) abertasPor.set(t.projetoId, [...(abertasPor.get(t.projetoId) ?? []), t])
    const calcular = (p: Projeto): Indicadores => {
      const fin = financeiroDoProjeto(p, snaps.sap)
      const docs = docsDoProjeto(p, snaps.greendocs)
      const abertas = abertasPor.get(p.id) ?? []
      return {
        fin, moeda: fin.moeda ?? "USD",
        docsParados: docsParados(docs).length, docs: docs.filter(docPendente).length,
        tarefas: abertas.length, atrasadas: abertas.filter(t => t.prazo && t.prazo < hoje).length,
        rcsAbertas: fin.rcsAbertas.length, zeev: zeevDoProjeto(p, snaps.zeev, fin.rcs).filter(z => z.aberta !== false).length,
        saude: saudeProjeto(p, { fin, docs, tarefas: abertas, hoje, previsao: serieSap.length ? previsaoEstouro(curvaDoProjeto(serieSap, p)) : null }),
      }
    }
    const mapa = new Map(projetos.map(p => [p.id, calcular(p)]))
    return (p: Projeto) => mapa.get(p.id) ?? calcular(p)
  }, [projetos, snaps.sap, snaps.greendocs, snaps.zeev, tarefas, serieSap])
}

// --- Tabela ----------------------------------------------------------------------------

type Coluna = "nome" | "fase" | "status" | "prioridade" | "responsavel" | "area" | "pep" | "fast" | "orcamento" | "real" | "compromisso" | "saldo" | "rcs" | "zeev" | "docsParados" | "docs" | "tarefas" | "inicio" | "fim" | "tags"
const COLUNAS: { col: Coluna; rotulo: string; classe: string; desc?: boolean; padrao?: boolean }[] = [
  { col: "nome", rotulo: "Projeto", classe: "px-3 py-2", padrao: true },
  { col: "fase", rotulo: "Fase", classe: "px-2 py-2", padrao: true },
  { col: "status", rotulo: "Status", classe: "px-2 py-2", padrao: true },
  { col: "prioridade", rotulo: "Prioridade", classe: "px-2 py-2" },
  { col: "responsavel", rotulo: "Responsável", classe: "px-2 py-2" },
  { col: "area", rotulo: "Área", classe: "px-2 py-2" },
  { col: "pep", rotulo: "PEP", classe: "px-2 py-2", padrao: true },
  { col: "fast", rotulo: "FAST", classe: "px-2 py-2" },
  { col: "orcamento", rotulo: "Orçamento", classe: "px-2 py-2 text-right", desc: true, padrao: true },
  { col: "real", rotulo: "Realizado", classe: "px-2 py-2 text-right", desc: true, padrao: true },
  { col: "compromisso", rotulo: "Compromisso", classe: "px-2 py-2 text-right", desc: true, padrao: true },
  { col: "saldo", rotulo: "Saldo", classe: "px-2 py-2 text-right", padrao: true },
  { col: "rcs", rotulo: "RCs abertas", classe: "px-2 py-2 text-center", desc: true },
  { col: "zeev", rotulo: "Zeev", classe: "px-2 py-2 text-center", desc: true },
  { col: "docsParados", rotulo: "Docs parados", classe: "px-2 py-2 text-center", desc: true, padrao: true },
  { col: "docs", rotulo: "Docs pendentes", classe: "px-2 py-2 text-center", desc: true, padrao: true },
  { col: "tarefas", rotulo: "Tarefas", classe: "px-2 py-2 text-center", desc: true, padrao: true },
  { col: "inicio", rotulo: "Início", classe: "px-2 py-2" },
  { col: "fim", rotulo: "Fim", classe: "px-2 py-2", padrao: true },
  { col: "tags", rotulo: "Tags", classe: "px-2 py-2" },
]
const COLUNAS_PADRAO = COLUNAS.filter(c => c.padrao).map(c => c.col)

/** Valor pelo qual a coluna ordena (vazio vai para o fim; ver lib/ordenar). */
function chaveColuna(p: Projeto, i: Indicadores, col: Coluna) {
  switch (col) {
    case "nome": return p.nome
    case "fase": return p.fase
    case "status": return p.status
    case "prioridade": return pesoPrioridade(p.prioridade)
    case "responsavel": return p.responsavel
    case "area": return p.area
    case "pep": return p.pep
    case "fast": return p.fast
    case "orcamento": return i.fin.budget || null
    case "real": return i.fin.temDados ? i.fin.real : null
    case "compromisso": return i.fin.temDados ? i.fin.compromisso : null
    case "saldo": return i.fin.temDados ? i.fin.saldo : null
    case "rcs": return i.rcsAbertas
    case "zeev": return i.zeev
    case "docsParados": return i.docsParados
    case "docs": return i.docs
    case "tarefas": return i.tarefas
    case "inicio": return p.inicio
    case "fim": return p.fim
    case "tags": return p.tags?.join(", ")
  }
}

/** Ordem do Quadro, da Galeria e da Linha do tempo (a Tabela usa o cabeçalho). */
function SeletorOrdem({ ordem, setOrdem }: { ordem: Ordem<Coluna>; setOrdem: (o: Ordem<Coluna>) => void }) {
  return (
    <span className="inline-flex items-center gap-1">
      <select className="h-8 rounded-md border bg-card px-2 text-sm" aria-label="Ordenar por" value={ordem.col} onChange={e => setOrdem({ col: e.target.value as Coluna, desc: COLUNAS.find(c => c.col === e.target.value)?.desc ?? false })}>
        {COLUNAS.map(c => <option key={c.col} value={c.col}>Ordem: {c.rotulo}</option>)}
      </select>
      <Button variant="outline" size="sm" className="h-8 w-8 p-0" title={ordem.desc ? "Decrescente (clique para crescente)" : "Crescente (clique para decrescente)"} aria-label="Inverter a ordem" onClick={() => setOrdem({ ...ordem, desc: !ordem.desc })}>
        {ordem.desc ? "▼" : "▲"}
      </Button>
    </span>
  )
}

function EscolherColunas({ colunas, mudar }: { colunas: Coluna[]; mudar: (c: Coluna[]) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" title="Escolher as colunas da tabela"><Settings2 className="size-4" />Colunas</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-96 overflow-y-auto">
        <DropdownMenuLabel>Colunas da tabela</DropdownMenuLabel>
        {COLUNAS.filter(c => c.col !== "nome").map(c => (
          <DropdownMenuCheckboxItem key={c.col} checked={colunas.includes(c.col)}
            onSelect={e => e.preventDefault()}
            onCheckedChange={marcada => mudar(marcada ? COLUNAS.map(x => x.col).filter(x => x === c.col || colunas.includes(x)) : colunas.filter(x => x !== c.col))}>
            {c.rotulo}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => mudar(COLUNAS_PADRAO)}>Voltar ao padrão</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Tabela({ lista, ind, colunas, ordem, setOrdem }: { lista: Projeto[]; ind: Ind; colunas: Coluna[]; ordem: Ordem<Coluna>; setOrdem: (o: Ordem<Coluna>) => void }) {
  const salvar = useCentral(s => s.salvar)
  // dinheiro em US$ com o R$ no mouse (30/11/2026): projeto em R$ converte pela PTAX do dia
  const usdBrl = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  const din = (v: number, moeda: string) => <ValorUsd valor={v} moeda={moeda} usdBrl={usdBrl} />
  const favs = useFavoritos()
  // favoritos (estrela) sempre no topo; dentro de cada grupo vale a ordem escolhida
  const linhas = useMemo(() => favoritosPrimeiro(ordenarPor(lista.map(p => ({ p, i: ind(p) })), ordem, ({ p, i }, col) => chaveColuna(p, i, col)), x => x.p.id, favs), [lista, ind, ordem, favs])
  const visiveis = COLUNAS.filter(c => colunas.includes(c.col))
  const semSap = <span className="text-muted-foreground" title="Sem coleta do SAP para este PEP">-</span>
  const celula = (p: Projeto, i: Indicadores, col: Coluna) => {
    switch (col) {
      case "nome": return (
        <td key={col} className="px-3 py-1.5">
          <button type="button" onClick={() => alternarFavorito(p.id)} aria-pressed={favs.includes(p.id)} aria-label={favs.includes(p.id) ? `Tirar ${p.nome} dos favoritos` : `Favoritar ${p.nome}`}
            className={cn("mr-1 align-middle", favs.includes(p.id) ? "text-[var(--status-warning)]" : "text-muted-foreground/40 hover:text-muted-foreground")}>
            <Star className={cn("size-3.5", favs.includes(p.id) && "fill-current")} />
          </button>
          <span className="mr-1.5 align-middle"><BolinhaSaude saude={i.saude} /></span>
          <a href={linkProjeto(p)} data-linha className="font-semibold hover:text-primary hover:underline">{p.nome}</a>
          {p.arquivado && <span className="ml-2 text-xs text-muted-foreground">arquivado</span>}
        </td>
      )
      case "fase": return <td key={col} className="px-1"><CampoOpcao valor={p.fase} opcoes={FASES} aoSalvar={v => salvar("projetos", { ...p, ...comMarcosDaMudanca(p, { fase: v }) })} /></td>
      case "status": return <td key={col} className="px-1"><CampoOpcao valor={p.status} opcoes={STATUS_PROJETO} aoSalvar={v => salvar("projetos", { ...p, status: v })} /></td>
      case "prioridade": return <td key={col} className="px-1"><CampoOpcao valor={p.prioridade} opcoes={PRIORIDADES} aoSalvar={v => salvar("projetos", { ...p, prioridade: v })} /></td>
      case "responsavel": return <td key={col} className="max-w-40 truncate px-2 text-xs" title={p.responsavel}>{p.responsavel ? <NomePessoa nome={p.responsavel} cadastravel={false} /> : "-"}</td>
      case "area": return <td key={col} className="px-2 text-xs">{p.area ?? "-"}</td>
      case "pep": return <td key={col} className="px-2 whitespace-nowrap font-mono text-xs">{p.pep ?? "-"}</td>
      case "fast": return <td key={col} className="px-2 text-xs">{p.fast ? <a href={`#/estudos/${p.fast}`} className="hover:text-primary hover:underline" title="Abrir o FAST na aba Estudos">#{p.fast}</a> : "-"}</td>
      case "orcamento": return <td key={col} className="px-2 text-right tabular-nums whitespace-nowrap">{i.fin.budget > 0 ? din(i.fin.budget, i.moeda) : <span className="text-muted-foreground">-</span>}</td>
      case "real": return <td key={col} className="px-2 text-right tabular-nums whitespace-nowrap">{i.fin.temDados ? din(i.fin.real, i.moeda) : semSap}</td>
      case "compromisso": return <td key={col} className="px-2 text-right tabular-nums whitespace-nowrap">{i.fin.temDados ? din(i.fin.compromisso, i.moeda) : semSap}</td>
      case "saldo": return (
        <td key={col} className={cn("px-2 text-right tabular-nums whitespace-nowrap", i.fin.temDados && i.fin.saldo < 0 && "text-destructive font-semibold")}>
          {i.fin.temDados ? din(i.fin.saldo, i.moeda) : semSap}
        </td>
      )
      case "rcs": return <td key={col} className="px-2 text-center">{i.rcsAbertas ? <Elo rota={rotaProjeto(p.id, "financeiro")} title="Ver as RCs no Financeiro do projeto">{i.rcsAbertas}</Elo> : <span className="text-muted-foreground">-</span>}</td>
      case "zeev": return <td key={col} className="px-2 text-center">{i.zeev ? <Elo rota={rotaProjeto(p.id, "zeev")} title="Ver as solicitações do Zeev do projeto">{i.zeev}</Elo> : <span className="text-muted-foreground">-</span>}</td>
      case "docsParados": return <td key={col} className="px-2 text-center">{i.docsParados ? <Elo rota={rotaProjeto(p.id, "documentos")} title="Ver os documentos do projeto" className="font-bold text-destructive">{i.docsParados}</Elo> : <span className="text-muted-foreground">-</span>}</td>
      case "docs": return <td key={col} className="px-2 text-center">{i.docs ? <Elo rota={rotaProjeto(p.id, "documentos")} title="Ver os documentos do projeto">{i.docs}</Elo> : <span className="text-muted-foreground">-</span>}</td>
      case "tarefas": return (
        <td key={col} className="px-2 text-center">
          {i.tarefas ? <Elo rota={rotaProjeto(p.id, "tarefas")} title="Ver as tarefas do projeto">{i.tarefas}</Elo> : "-"}
          {i.atrasadas > 0 && <span className="ml-1 text-xs font-bold text-destructive">({i.atrasadas} atras.)</span>}
        </td>
      )
      case "inicio": return <td key={col} className="px-2 whitespace-nowrap">{data(p.inicio)}</td>
      case "fim": return <td key={col} className="px-2 whitespace-nowrap">{data(p.fim)}</td>
      case "tags": return <td key={col} className="max-w-48 truncate px-2 text-xs" title={p.tags?.join(", ")}>{p.tags?.join(", ") || "-"}</td>
    }
  }
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-sm">
        <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            {visiveis.map(c => (
              <ThOrdenavel key={c.col} className={c.classe} ativo={ordem.col === c.col} desc={ordem.desc} onClick={() => setOrdem(alternar(ordem, c.col, c.desc))}>{c.rotulo}</ThOrdenavel>
            ))}
            <th className="w-10"><span className="sr-only">Ações</span></th>
          </tr>
        </thead>
        <tbody className="cp-cascata">
          {linhas.map(({ p, i }) => (
            <tr key={p.id} className="border-t hover:bg-muted/60">
              {visiveis.map(c => celula(p, i, c.col))}
              <td className="px-1 text-right"><AcoesProjeto p={p} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// --- Ações por projeto -------------------------------------------------------------------

/** Menu da linha ou do cartão: abrir, fixar na Hoje, copiar link, duplicar, arquivar, excluir (com Desfazer no toast). */
function AcoesProjeto({ p }: { p: Projeto }) {
  const { fixados, criar, salvar, remover } = useCentral(useShallow(s => ({ fixados: s.fixados, criar: s.criar, salvar: s.salvar, remover: s.remover })))
  const fixado = fixados.find(f => f.tipo === "projeto" && f.chave === p.id)
  async function duplicar() {
    const copia: Partial<Projeto> = { ...p }
    delete copia.id; delete copia.criadoEm; delete copia.atualizadoEm; delete copia.chaveImportacao
    const novo = await criar("projetos", { ...copia, nome: `${p.nome} (cópia)`, arquivado: false })
    if (novo) ir(`/projeto/${novo.id}`)
  }
  async function copiarLink() {
    const url = `${location.origin}${location.pathname}${linkProjeto(p)}`
    try { await navigator.clipboard.writeText(url); toast.success("Link do projeto copiado") } catch { toast.info(url) }
  }
  const temPep = !!(p.pep || p.pepsFilhos?.length)
  /** SAP (carteira, todas as RCs e pedidos) e GreenDocs (documentos e termos) só deste projeto, cada um na fila do seu sistema. */
  async function verificarCompleto() {
    const r = await Promise.allSettled([api.dispararColeta(`sap-projeto:${p.id}`), api.dispararColeta(`gd-projeto:${p.id}`)])
    const falhas = r.flatMap((x, i) => (x.status === "rejected" ? [`${i ? "GreenDocs" : "SAP"}: ${x.reason instanceof Error ? x.reason.message : x.reason}`] : []))
    if (falhas.length) toast.error(`Verificação de ${p.nome}: ${falhas.join("; ")}`)
    else toast.success(`Verificação completa de ${p.nome} iniciada (SAP e GreenDocs); acompanhe em Configurar`)
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" aria-label={`Ações de ${p.nome}`} title="Ações do projeto"><MoreHorizontal className="size-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => ir(`/projeto/${p.id}`)}>Abrir</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => (fixado ? remover("fixados", fixado.id) : criar("fixados", { tipo: "projeto", chave: p.id, titulo: p.nome, rota: `/projeto/${p.id}` }))}>
          {fixado ? <><PinOff className="size-4" />Soltar do topo da Hoje</> : <><Pin className="size-4" />Fixar no topo da Hoje</>}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={copiarLink}><Copy className="size-4" />Copiar link</DropdownMenuItem>
        <DropdownMenuItem onSelect={duplicar}><CopyPlus className="size-4" />Duplicar</DropdownMenuItem>
        <DropdownMenuItem disabled={!temPep} onSelect={verificarCompleto} title={temPep ? "Lê de novo no SAP e no GreenDocs só este projeto, sem pular nada" : "Cadastre o PEP do projeto para verificar no SAP e no GreenDocs"}>
          <ScanSearch className="size-4" />Verificação completa (SAP + GreenDocs)
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Mover para a fase</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {FASES.map(f => <DropdownMenuItem key={f} disabled={p.fase === f} onSelect={() => salvar("projetos", { ...p, ...comMarcosDaMudanca(p, { fase: f }) })}>{f}{p.fase === f && " (atual)"}</DropdownMenuItem>)}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => salvar("projetos", { ...p, arquivado: !p.arquivado })}>
          {p.arquivado ? <><ArchiveRestore className="size-4" />Desarquivar</> : <><Archive className="size-4" />Arquivar</>}
        </DropdownMenuItem>
        <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => remover("projetos", p.id)}>
          <Trash2 className="size-4" />Excluir (dá para desfazer)
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// --- Quadro e galeria --------------------------------------------------------------------

function Quadro({ lista, ind, agrupar, colunas, mover }: {
  lista: Projeto[]
  ind: Ind
  agrupar: Agrupar
  colunas: readonly string[]
  mover: (p: Projeto, valor: string) => void
}) {
  const [sobre, setSobre] = useState<string | null>(null)
  const usdBrl = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  const grupos = ["", ...colunas]
  const soltar = (e: DragEvent, coluna: string) => {
    e.preventDefault()
    setSobre(null)
    const p = lista.find(x => x.id === e.dataTransfer.getData("text/plain"))
    if (p && (p[agrupar] ?? "") !== coluna) mover(p, coluna)
  }
  return (
    <div className="flex gap-3 overflow-x-auto pb-2">
      {grupos.map(col => {
        const itens = lista.filter(p => (p[agrupar] ?? "") === col)
        if (!col && !itens.length) return null
        // totais da coluna: orçamento em US$ (cada projeto pela moeda dele, PTAX do dia; 30/11/2026), docs parados e tarefas abertas
        const inds = itens.map(ind)
        const somaOrc = somaUsd(inds.filter(i => i.fin.budget > 0).map(i => ({ valor: i.fin.budget, moeda: i.moeda })), usdBrl)
        const orcamento = Object.values(somaOrc.porMoeda).reduce((s, v) => s + v, 0)
        const orcTexto = textoSoma(somaOrc)
        const parados = inds.reduce((s, i) => s + i.docsParados, 0)
        const tarefas = inds.reduce((s, i) => s + i.tarefas, 0)
        return (
          <div
            key={col || "_sem"}
            role="group"
            aria-label={`${ROTULO_AGRUPAR[agrupar]}: ${col || "sem valor"}`}
            onDragOver={e => { e.preventDefault(); setSobre(col) }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSobre(null) }} // passar sobre um cartão não é sair da coluna
            onDrop={e => soltar(e, col)}
            className={cn("w-64 shrink-0 rounded-xl border bg-muted/60 p-2 transition-colors sm:w-72", sobre === col && "border-primary bg-accent")}
          >
            <p className="mb-0.5 flex items-center px-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
              {col || "Sem valor"} <span className="ml-auto rounded-full bg-card px-1.5">{itens.length}</span>
            </p>
            {itens.length > 0 && (
              <p className="mb-2 px-1 text-xs text-muted-foreground">
                {orcamento > 0 && <span className="mr-2" title={orcTexto.titulo}>{orcTexto.texto}</span>}
                {parados > 0 && <span className="mr-2 font-bold text-destructive">{parados} docs parados</span>}
                {tarefas > 0 && <span>{tarefas} tarefas</span>}
              </p>
            )}
            <div className="cp-cascata space-y-2">
              {itens.map(p => <CartaoProjeto key={p.id} p={p} i={ind(p)} arrastavel />)}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** Cartão: o nome é um link de verdade (data-linha para J/K) e o cartão inteiro abre o projeto; o menu não propaga o clique. */
function CartaoProjeto({ p, i, arrastavel }: { p: Projeto; i: Indicadores; arrastavel?: boolean }) {
  const usdBrl = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  const din = (v: number) => <ValorUsd valor={v} moeda={i.moeda} usdBrl={usdBrl} />
  return (
    <div
      role="group"
      draggable={arrastavel}
      onDragStart={e => e.dataTransfer.setData("text/plain", p.id)}
      onClick={() => ir(`/projeto/${p.id}`)}
      className="w-full cursor-pointer rounded-lg border bg-card p-3 text-left shadow-[0_1px_2px_rgba(43,46,43,.06)] transition hover:-translate-y-0.5 hover:shadow-[0_4px_14px_rgba(43,46,43,.08)]"
    >
      <div className="flex items-start gap-1">
        <a href={linkProjeto(p)} data-linha className="min-w-0 flex-1 font-semibold leading-snug hover:text-primary hover:underline" onClick={e => e.stopPropagation()}>{p.nome}</a>
        <span onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}><AcoesProjeto p={p} /></span>
      </div>
      {(p.fase || p.status || p.prioridade) && (
        <div className="mt-1.5 flex flex-wrap gap-1">{p.fase && <Pilula texto={p.fase} />}{p.status && <Pilula texto={p.status} />}{p.prioridade && <Pilula texto={p.prioridade} />}</div>
      )}
      {i.fin.temDados && i.fin.budget > 0 && (
        <div className="mt-2">
          <Barra total={i.fin.budget} fatias={[
            { valor: i.fin.real, cor: "var(--marca-verde-escuro)", rotulo: "Realizado" },
            { valor: i.fin.compromisso, cor: "var(--marca-lima)", rotulo: "Compromissado" },
          ]} />
          <p className="mt-1 text-xs text-muted-foreground">
            Orçamento {din(i.fin.budget)} · Realizado {din(i.fin.real)} · Compromissado {din(i.fin.compromisso)} · Saldo {din(i.fin.saldo)}
          </p>
        </div>
      )}
      <p className="mt-1.5 text-xs text-muted-foreground">
        {i.docsParados > 0 && <Elo rota={rotaProjeto(p.id, "documentos")} className="mr-2 font-bold text-destructive">{i.docsParados} docs parados</Elo>}
        {i.tarefas > 0 && <Elo rota={rotaProjeto(p.id, "tarefas")} className="mr-2">{i.tarefas} tarefas</Elo>}
        {i.rcsAbertas > 0 && <Elo rota={rotaProjeto(p.id, "financeiro")}>{i.rcsAbertas} RCs abertas</Elo>}
      </p>
    </div>
  )
}

function Galeria({ lista, ind }: { lista: Projeto[]; ind: Ind }) {
  return (
    <div className="cp-cascata grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {lista.map(p => <CartaoProjeto key={p.id} p={p} i={ind(p)} />)}
    </div>
  )
}

// --- Linha do tempo ----------------------------------------------------------------------

function LinhaDoTempo({ lista }: { lista: Projeto[] }) {
  const comData = lista.filter(p => p.inicio || p.fim)
  const semData = lista.length - comData.length
  if (!comData.length) return <Vazio>Nenhum projeto com início ou fim preenchido.</Vazio>
  const datas = comData.flatMap(p => [p.inicio, p.fim].filter(Boolean) as string[]).sort()
  const ini = new Date(datas[0].slice(0, 7) + "-01T00:00:00")
  const fimD = new Date(datas[datas.length - 1].slice(0, 7) + "-01T00:00:00")
  fimD.setMonth(fimD.getMonth() + 1)
  const total = fimD.getTime() - ini.getTime()
  const pos = (iso: string) => ((new Date(iso + "T00:00:00").getTime() - ini.getTime()) / total) * 100
  const meses: Date[] = []
  for (const d = new Date(ini); d < fimD; d.setMonth(d.getMonth() + 1)) meses.push(new Date(d))
  const hoje = pos(hojeISO())
  const marcadorHoje = hoje >= 0 && hoje <= 100 ? <div className="pointer-events-none absolute inset-y-0 z-10 w-px bg-destructive" style={{ left: `${hoje}%` }} title="hoje" /> : null
  return (
    <div className="overflow-x-auto rounded-xl border bg-card p-3">
      {/* duas colunas em grade: a dos nomes encolhe no celular (8 rem) e cresce até 14 rem; a das barras ocupa o resto */}
      <div className="grid min-w-[640px] grid-cols-[minmax(8rem,14rem)_1fr] cp-cascata">
        <div className="border-b" />
        <div className="relative flex h-6 border-b text-xs uppercase text-muted-foreground">
          {meses.map(m => (
            <div key={m.toISOString()} className="flex-1 truncate border-l pl-1">
              {m.toLocaleDateString("pt-BR", { month: "short", year: "2-digit" })}
            </div>
          ))}
          {marcadorHoje}
        </div>
        {comData.map(p => {
          const a = pos(p.inicio ?? p.fim!)
          const b = pos(p.fim ?? p.inicio!)
          return (
            <Fragment key={p.id}>
              <a href={linkProjeto(p)} data-linha className="flex h-8 items-center truncate border-b border-dashed pr-2 text-sm font-semibold hover:text-primary" title={p.nome}>
                <span className="truncate">{p.nome}</span>
              </a>
              <div className="relative h-8 border-b border-dashed">
                {marcadorHoje}
                <div
                  className="cp-barra absolute top-1.5 h-5 rounded-full bg-primary/85 px-2 text-xs font-semibold leading-5 text-white"
                  style={{ left: `${a}%`, width: `${Math.max(1.2, b - a)}%` }}
                  title={`${p.nome}: ${data(p.inicio)} a ${data(p.fim)}${p.fase ? ` · ${p.fase}` : ""}`}
                >
                  <span className="block truncate">{p.fase}</span>
                </div>
              </div>
            </Fragment>
          )
        })}
      </div>
      {semData > 0 && <p className="mt-2 text-xs text-muted-foreground">{semData} projetos sem datas não aparecem aqui.</p>}
    </div>
  )
}
