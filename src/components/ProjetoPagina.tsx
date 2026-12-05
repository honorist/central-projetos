// Página do projeto: propriedades editáveis no lugar e abas com o que vem
// das integrações (financeiro SAP/Zeev, documentos GreenDocs, equipe da contratada).

import { Suspense, useEffect, useMemo, useState } from "react"
import { Archive, ArrowLeft, MoreHorizontal, Pencil, FileSpreadsheet, Minimize2, MonitorPlay, Star, Trash2, X } from "lucide-react"
import { alternarFavorito, registrarRecente, useFavoritos } from "@/lib/favoritos"
import { useApresentacao } from "@/lib/apresentacao"
import { SoltarArquivos } from "./SoltarArquivos"
import { ArquivosFixos, ArquivosProjeto } from "./ArquivosProjeto"
import { useNovidadesArquivos } from "@/lib/arquivosVistos"
import { ChecklistGate } from "./ChecklistGate"
import { gateDoProjeto, gatePassagem } from "@/lib/checklist"
import { Semaforo } from "./Semaforo"
import { saudeProjeto } from "@/lib/saudeProjeto"
import { comMarcosDaMudanca } from "@/lib/marcos"
import { ComSiglas } from "./Sigla"
import { toast } from "sonner"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { useCentral } from "@/store/useCentral"
import * as api from "@/lib/api"
import { FASES, STATUS_PROJETO, type AlocadoProjeto, type AvancoFisico, type GdItem, type Projeto, type Tarefa, type ZeevItem } from "@/lib/tipos"
import { alocadosDoProjeto, compromissosDoProjeto, docsDoProjeto, emailsDoProjeto, fastDoProjeto, financeiroDoProjeto, hojeISO, objetivoDoFast, termosDoProjeto, zeevDoProjeto, type Financeiro } from "@/lib/vinculos"
import { retrabalhoPorEmpresa } from "@/lib/greendocs"
import { useLembrado } from "@/lib/lembrar"
import { curvaDoProjeto, previsaoEstouro } from "@/lib/sap-serie"
import { useSerieSap } from "@/lib/useSerieSap"
import { Elo, LinkFast } from "./Links"
import { rotaOs } from "@/lib/links"
import { Trilha } from "./Trilha"
import { NomePessoa } from "./NomePessoa"
import { data, dataHora, dinheiroNaMoeda, textoUsd } from "@/lib/format"
import { barraDinheiro, barraPrazo, situacaoTermos } from "@/lib/cabecalhoProjeto"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import {
  CampoData, CampoLista, CampoNumero, CampoOpcao, CampoTexto, Carregando, Dias, Kpi, KpiUsd, Pilula, Secao, ValorUsd, Vazio,
} from "./comum"
import { ir } from "@/lib/rota"
import { demandasDoProjeto } from "@/lib/demandas"
import { useVinculosDemandas } from "@/lib/useVinculosDemandas"
import { EditarDemanda } from "./EditarDemanda"
import { CartaoDemanda } from "./DemandasView"
import { slugAba } from "@/lib/projetosLista"
import { alertasDoProjeto, rcsEmAprovacao, type AbaDestino } from "@/lib/atencaoProjeto"
import { frentesDoProjeto, type IdFrente, type NormaLida } from "@/lib/frentesProjeto"
import { documentosDaNorma, etapaDoProjeto } from "@/lib/normaProjeto"
import { arquivosProjeto } from "@/lib/api"
import { TrilhaNorma } from "./projeto/TrilhaNorma"
import { FrentesProjeto } from "./projeto/FrentesProjeto"
import { MateriaisProjeto } from "./projeto/MateriaisProjeto"
import { EapProjeto } from "./projeto/EapProjeto"
import { chegadasDoProjeto } from "@/lib/chegadas"
import type { PrevisaoSaldo } from "@/lib/saudeProjeto"
import { PainelAtencao } from "./projeto/PainelAtencao"
import { CurvaSProjeto } from "./projeto/CurvaSProjeto"
import { CurvaFinanceiraProjeto } from "./projeto/CurvaFinanceiraProjeto"
import { RcsEmAprovacao } from "./projeto/RcsEmAprovacao"
import { datasDoCronograma } from "@/lib/reportMensal"
import { CampoCronograma, CampoPasta } from "./CampoCronograma"
import { OrganogramaProjeto } from "./OrganogramaProjeto"
import { AppsDoProjeto } from "./AppsProjeto"
import { dadosAtaImplantacao } from "@/lib/implantacao"
import { lerCronogramaLigado } from "@/lib/cronograma"
import { ListaTarefas, NovaTarefa } from "./TarefasView"
import { abaPreguicosa } from "@/lib/abaPreguicosa"
import { BlocoDocumentos } from "./projeto/BlocoDocumentos"
import { BlocoFinanceiro } from "./projeto/BlocoFinanceiro"
import { BlocoZeev } from "./projeto/BlocoZeev"
import { LinhaDoTempoProjeto } from "./projeto/LinhaDoTempoProjeto"
import { irParaCampo } from "./projeto/irParaCampo"
import { docsParados } from "@/lib/projetosHoje"
import { MudancasProjeto } from "./MudancasProjeto"
import { FisicoFinanceiroProjeto } from "./FisicoFinanceiro"
import { ABAS_PROJETO, SECOES_PROJETO, rotuloAbaProjeto, secaoDaAba, type AbaProjeto, vizinhaNaSecao } from "@/lib/secoesProjeto"
import { rotulo } from "@/lib/configPublica"

export { BlocoDocumentos, BlocoFinanceiro }

const MapaDoProjeto = abaPreguicosa(() => import("./ReunioesView").then(m => ({ default: m.MapaDoProjeto })))

// quadro branco (Excalidraw): só baixa quando a aba abre; as fontes vêm da própria Central (public/excalidraw)
const QuadroProjeto = abaPreguicosa(() => {
  ;(window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = "/excalidraw/"
  return import("./QuadroProjeto").then(m => ({ default: m.QuadroProjeto }))
})

// as abas e as 5 seções que as agrupam vêm de lib/secoesProjeto (04/12/2026); o endereço de cada aba não mudou
const ABAS = ABAS_PROJETO
// endereços antigos das abas (links já mandados, linha do tempo) continuam abrindo a aba certa
const ABA_ANTIGA: Record<string, AbaProjeto> = { documentos: "GreenDocs" }
type Aba = AbaProjeto

// a sub-aba vive na URL (#/projeto/p_x/financeiro): voltar, recarregar e mandar o link funcionam (slugAba em lib/projetosLista)

export function ProjetoPagina({ id, sub }: { id: string; sub?: string }) {
  // seletores: a página só redesenha quando projetos, tarefas ou snapshots mudam (não a cada tique da store)
  const { projetos, tarefas, snaps, salvar, remover } = useCentral(useShallow(s => ({ projetos: s.projetos, tarefas: s.tarefas, snaps: s.snaps, salvar: s.salvar, remover: s.remover })))
  const salvando = useCentral(s => s.salvando)
  const apps = useCentral(s => s.apps)
  const aba: Aba = ABAS.find(a => slugAba(a) === sub) ?? ABA_ANTIGA[sub ?? ""] ?? "Resumo"
  const secao = secaoDaAba(aba)
  const setAba = (a: Aba) => ir(`/projeto/${id}${a === "Resumo" ? "" : `/${slugAba(a)}`}`)
  // celular (02/12/2026): as abas rolam de lado; a ativa sempre fica à vista
  useEffect(() => { document.getElementById(`aba-${slugAba(aba)}`)?.scrollIntoView({ inline: "nearest", block: "nearest" }) }, [aba])
  const p = projetos.find(x => x.id === id)
  // uma vez por snapshot, não a cada render (a página redesenha a cada tecla nos campos)
  const fin = useMemo(() => (p ? financeiroDoProjeto(p, snaps.sap) : null), [p, snaps.sap])
  const docs = useMemo(() => (p ? docsDoProjeto(p, snaps.greendocs) : []), [p, snaps.greendocs])
  const zeev = useMemo(() => (p && fin ? zeevDoProjeto(p, snaps.zeev, fin.rcs) : []), [p, fin, snaps.zeev])
  // previsão de estouro (ritmo dos últimos 60 dias): o semáforo de custo acende antes de passar do orçamento
  const { dados: serieSap } = useSerieSap(snaps.sap?.coletadoEm ?? "")
  const previsao = useMemo(() => (p ? previsaoEstouro(curvaDoProjeto(serieSap, p)) : null), [serieSap, p])
  const saude = useMemo(() => (p && fin ? saudeProjeto(p, { fin, docs, tarefas, previsao }) : null), [p, fin, docs, tarefas, previsao])
  // arquivos novos ou alterados desde a última visita à aba Arquivos (número no nome da aba)
  const novidadesArquivos = useNovidadesArquivos(id, p?.pasta, aba)
  const apresentacao = useApresentacao()
  const favorito = useFavoritos().includes(id)
  // formulário das propriedades: fechado por padrão, abre pelo "Editar dados" (faixa de identidade, 05/11/2026)
  const [editando, setEditando] = useState(false)
  useEffect(() => {
    const abrir = () => setEditando(true)
    window.addEventListener("central:editar-dados", abrir)
    return () => window.removeEventListener("central:editar-dados", abrir)
  }, [])
  // abriu o projeto: entra nos "últimos abertos" (busca e lista de Projetos)
  useEffect(() => { if (p) registrarRecente(id) }, [id, p])
  // Shift+P liga e desliga o modo apresentação (fora de campo de texto e de diálogo)
  const alternarApresentacao = apresentacao.alternar
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== "P" || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return
      const alvo = e.target as HTMLElement
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName) || alvo.isContentEditable || document.querySelector("[role=dialog]")) return
      e.preventDefault()
      void alternarApresentacao()
    }
    window.addEventListener("keydown", tecla)
    return () => window.removeEventListener("keydown", tecla)
  }, [alternarApresentacao])
  // apresentando: ← e → passam pelas seções do projeto (fora de campo de texto e de diálogo)
  useEffect(() => {
    if (!apresentacao.ativo) return
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return
      const alvo = e.target as HTMLElement
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName) || alvo.isContentEditable || alvo.closest("[role=tablist]") || document.querySelector("[role=dialog]")) return
      e.preventDefault()
      const atual = ABAS.find(a => slugAba(a) === sub) ?? ABA_ANTIGA[sub ?? ""] ?? "Resumo"
      const prox = ABAS[(ABAS.indexOf(atual) + (e.key === "ArrowRight" ? 1 : ABAS.length - 1)) % ABAS.length]
      ir(`/projeto/${id}${prox === "Resumo" ? "" : `/${slugAba(prox)}`}`)
    }
    window.addEventListener("keydown", tecla)
    return () => window.removeEventListener("keydown", tecla)
  }, [apresentacao.ativo, id, sub])
  if (!p || !fin) return <Vazio>Projeto não encontrado. <button className="underline" onClick={() => ir("/projetos")}>Voltar</button></Vazio>

  // mudança de fase, ata de passagem e cronograma ligado ficam como marco na Linha do tempo
  const muda = (parcial: Partial<Projeto>) => salvar("projetos", { ...p, ...comMarcosDaMudanca(p, parcial), ...(parcial.fase && parcial.fase !== p.fase && !("etapaNorma" in parcial) ? { etapaNorma: undefined } : {}) }) // mudou a fase: a etapa da norma volta a seguir a fase
  const abertas = tarefas.filter(t => t.projetoId === p.id && t.status !== "Feito" && !t.descartada)
  const contagem: Partial<Record<Aba, number>> = {
    Equipe: (p.equipe ?? []).length,
    GreenDocs: docs.length,
    Tarefas: abertas.length,
    Financeiro: fin.rcsAbertas.length,
    Zeev: zeev.filter(z => z.aberta !== false).length,
    Arquivos: novidadesArquivos,
    APP: apps.filter(a => a.projetoId === p.id).length,
  }

  return (
    <SoltarArquivos p={p}>
    <div className="space-y-4">
      <Trilha passos={[{ rotulo: "Projetos", rota: "/projetos" }, { rotulo: p.nome, rota: `/projeto/${id}` }, ...(aba === "Resumo" ? [] : [{ rotulo: rotuloAbaProjeto(aba) }])]} />
      {/* faixa de identidade (05/11/2026): nome, PEP, fase, termos, prazo e dinheiro numa faixa só; o formulário abre no "Editar dados" */}
      <div className="rounded-xl border bg-card px-4 py-3">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
          <div className="min-w-72 flex-1">
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="sm" className="no-apresentar -ml-2 px-2" onClick={() => ir("/projetos")} title="Voltar para Projetos"><ArrowLeft className="size-4" /></Button>
              <button type="button" onClick={() => alternarFavorito(p.id)} aria-pressed={favorito}
                title={favorito ? "Tirar dos favoritos" : "Favoritar: fica no topo da lista de Projetos e da busca"} className="shrink-0 rounded p-1 hover:bg-accent">
                <Star className={cn("size-5", favorito ? "fill-[var(--status-warning)] text-[var(--status-warning)]" : "text-muted-foreground")} />
              </button>
              <CampoTexto valor={p.nome} aoSalvar={v => muda({ nome: v || "Sem nome" })} className="font-[var(--font-brand)] text-2xl font-extrabold" />
            </div>
            <p className="px-1.5 text-sm text-muted-foreground">
              {p.pep && `PEP ${p.pep}`}{p.pep && p.fast && " · "}{p.fast && <LinkFast numero={p.fast} />}{(p.pep || p.fast) && p.responsavel && " · "}{p.responsavel && <NomePessoa nome={p.responsavel} cadastravel={false} />}{!p.pep && !p.fast && !p.responsavel && "sem PEP, FAST e responsável"}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 px-1.5">
              {p.fase && <Pilula texto={p.fase} className="bg-[var(--green-050)] text-[var(--green-900)]" />}
              {p.status && <Pilula texto={p.status} />}
              {p.prioridade && <Pilula texto={p.prioridade} />}
              {p.arquivado && <Pilula texto="Arquivado" />}
              <TermosBolinhas p={p} />
              <span className="ml-1 text-xs text-muted-foreground" aria-live="polite" title="Cada campo é gravado ao sair dele; a versão anterior fica no Histórico">
                {salvando > 0 ? "salvando..." : `salvo ${new Date(p.atualizadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`}
              </span>
            </div>
          </div>
          <BarrasProjeto p={p} fin={fin} />
          <div className="flex items-center gap-2">
            {apresentacao.ativo ? (
              <Button variant="outline" size="sm" onClick={apresentacao.sair} title="Sair do modo apresentação (Esc)"><Minimize2 className="size-4" />Sair</Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => void apresentacao.alternar()} title="Tela cheia para reunião: ← e → passam pelas seções, Esc sai">
                <MonitorPlay className="size-4" />Apresentar
              </Button>
            )}
            <Button variant={editando ? "default" : "outline"} size="sm" className="no-apresentar" onClick={() => setEditando(v => !v)} aria-expanded={editando}
              title="Status, fase, datas, PEPs, cronograma, pasta e alocados do projeto">
              <Pencil className="size-4" />{editando ? "Fechar dados" : "Editar dados"}
            </Button>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="no-apresentar px-2" title="Mais: passagem para implantação, arquivar, excluir"><MoreHorizontal className="size-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-64">
                <div className="p-1 [&>button]:w-full [&>button]:justify-start"><BotaoPassagem p={p} muda={muda} /></div>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => muda({ arquivado: !p.arquivado })} className="gap-2"><Archive className="size-4" />{p.arquivado ? "Desarquivar" : "Arquivar"}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { remover("projetos", p.id); ir("/projetos") }}
                  className="gap-2 text-destructive"><Trash2 className="size-4" />Excluir</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>

      {editando && <div className="no-apresentar"><Propriedades p={p} muda={muda} /></div>}

      {/* fica presa logo abaixo da barra da Central ao rolar: nome, semáforo e as seções sempre à mão */}
      <div className="sticky top-[var(--altura-topo,0px)] z-30 -mx-3 border-b bg-muted/95 px-3 pt-2 backdrop-blur lg:-mx-4 lg:px-4">
      <div className="flex flex-wrap items-center gap-x-3">
      <p className="hidden max-w-[20ch] truncate font-[var(--font-brand)] text-sm font-extrabold xl:block" title={p.nome}>{p.nome}</p>
      {/* abas acessíveis: setas andam entre elas, só a ativa entra no Tab, cada uma aponta o seu painel */}
      <nav className="flex min-w-0 flex-1 gap-x-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] md:flex-wrap md:overflow-visible" role="tablist" aria-label="Seções do projeto"
        onKeyDown={e => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return
          e.preventDefault()
          const prox = ABAS[(ABAS.indexOf(aba) + (e.key === "ArrowRight" ? 1 : ABAS.length - 1)) % ABAS.length]
          setAba(prox)
          requestAnimationFrame(() => document.getElementById(`aba-${slugAba(prox)}`)?.focus())
        }}>
        {/* 5 seções (04/12/2026); a de uma aba só (Situação) é a própria aba */}
        {SECOES_PROJETO.map(s => {
          const ativa = s === secao
          const total = s.abas.reduce((n: number, a: Aba) => n + (contagem[a] ?? 0), 0)
          const unica = s.abas.length === 1
          return (
            <button key={s.nome} id={unica ? `aba-${slugAba(s.abas[0])}` : `secao-${slugAba(s.nome)}`} type="button" role="tab" aria-selected={ativa}
              aria-controls={unica ? `painel-${slugAba(s.abas[0])}` : "abas-da-secao"} tabIndex={ativa ? 0 : -1} onClick={() => { if (!ativa) setAba(s.abas[0]) }}
              className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold transition-colors",
                ativa ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {s.nome}
              {total ? <span className="ml-1.5 rounded-full bg-secondary px-1.5 text-xs">{total}</span> : null}
            </button>
          )
        })}
      </nav>
      {saude && <div className="shrink-0 pb-1"><Semaforo compacto saude={saude} aoClicar={k => setAba(k === "prazo" ? "Resumo" : k === "custo" || k === "rcs" ? "Financeiro" : k === "docs" ? "GreenDocs" : "Tarefas")} /></div>}
      </div>
      {/* as abas da seção aberta: os mesmos nomes e endereços de antes, só as que pertencem a ela */}
      {secao.abas.length > 1 && (
        <div id="abas-da-secao" className="flex gap-x-1 overflow-x-auto overflow-y-hidden pb-1.5 pt-1 [scrollbar-width:none]" role="tablist" aria-label={secao.nome}
          onKeyDown={e => {
            if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return
            e.preventDefault()
            const prox = vizinhaNaSecao(aba, e.key === "ArrowRight" ? 1 : -1)
            setAba(prox)
            document.getElementById(`aba-${slugAba(prox)}`)?.focus()
          }}>
          {secao.abas.map((a: Aba) => (
            <button key={a} id={`aba-${slugAba(a)}`} type="button" role="tab" aria-selected={aba === a} aria-controls={`painel-${slugAba(a)}`} tabIndex={aba === a ? 0 : -1} onClick={() => setAba(a)}
              className={cn("whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition-colors",
                aba === a ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground")}>
              {rotuloAbaProjeto(a)}
              {contagem[a] ? <span className={cn("ml-1.5 rounded-full px-1.5", aba === a ? "bg-primary-foreground/20" : "bg-secondary")}>{contagem[a]}</span> : null}
            </button>
          ))}
        </div>
      )}
      </div>

      <div role="tabpanel" id={`painel-${slugAba(aba)}`} aria-labelledby={`aba-${slugAba(aba)}`}>
        {aba === "Resumo" && <Resumo key={p.id} p={p} fin={fin} docs={docs} zeev={zeev} previsao={previsao} muda={muda} irPara={setAba} />}
        {aba === "Cadastro" && <Cadastro p={p} fin={fin} docs={docs} muda={muda} />}
        {aba === "Mapa" && <Suspense fallback={<Carregando tipo="cartoes" rotulo="Carregando o mapa" />}><MapaDoProjeto p={p} /></Suspense>}
        {aba === "Quadro" && <Suspense fallback={<Carregando tipo="cartoes" rotulo="Carregando o quadro" />}><QuadroProjeto key={p.id} p={p} /></Suspense>}
        {aba === "Equipe" && <OrganogramaProjeto p={p} muda={muda} />}
        {aba === "Financeiro" && <BlocoFinanceiro p={p} fin={fin} />}
        {aba === "Materiais" && <MateriaisProjeto p={p} muda={muda} pedidos={fin.pedidos} />}
        {aba === "Zeev" && <BlocoZeev p={p} zeev={zeev} />}
        {aba === "GreenDocs" && <BlocoDocumentos p={p} docs={docs} />}
        {aba === "Mudanças" && <MudancasProjeto p={p} />}
        {aba === "APP" && <AppsDoProjeto p={p} />}
        {aba === "Arquivos" && <ArquivosProjeto key={p.id} p={p} />}
        {aba === "Tarefas" && <BlocoTarefas p={p} tarefas={tarefas} />}
        {aba === "Linha do tempo" && <LinhaDoTempoProjeto p={p} />}
      </div>
    </div>
    </SoltarArquivos>
  )
}

// --- Tarefas -----------------------------------------------------------------

/** Tarefas do projeto; as concluídas só aparecem se pedir (o contador da sub-aba conta as abertas). */
function BlocoTarefas({ p, tarefas }: { p: Projeto; tarefas: Tarefa[] }) {
  const [comConcluidas, setComConcluidas] = useLembrado("projeto-tarefas-concluidas", false)
  const doProjeto = tarefas.filter(t => t.projetoId === p.id && !t.descartada)
  const concluidas = doProjeto.filter(t => t.status === "Feito").length
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1"><NovaTarefa projetoId={p.id} /></div>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={comConcluidas} onChange={e => setComConcluidas(e.target.checked)} /> mostrar concluídas ({concluidas})
        </label>
      </div>
      <ListaTarefas mostrarProjeto={false} tarefas={comConcluidas ? doProjeto : doProjeto.filter(t => t.status !== "Feito")} vazio={concluidas && !comConcluidas ? "Nada pendente; as concluídas estão escondidas." : "Nenhuma tarefa neste projeto."} />
    </div>
  )
}

/** Os 3 termos do ciclo (TAP, TRP, TEP) em bolinhas; o detalhe (documento, etapa, com quem) ao passar o mouse. */
function TermosBolinhas({ p }: { p: Projeto }) {
  const snaps = useCentral(s => s.snaps)
  const cor = { ok: "bg-[var(--marca-verde)]", andamento: "bg-[var(--status-warning)]", nao: "border border-muted-foreground/50 bg-transparent" } as const
  return (
    <span className="ml-1 inline-flex items-center gap-2.5 rounded-full border px-2.5 py-0.5 text-xs">
      {situacaoTermos(termosDoProjeto(p, snaps.greendocs)).map(t => (
        <span key={t.sigla} className="inline-flex items-center gap-1" title={`${t.nome} (${t.sigla})\n${t.detalhe}`}>
          <span className={cn("inline-block size-2.5 rounded-full", cor[t.situacao])} />
          <span className={cn("font-semibold", t.situacao === "nao" && "text-muted-foreground")}>{t.sigla}</span>
        </span>
      ))}
    </span>
  )
}

/** Duas barras finas: prazo (quanto do tempo já passou) e dinheiro (realizado + compromisso no orçamento). */
function BarrasProjeto({ p, fin }: { p: Projeto; fin: Financeiro }) {
  const prazo = barraPrazo(p.inicio, p.fim, hojeISO())
  const din = fin.temDados ? barraDinheiro(fin) : null
  const moeda = fin.moeda || "USD"
  // US$ com o R$ no mouse (30/11/2026)
  const usdBrl = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  const txt = (n: number) => textoUsd(dinheiroNaMoeda(n, moeda, usdBrl))
  return (
    <div className="w-72 space-y-2 text-xs">
      <div>
        <p className="flex justify-between gap-2"><span className="text-muted-foreground">Prazo</span>
          <span className="font-semibold tabular-nums">{p.inicio ? data(p.inicio) : "?"} → {p.fim ? data(p.fim) : "?"}</span></p>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-secondary" title={prazo ? `${prazo.pct}% do prazo já passou` : "Sem datas de início e fim"}>
          {prazo && <div className={cn("h-full rounded-full", prazo.atrasado ? "bg-destructive" : "bg-[var(--marca-verde)]")} style={{ width: `${prazo.pct}%` }} />}
        </div>
        {prazo && <p className={cn("mt-0.5 text-right text-2xs", prazo.atrasado ? "text-destructive" : "text-muted-foreground")}>{prazo.atrasado ? `atrasado ${-prazo.faltam} d` : `faltam ${prazo.faltam} d`}</p>}
      </div>
      <div>
        <p className="flex justify-between gap-2"><span className="text-muted-foreground">Orçamento {fin.budget ? <ValorUsd valor={fin.budget} moeda={moeda} usdBrl={usdBrl} /> : "-"}</span>
          {din && <span className={cn("font-semibold tabular-nums", din.estourou ? "text-destructive" : "text-[var(--marca-verde-escuro)]")}>Saldo <ValorUsd valor={fin.saldo} moeda={moeda} usdBrl={usdBrl} /></span>}</p>
        <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-secondary"
          title={din ? `Realizado ${txt(fin.real)} (${din.realPct}%) · Compromissado ${txt(fin.compromisso)} (${din.comprPct}%)` : "Sem dados do SAP"}>
          {din && <><div className="h-full bg-[var(--marca-verde-escuro)]" style={{ width: `${din.realPct}%` }} /><div className="h-full bg-[var(--marca-lima)]" style={{ width: `${din.comprPct}%` }} /></>}
        </div>
        {din && <p className="mt-0.5 text-right text-2xs text-muted-foreground">Realizado {din.realPct}% · Compromissado {din.comprPct}%</p>}
      </div>
    </div>
  )
}

function Prop({ rotulo, children, dica }: { rotulo: string; children: React.ReactNode; dica?: string }) {
  return (
    <div role="group" aria-label={rotulo} data-prop={rotulo} className="grid grid-cols-[minmax(6rem,8.5rem)_1fr] items-center gap-1" title={dica}>
      <span className="text-xs font-semibold text-muted-foreground"><ComSiglas texto={rotulo} /></span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/**
 * Passagem para a implantação: gera a ata do KOM interno (modelo da Engenharia) preenchida com o
 * que a Central sabe, grava na pasta do projeto (13 – Implantação), baixa e passa o projeto para Execução.
 */
function BotaoPassagem({ p, muda }: { p: Projeto; muda: (x: Partial<Projeto>) => void }) {
  const snaps = useCentral(s => s.snaps)
  const pessoas = useCentral(s => s.pessoas)
  const [gerando, setGerando] = useState(false)
  async function gerar() {
    if (!p.pasta) { toast.error("Ligue a pasta do projeto (OneDrive) nas propriedades do projeto antes de gerar a ata."); return }
    setGerando(true)
    try {
      // o cronograma ligado dá os marcos (Data Book, Aceite Final); sem ele a ata sai sem esses
      const crono = p.cronograma ? await lerCronogramaLigado(p.id, p.cronograma).catch(() => undefined) : undefined
      const hoje = hojeISO()
      const { celulas } = dadosAtaImplantacao(p, snaps, crono, hoje, pessoas)
      const { blob, nome, caminho } = await api.ataImplantacao(p.id, { celulas, hoje })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url; a.download = nome; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
      muda({ fase: "Execução", passagemImplantacao: hoje })
      toast.success(`Ata gravada em ${caminho}. Projeto passou para Execução.`)
    } catch (e) { toast.error(`Ata não gerada: ${(e as Error).message}`) } finally { setGerando(false) }
  }
  // verde quando o checklist da passagem está completo (não bloqueia: só mostra o que falta)
  const gate = gatePassagem(p, { termos: termosDoProjeto(p, snaps.greendocs), orcamento: financeiroDoProjeto(p, snaps.sap).budget })
  const faltando = gate.itens.filter(i => !i.ok).map(i => `• ${i.texto}`).join("\n")
  return (
    <Button variant={gate.pronto && !p.passagemImplantacao ? "default" : "outline"} size="sm" onClick={gerar} disabled={gerando}
      title={p.passagemImplantacao ? `Passado para a implantação em ${data(p.passagemImplantacao)}. Clique para gerar a ata de novo.`
        : gate.pronto ? "Checklist da passagem completo. Gera a ata do KOM interno (modelo da Engenharia) preenchida e passa o projeto para Execução"
          : `Falta no checklist da passagem (${gate.faltam}):\n${faltando}\n\nDá para gerar a ata assim mesmo.`}>
      <FileSpreadsheet className="size-4" />{gerando ? "Gerando a ata..." : p.passagemImplantacao ? `Gerar de novo a ata (${data(p.passagemImplantacao)})` : "Passagem para implantação"}
    </Button>
  )
}

function Propriedades({ p, muda }: { p: Projeto; muda: (x: Partial<Projeto>) => void }) {
  const snaps = useCentral(s => s.snaps)
  // responsável sai do cadastro de pessoas (decisão de 11/11/2026); o nome já gravado no projeto fica na lista mesmo fora do cadastro
  const pessoasCadastro = useCentral(s => s.pessoas)
  const opcoesResponsavel = useMemo(() => {
    const nomes = pessoasCadastro.map(x => x.nome).sort((a, b) => a.localeCompare(b, "pt-BR"))
    return p.responsavel && !nomes.includes(p.responsavel) ? [p.responsavel, ...nomes] : nomes
  }, [pessoasCadastro, p.responsavel])
  // com cronograma ligado, início e fim vêm da linha de base dele (e se atualizam quando o .mpp muda)
  const [datasLidas, setDatasCrono] = useState<ReturnType<typeof datasDoCronograma> & { arquivo?: string }>()
  useEffect(() => {
    if (!p.cronograma) return
    let vivo = true
    const arquivo = p.cronograma
    lerCronogramaLigado(p.id, arquivo, () => vivo).then(r => { if (vivo && r.arquivo === arquivo) setDatasCrono({ ...datasDoCronograma(r), arquivo: r.arquivo }) }).catch(() => { /* sem MPXJ ou arquivo fora: fica o cadastrado */ })
    return () => { vivo = false }
  }, [p.id, p.cronograma])
  // só vale o resumo do cronograma que está ligado agora
  const datasCrono = p.cronograma && datasLidas?.arquivo === p.cronograma ? datasLidas : undefined
  useEffect(() => {
    if (!datasCrono) return
    const novo: Partial<Projeto> = {}
    if (datasCrono.inicio && datasCrono.inicio !== p.inicio) novo.inicio = datasCrono.inicio
    if (datasCrono.fim && datasCrono.fim !== p.fim) novo.fim = datasCrono.fim
    if (Object.keys(novo).length) muda(novo)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- muda é recriada a cada render; roda quando as datas mudam
  }, [datasCrono, p.cronograma, p.inicio, p.fim])
  const dicaData = datasCrono ? `Vem do cronograma ${datasCrono.arquivo} (${datasCrono.deLinhaDeBase ? "linha de base" : "sem linha de base: datas atuais"}); muda quando o cronograma mudar.` : undefined
  const alocados = useMemo(() => {
    const m = new Map<string, AlocadoProjeto>()
    for (const a of [...(snaps.alocados?.projetos ?? []), ...(snaps.alocados?.backlog ?? []), ...(snaps.alocados?.concluidos ?? [])]) if (!m.has(a.id)) m.set(a.id, a)
    return [...m.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
  }, [snaps.alocados])
  return (
    <div className="grid gap-x-8 gap-y-0.5 rounded-xl border bg-card p-3 md:grid-cols-2 xl:grid-cols-3">
      <Prop rotulo="Status"><CampoOpcao valor={p.status} opcoes={STATUS_PROJETO} aoSalvar={v => muda({ status: v })} /></Prop>
      <Prop rotulo="Fase"><CampoOpcao valor={p.fase} opcoes={FASES} aoSalvar={v => muda({ fase: v })} /></Prop>
      <Prop rotulo="Responsável" dica="Escolha no cadastro de pessoas (Projetos > Pessoas). O nome que já estava gravado continua na lista.">
        <CampoOpcao valor={p.responsavel} opcoes={opcoesResponsavel} vazio="vazio" aoSalvar={v => muda({ responsavel: v || undefined })} />
      </Prop>
      <Prop rotulo="Área"><CampoTexto valor={p.area} placeholder="vazio" aoSalvar={v => muda({ area: v || undefined })} /></Prop>
      <Prop rotulo="FAST (EngV10)"><CampoNumero inteiro valor={p.fast} aoSalvar={v => muda({ fast: v })} /></Prop>
      <Prop rotulo="PEP" dica="Ex.: 504-E.99.9.00001. O saldo e as RCs vêm deste PEP e dos filhos."><CampoTexto valor={p.pep} placeholder="504-E.xx.x.xxxxx" className="font-mono" aoSalvar={v => muda({ pep: v.trim() || undefined })} /></Prop>
      <Prop rotulo="PEPs filhos"><CampoLista valor={p.pepsFilhos} placeholder="separe por vírgula" className="font-mono" aoSalvar={v => muda({ pepsFilhos: v })} /></Prop>
      <Prop rotulo="Orçamento (US$)" dica="Se vazio, usa o orçamento do PEP no SAP."><CampoNumero valor={p.budget} aoSalvar={v => muda({ budget: v })} /></Prop>
      <Prop rotulo="Início" dica={dicaData}><CampoData valor={p.inicio} aoSalvar={v => muda({ inicio: v })} />{datasCrono?.inicio && <span className="ml-1 text-2xs text-muted-foreground">{datasCrono.deLinhaDeBase ? "linha de base" : "cronograma"}</span>}</Prop>
      <Prop rotulo="Fim" dica={dicaData}><CampoData valor={p.fim} aoSalvar={v => muda({ fim: v })} />{datasCrono?.fim && <span className="ml-1 text-2xs text-muted-foreground">{datasCrono.deLinhaDeBase ? "linha de base" : "cronograma"}</span>}</Prop>
      <Prop rotulo="Cronograma" dica="O .mpp do projeto na pasta da carteira (só os nomes aparecem; a Central abre apenas o ligado). Dele vêm o avanço físico do report e o início/fim pela linha de base.">
        <CampoCronograma p={p} aoMudar={v => muda({ cronograma: v })} />
      </Prop>
      <Prop rotulo="Pasta (OneDrive)" dica="A pasta do projeto na pasta de projetos do OneDrive da empresa. A ata de passagem para a implantação é gravada na subpasta 13 – Implantação.">
        <CampoPasta p={p} aoMudar={v => muda({ pasta: v })} />
      </Prop>
      <Prop rotulo="Centros de custo" dica="Para RCs pagas por CC no Zeev."><CampoLista valor={p.centrosCusto} placeholder="separe por vírgula" aoSalvar={v => muda({ centrosCusto: v })} /></Prop>
      <Prop rotulo={`Alocados (${rotulo("contratada")})`} dica={`Projetos do portal dos Alocados que fazem parte deste projeto: aparecem no Resumo como Equipe ${rotulo("contratada")}.`}>
        <CampoAlocados valor={p.alocadosIds} opcoes={alocados} aoSalvar={v => muda({ alocadosIds: v.length ? v : undefined })} />
      </Prop>
    </div>
  )
}

/** Ids dos projetos do portal dos Alocados: pílulas com o nome e um seletor para acrescentar. */
function CampoAlocados({ valor, opcoes, aoSalvar }: { valor?: string[]; opcoes: AlocadoProjeto[]; aoSalvar: (v: string[]) => void }) {
  const ids = valor ?? []
  const nome = (id: string) => opcoes.find(a => a.id === id || a.codigo === id)?.nome ?? `#${id}`
  const livres = opcoes.filter(a => !ids.includes(a.id) && !(a.codigo && ids.includes(a.codigo)))
  return (
    <div className="flex flex-wrap items-center gap-1 py-0.5">
      {ids.map(id => (
        <span key={id} className="inline-flex items-center gap-1 rounded-full border bg-card pl-2 pr-1 text-xs">
          {nome(id)}
          <button type="button" className="rounded-full p-0.5 text-muted-foreground hover:bg-secondary" aria-label={`Tirar ${nome(id)}`} title="Tirar deste projeto"
            onClick={() => aoSalvar(ids.filter(x => x !== id))}><X className="size-3" /></button>
        </span>
      ))}
      {livres.length > 0 ? (
        <select className="h-7 max-w-72 cursor-pointer rounded-md border bg-card px-1 text-xs" aria-label="Acrescentar projeto do portal dos Alocados" value=""
          onChange={e => e.target.value && aoSalvar([...ids, e.target.value])}>
          <option value="">{ids.length ? "acrescentar..." : "escolher no portal dos Alocados..."}</option>
          {livres.map(a => <option key={a.id} value={a.id}>{a.nome}{a.disciplina ? ` · ${a.disciplina}` : ""}{a.status ? ` · ${a.status}` : ""}</option>)}
        </select>
      ) : !opcoes.length && !ids.length ? <span className="text-xs text-muted-foreground">sem coleta dos Alocados</span> : null}
    </div>
  )
}

/** Resumo: recebe financeiro e documentos já calculados pela página (não refaz por render). */
function Resumo({ p, fin, docs, zeev, previsao, muda, irPara }: { p: Projeto; fin: Financeiro; docs: GdItem[]; zeev: ZeevItem[]; previsao: PrevisaoSaldo | null; muda: (x: Partial<Projeto>) => void; irPara: (a: Aba) => void }) {
  // Resumo de situação (04/12/2026): etapa da norma, onde agir, uma linha por frente; o que é de editar foi para a aba Cadastro
  const { snaps, tarefas } = useCentral(useShallow(s => ({ snaps: s.snaps, tarefas: s.tarefas })))
  const fast = fastDoProjeto(p, snaps.engv10)
  const emails = useMemo(() => emailsDoProjeto(p, snaps.outlook).slice(0, 5), [p, snaps.outlook])
  const compromissos = useMemo(() => { const hoje = hojeISO(); return compromissosDoProjeto(p, snaps.outlook).filter(c => c.inicio.slice(0, 10) >= hoje).slice(0, 5) }, [p, snaps.outlook])
  const abertas = tarefas.filter(t => t.projetoId === p.id && t.status !== "Feito" && !t.descartada)
  // sempre em US$ com o R$ no mouse (30/11/2026): carteira em R$ converte pela PTAX do dia
  const moeda = fin.moeda ?? "USD"
  const usdBrl = snaps.sap?.cambio?.usdBrl
  const pct = (v: number) => (fin.budget > 0 ? Math.round((v / fin.budget) * 100) : 0)
  // pastas do projeto (no PC direto, na nuvem pelo índice que o PC manda): a base dos documentos da norma
  const [pastas, setPastas] = useState<{ arquivos: { dir: string; modificado: string | null }[]; cortado: boolean } | "erro" | null>(null)
  useEffect(() => {
    if (!p.pasta) return
    let vivo = true
    arquivosProjeto(p.id).then(r => { if (vivo) setPastas(r) }).catch(() => { if (vivo) setPastas("erro") })
    return () => { vivo = false }
  }, [p.id, p.pasta])
  const etapa = etapaDoProjeto(p)
  const naoSeAplica = useMemo(() => p.pastasNaoSeAplica ?? [], [p.pastasNaoSeAplica])
  const norma: NormaLida | null = useMemo(() => (pastas && pastas !== "erro" && p.pasta
    ? { etapa, linhas: documentosDaNorma(pastas.arquivos, etapa, { naoSeAplica, estudoNoEngV10: !!fast }), cortado: pastas.cortado } : null), [pastas, p.pasta, etapa, naoSeAplica, fast])
  const semPastas = !p.pasta ? "Ligue a pasta do projeto (Editar dados) para a Central conferir" : pastas === "erro" ? "Não deu para ler a pasta do projeto agora" : "Lendo as pastas do projeto..."
  // o físico vem da curva S, que já lê o cronograma
  const [fisico, setFisico] = useState<AvancoFisico | null>(null)
  const alertas = useMemo(() => alertasDoProjeto({ p, fin, docs, tarefas, zeev, previsao, fisico, hoje: hojeISO(), norma: norma?.cortado ? null : norma?.linhas }), [p, fin, docs, tarefas, zeev, previsao, fisico, norma])
  const rcsAprovacao = useMemo(() => rcsEmAprovacao(fin.temDados ? fin.rcs : [], zeev, hojeISO()), [fin, zeev])
  const chegadas = useMemo(() => chegadasDoProjeto(fin.pedidos, snaps.sap?.statusPedidos), [fin.pedidos, snaps.sap?.statusPedidos])
  const pacotes = fisico && !("erro" in fisico) ? fisico.pacotes : undefined
  const frentes = useMemo(() => frentesDoProjeto({ norma, semPastas, docs, rcs: rcsAprovacao, fin, previsao, materiais: p.materiais?.itens, hoje: hojeISO(), chegadas, pacotes }), [norma, semPastas, docs, rcsAprovacao, fin, previsao, p.materiais, chegadas, pacotes])
  const irParaAlerta = (a: AbaDestino) => (a === "Resumo" ? document.getElementById("curva-s")?.scrollIntoView({ behavior: "smooth", block: "start" }) : irPara(a))
  const abrirFrente = (id: IdFrente) => id === "eap" ? document.getElementById("eap")?.scrollIntoView({ behavior: "smooth", block: "start" }) : irPara(id === "documentos" || id === "comissionamento" || id === "encerramento" ? "Arquivos" : id === "desenhos" ? "GreenDocs" : id === "tags" || id === "chegadas" ? "Materiais" : "Financeiro")
  return (
    <div className="space-y-4">
      <TrilhaNorma etapa={etapa} aoMudar={e => muda({ etapaNorma: e })} aoSeguirFase={p.etapaNorma ? () => muda({ etapaNorma: undefined }) : undefined} />
      <PainelAtencao alertas={alertas} irPara={irParaAlerta} />
      <FrentesProjeto frentes={frentes} norma={norma} naoSeAplica={naoSeAplica} aoMarcar={c => muda({ pastasNaoSeAplica: c })} aoAbrir={abrirFrente} />
          <div className="cp-cascata grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <KpiUsd rotulo="Orçamento" valor={fin.budget} moeda={moeda} usdBrl={usdBrl} />
            <KpiUsd rotulo="Realizado" valor={fin.temDados ? fin.real : 0} moeda={moeda} usdBrl={usdBrl} detalhe={fin.temDados ? `${pct(fin.real)}% do orçamento` : "sem coleta do SAP"} />
            <KpiUsd rotulo="Compromissado" valor={fin.temDados ? fin.compromisso : 0} moeda={moeda} usdBrl={usdBrl} detalhe={fin.temDados ? `${pct(fin.compromisso)}% do orçamento` : "sem coleta do SAP"} />
            <KpiUsd rotulo="Saldo" valor={fin.temDados ? fin.saldo : 0} moeda={moeda} usdBrl={usdBrl} tom={!fin.temDados ? "padrao" : fin.saldo < 0 ? "perigo" : "ok"} detalhe={fin.temDados ? undefined : "aguarda coleta do SAP"} />
            <Kpi rotulo="Docs parados 7+ dias" valor={docsParados(docs).length} tom={docs.some(d => (d.diasParado ?? 0) >= 15) ? "perigo" : "padrao"} detalhe={`${docs.length} pendentes no total`} />
          </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <CurvaSProjeto p={p} aoCarregar={setFisico} />
        <CurvaFinanceiraProjeto p={p} moeda={moeda} usdBrl={usdBrl} />
      </div>
      {pacotes && <EapProjeto pacotes={pacotes} hoje={hojeISO()} />}
          {fin.temDados && <FisicoFinanceiroProjeto p={p} fin={{ orcamento: fin.budget, realizado: fin.real, compromisso: fin.compromisso }} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <RcsEmAprovacao rcs={rcsAprovacao} usdBrl={usdBrl} />
          <Secao titulo="Documentos mais parados" acao={<Button variant="ghost" size="sm" onClick={() => irPara("GreenDocs")}>ver todos</Button>}>
            {docs.length ? (
              <ul className="cp-cascata space-y-1.5 text-sm">
                {docs.slice(0, 5).map(d => (
                  <li key={`${d.item}-${d.rev}`} className="flex items-center gap-2">
                    <Dias dias={d.diasParado} />
                    <button type="button" className="min-w-0 truncate text-left hover:text-primary hover:underline" title={`${d.titulo ?? d.item}${d.etapa ? ` · ${d.etapa}` : ""}`}
                      onClick={() => (d.docId ? ir(`/documentos/${d.docId}`) : irPara("GreenDocs"))}>
                      <b>{d.item}</b> com {d.comQuem ?? "?"}
                    </button>
                  </li>
                ))}
              </ul>
            ) : <Vazio acao={p.pep ? undefined : { rotulo: "Preencher o PEP", onClick: () => irParaCampo("PEP") }}>{p.pep ? "Nenhum documento pendente." : "Cadastre o PEP para ligar os documentos do GreenDocs."}</Vazio>}
          </Secao>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Secao titulo="Próximas tarefas" acao={<Button variant="ghost" size="sm" onClick={() => irPara("Tarefas")}>ver todas</Button>}>
          <ListaTarefas mostrarProjeto={false} tarefas={abertas.slice(0, 6)} vazio="Nada pendente." />
        </Secao>
        {(emails.length > 0 || compromissos.length > 0) && (
          <Secao titulo="E-mails e agenda">
            <ul className="cp-cascata space-y-1.5 text-sm">
              {compromissos.map(c => (
                <li key={c.id} className="flex items-start gap-2" title={c.participantes}>
                  <span className="w-24 shrink-0 text-xs tabular-nums text-muted-foreground">{dataHora(c.inicio)}</span>
                  <span className="min-w-0 truncate"><b>Reunião:</b> {c.assunto ?? "(sem assunto)"}{c.teams && <span className="ml-1 text-xs text-muted-foreground">Teams</span>}</span>
                </li>
              ))}
              {emails.map(e => (
                <li key={e.id} className="flex items-start gap-2" title={e.previa}>
                  <span className="w-24 shrink-0 text-xs tabular-nums text-muted-foreground">{data(e.recebido)}</span>
                  <span className="min-w-0 truncate"><b>{e.de ?? "?"}:</b> {e.assunto ?? "(sem assunto)"}{e.lido === false && <span className="ml-1 rounded bg-accent px-1 text-xs">não lido</span>}</span>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-muted-foreground">Ligados pelo nome, código, PEP ou FAST no assunto ou na prévia.</p>
          </Secao>
        )}
      </div>
    </div>
  )
}

/** O que é de editar ou de consulta do projeto (04/12/2026): saiu do Resumo, que ficou só com a situação. */
function Cadastro({ p, fin, docs, muda }: { p: Projeto; fin: Financeiro; docs: GdItem[]; muda: (x: Partial<Projeto>) => void }) {
  const snaps = useCentral(s => s.snaps)
  const fast = fastDoProjeto(p, snaps.engv10)
  const equipe = alocadosDoProjeto(p, snaps.alocados)
  const retrabalho = useMemo(() => retrabalhoPorEmpresa(docs).slice(0, 4), [docs])
  // checklist do próximo gate (o que a Central confere sozinha + o que é marcado à mão)
  const gate = useMemo(() => gateDoProjeto(p, { termos: termosDoProjeto(p, snaps.greendocs), orcamento: fin.budget }), [p, snaps.greendocs, fin.budget])
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
      <div className="space-y-4">
        <Secao titulo="Objetivos" acao={!p.objetivos && objetivoDoFast(fast) ? <span className="text-xs text-muted-foreground">vindo do FAST #{fast!.numero} no EngV10; edite para trocar</span> : undefined}>
          <CampoTexto multilinha valor={p.objetivos ?? objetivoDoFast(fast)} placeholder="Objetivos do projeto (vão no report mensal). Normalmente estão no TAP ou no business case do EngV10." aoSalvar={v => muda({ objetivos: v || undefined })} />
        </Secao>
        {gate && <ChecklistGate p={p} gate={gate} muda={muda} />}
        <SecaoDemandasDoProjeto projetoId={p.id} />{/* só aparece se houver demanda do sistema de demandas ligada a este projeto */}
        <Secao titulo="Descrição e escopo">
          <CampoTexto multilinha valor={p.descricao} placeholder="Objetivo, escopo, premissas, pontos de atenção..." aoSalvar={v => muda({ descricao: v || undefined })} />
        </Secao>
        {fast && (
          <Secao titulo={`FAST #${fast.numero} no EngV10`} acao={<Button variant="ghost" size="sm" onClick={() => ir(`/estudos/${fast.numero}`)}>abrir na aba Estudos</Button>}>
            <p className="text-sm"><b>{fast.titulo}</b></p>
            <p className="mt-1 text-sm text-muted-foreground">{[fast.status, fast.fase, fast.responsavel, fast.area].filter(Boolean).join(" · ")}</p>
            <p className="mt-1 text-sm">
              Orçamento no EngV10: <b>{fast.orcamento?.valor ? <ValorUsd valor={fast.orcamento.valor} moeda={fast.orcamento.moeda ?? "BRL"} usdBrl={snaps.sap?.cambio?.usdBrl} /> : "sem orçamento"}</b>
              {fast.orcamento?.status && <span className="text-muted-foreground"> ({fast.orcamento.status})</span>}
              {fast.nota !== undefined && <> · GUT <b>{fast.nota}</b></>}
              {" · "}Business case: {fast.businessCase ? <>{fast.businessCase.secoes.length} seções{fast.businessCase.status && ` · ${fast.businessCase.status}`}</> : "não cadastrado"}
            </p>
          </Secao>
        )}
        {equipe.length > 0 && (
          <Secao titulo={`Equipe ${rotulo("contratada")} (${equipe.length})`} acao={<span className="text-xs text-muted-foreground">portal dos Alocados{snaps.alocados && ` · ${data(snaps.alocados.data)}`}</span>}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase text-muted-foreground">
                  <tr><th className="py-1">Projeto no portal</th><th>Disciplina</th><th>Projetista</th><th>Status</th><th className="text-right">Avanço</th><th>Previsão</th></tr>
                </thead>
                <tbody className="cp-cascata">
                  {equipe.map(a => (
                    <tr key={a.id} className="border-t">
                      <td className="py-1 font-semibold"><Elo rota={rotaOs(a.id)} title="Abrir a OS nos Alocados">{a.nome}</Elo></td>
                      <td className="text-xs">{a.disciplina ?? "-"}</td>
                      <td className="text-xs">{a.projetista ?? "-"}</td>
                      <td className="text-xs">{a.status ?? "-"}</td>
                      <td className="text-right tabular-nums">{a.avanco !== undefined ? `${a.avanco}%` : "-"}</td>
                      <td className={cn("whitespace-nowrap text-xs", a.atrasado && "font-bold text-destructive")}>{data(a.previsao)}{a.atrasado && " · atrasado"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Secao>
        )}
      </div>
      <div className="space-y-4">
        <ArquivosFixos p={p} />{/* só aparece se houver arquivo fixado na aba Arquivos */}
        {retrabalho.length > 0 && (
          <Secao titulo="Retrabalho por empresa" acao={<span className="text-xs text-muted-foreground">revisões dos documentos pendentes</span>}>
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="py-1">Empresa</th><th className="text-right">Docs</th><th className="text-right" title="Média de revisões por documento">Rev. média</th><th className="text-right" title="Em correção, comentário ou reprovado">Reprov.</th></tr></thead>
              <tbody>{retrabalho.map(r => (
                <tr key={r.empresa} className="border-t">
                  <td className="max-w-40 truncate py-1 font-semibold" title={r.empresa}>{r.empresa}</td>
                  <td className="text-right tabular-nums">{r.itens}</td>
                  <td className={cn("text-right tabular-nums", r.revMedia >= 2 && "font-bold text-destructive")}>{r.revMedia}</td>
                  <td className={cn("text-right tabular-nums", r.reprovados > 0 && "text-destructive")}>{r.reprovados || "-"}</td>
                </tr>
              ))}</tbody>
            </table>
            </div>
          </Secao>
        )}
      </div>
    </div>
  )
}

/** Demandas do Quadro de Notas ligadas a este projeto (o vínculo é feito na aba de demandas). */
function SecaoDemandasDoProjeto({ projetoId }: { projetoId: string }) {
  const snap = useCentral(s => s.snaps.demandas)
  const { vinculos } = useVinculosDemandas()
  const lista = demandasDoProjeto(snap, vinculos, projetoId)
  const nomeProjeto = useCentral(s => s.projetos.find(p => p.id === projetoId)?.nome ?? "")
  const [editar, setEditar] = useState<string | null>(null)
  if (!lista.length) return null
  return (
    <Secao titulo={`Demandas ${rotulo("demandas")} (${lista.length})`} acao={<button className="text-xs underline" onClick={() => ir("/demandas")}>abrir a aba {rotulo("demandas")}</button>}>
      <div className="grid gap-2 md:grid-cols-2">{lista.map(d => <CartaoDemanda key={d.id} d={d} projetoId={projetoId} projetos={[]} aoEditar={() => setEditar(d.codigoDemanda || d.codigo)} />)}</div>
      {editar && <EditarDemanda codigo={editar} projetoCentral={nomeProjeto} aoFechar={() => setEditar(null)} />}
    </Secao>
  )
}
