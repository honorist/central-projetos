// APP (Análise de Problemas Potenciais, P-PC-0291 / FR-PC-0309): a aba APP do projeto (lista e
// preenchimento) e a tela com todas (Projetos > APPs). Pedido do usuário, 27/11/2026: cada projeto
// mostra as suas, um lugar mostra todas, e o Imprimir baixa o Excel no formato escolhido na hora
// (o FR-PC-0309 oficial ou o modelo da pasta App). O Excel é montado no servidor (server/app-xlsx.mjs).

import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowDown, ArrowLeft, ArrowUp, ChevronsLeft, ChevronsRight, FileSpreadsheet, GripVertical, Loader2, Paperclip, Plus, Printer, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useCentral } from "@/store/useCentral"
import { ir, useRota } from "@/lib/rota"
import { cn } from "@/lib/utils"
import { FASES_APP, type AnaliseApp, type LinhaApp, type Projeto } from "@/lib/tipos"
import { aplicarMelhoria, linhasDaSugestao, FORMATOS_APP, LIMITE_TRATAR, NIVEL_MAX, destinoAbaixo, destinoAcima, faixa, itensATratar, moverBloco, moverLinha, renumerar, naPrevencao, novaLinha, proximoNumero, pxg, semPrevencao, tituloApp, totalRisco, urlXlsxApp, type FormatoApp } from "@/lib/analiseApp"
import { membrosComFuncao } from "@/lib/pessoas"
import { paraBase64 } from "@/lib/soltar"
import { CampoData, CampoTexto, Secao, Vazio } from "./comum"
import { MelhorarRisco, SugerirRiscos } from "./AppIa"
import { Tabela } from "./tabela/Tabela"
import type { ColunaTabela } from "@/lib/tabela"

const campo = "w-full rounded-md border border-input bg-background px-2 py-1 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const COR_FAIXA = { B: "bg-[var(--marca-verde)] text-white", M: "bg-[#F2B705] text-black", A: "bg-destructive text-white" } as const

/** Texto de várias linhas que cresce com o conteúdo e grava ao sair do campo (Esc desfaz). */
function CampoArea({ valor, aoSalvar, placeholder, className }: { valor?: string; aoSalvar: (v: string) => void; placeholder?: string; className?: string }) {
  const [v, setV] = useState(valor ?? "")
  const [anterior, setAnterior] = useState(valor)
  if (valor !== anterior) { setAnterior(valor); setV(valor ?? "") }
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${el.scrollHeight + 2}px`
  }, [v])
  return (
    <textarea ref={ref} rows={1} aria-label={placeholder} placeholder={placeholder} value={v} className={cn(campo, "resize-none overflow-hidden", className)}
      onChange={e => setV(e.target.value)} onBlur={() => { if (v !== (valor ?? "")) aoSalvar(v) }}
      onKeyDown={e => { if (e.key === "Escape") setV(valor ?? "") }} />
  )
}

function Rotulo({ texto, dica, children, className }: { texto: string; dica?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-0.5 block text-xs font-semibold text-muted-foreground">{texto}{dica && <span className="ml-1 font-normal">({dica})</span>}</span>
      {children}
    </label>
  )
}

/** PxG com a cor da faixa do formulário (B verde, M amarelo, A vermelho). */
function SeloPxg({ valor }: { valor: number }) {
  const f = faixa(valor)
  if (!f) return <span className="text-muted-foreground">-</span>
  return <span className={cn("inline-flex min-w-9 justify-center rounded px-1.5 py-0.5 text-xs font-bold tabular-nums", COR_FAIXA[f])} title={f === "B" ? "Baixo (10 a 30)" : f === "M" ? "Médio (40 a 60)" : "Alto (70 a 100)"}>{valor}</span>
}

const urlAnexo = (appId: string, nome: string) => `/api/apps/${encodeURIComponent(appId)}/anexo/${encodeURIComponent(nome)}`

/**
 * Evidência anexada de um problema: os arquivos ficam no servidor (dados/apps-anexos/<APP>/) e a linha
 * guarda só os nomes. Clique abre (PDF e imagem na própria aba; o resto baixa); o x manda para a lixeira.
 */
function Anexos({ appId, nomes, aoMudar }: { appId: string; nomes: string[]; aoMudar: (nomes: string[]) => void }) {
  const [enviando, setEnviando] = useState(false)
  const entrada = useRef<HTMLInputElement>(null)
  const anexar = async (arquivos: FileList | null) => {
    if (!arquivos?.length) return
    setEnviando(true)
    const novos: string[] = []
    try {
      for (const f of arquivos) {
        const res = await fetch(`/api/apps/${encodeURIComponent(appId)}/anexo`, { method: "POST", headers: { "Content-Type": "application/json", "X-Central": "1" }, body: JSON.stringify({ nome: f.name, base64: await paraBase64(f) }), signal: AbortSignal.timeout(180000) })
        const corpo = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(corpo.erro ?? `Erro ${res.status}`)
        novos.push(corpo.nome)
      }
    } catch (e) {
      toast.error(`Não anexou: ${(e as Error).message}`)
    } finally {
      if (novos.length) aoMudar([...nomes, ...novos])
      setEnviando(false)
      if (entrada.current) entrada.current.value = ""
    }
  }
  const tirar = async (nome: string) => {
    try {
      const res = await fetch(urlAnexo(appId, nome), { method: "DELETE", headers: { "Content-Type": "application/json", "X-Central": "1" } })
      // 404 = o arquivo já não existe: sai da lista do mesmo jeito
      if (!res.ok && res.status !== 404) throw new Error((await res.json().catch(() => ({}))).erro ?? `Erro ${res.status}`)
      aoMudar(nomes.filter(n => n !== nome))
    } catch (e) {
      toast.error(`Não tirou o anexo: ${(e as Error).message}`)
    }
  }
  return (
    <div className="mt-1 space-y-1">
      {nomes.map(n => (
        <div key={n} className="flex items-center gap-1 rounded-md bg-secondary px-1.5 py-0.5 text-xs">
          <Paperclip className="size-3 shrink-0" />
          <a href={urlAnexo(appId, n)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate underline-offset-2 hover:underline" title={n}>{n}</a>
          <button type="button" className="rounded p-0.5 text-muted-foreground hover:text-destructive" title="Tirar este anexo" onClick={() => { void tirar(n) }}><X className="size-3" /></button>
        </div>
      ))}
      <input ref={entrada} type="file" multiple hidden onChange={e => { void anexar(e.target.files) }} />
      <button type="button" disabled={enviando} className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50" onClick={() => entrada.current?.click()}>
        {enviando ? <Loader2 className="size-3 animate-spin" /> : <Paperclip className="size-3" />}{enviando ? "Enviando" : "Anexar arquivo"}
      </button>
    </div>
  )
}

/** Baixa o Excel da APP no formato escolhido; espera a gravação pendente para o arquivo sair com o que está na tela. */
async function baixarXlsx(a: AnaliseApp, formato: FormatoApp) {
  for (let i = 0; i < 50 && useCentral.getState().salvando > 0; i++) await new Promise(r => setTimeout(r, 100))
  const res = await fetch(urlXlsxApp(a.id, formato), { headers: { "X-Central": "1" }, signal: AbortSignal.timeout(60000) })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).erro ?? `Erro ${res.status}`)
  const nome = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "APP.xlsx")
  const url = URL.createObjectURL(await res.blob())
  const link = document.createElement("a")
  link.href = url
  link.download = nome
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  return nome
}

/** Botão Imprimir: escolhe o formato na hora e baixa o Excel. */
function Imprimir({ a, compacto }: { a: AnaliseApp; compacto?: boolean }) {
  const [ocupado, setOcupado] = useState(false)
  const baixar = async (formato: FormatoApp) => {
    setOcupado(true)
    try { toast.success(`Baixado: ${await baixarXlsx(a, formato)}`) } catch (e) { toast.error(`Não gerou o Excel: ${(e as Error).message}`) } finally { setOcupado(false) }
  }
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant={compacto ? "outline" : "default"} disabled={ocupado} onClick={e => e.stopPropagation()}>
          {ocupado ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}Imprimir
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56" onClick={e => e.stopPropagation()}>
        <DropdownMenuLabel>Baixar o Excel no formato</DropdownMenuLabel>
        {FORMATOS_APP.map(f => (
          <DropdownMenuItem key={f.id} className="gap-2" onSelect={() => { void baixar(f.id) }}><FileSpreadsheet className="size-4" />{f.rotulo}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** "27/11/2026" (como a data da APP é gravada) vira "2026-11-27", que ordena certo e vira data no Excel; texto fora do padrão fica como está. */
const dataIso = (t?: string) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((t ?? "").trim()); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : (t || null) }

/** Tabela de APPs (a do projeto e a geral): uma linha por APP, clique abre para preencher. */
function TabelaApps({ apps, projetos }: { apps: AnaliseApp[]; projetos?: Projeto[] }) {
  // dentro do projeto, na ordem do número (a sequência é por projeto); na lista geral, a mais nova primeiro
  // (ordem que não é uma coluna: a lista entra já ordenada e a tabela só reordena se o usuário clicar num título)
  const ordenadas = useMemo(() => [...apps].sort((x, y) => (projetos ? (y.criadoEm ?? "").localeCompare(x.criadoEm ?? "") : (x.numero ?? "").localeCompare(y.numero ?? "", "pt-BR", { numeric: true }))), [apps, projetos])
  const cols = useMemo<ColunaTabela<AnaliseApp>[]>(() => {
    const rota = (a: AnaliseApp) => `#/projeto/${a.projetoId}/app/${a.id}`
    const nomeProjeto = (a: AnaliseApp) => projetos?.find(p => p.id === a.projetoId)?.nome ?? "Projeto excluído"
    const falta = (a: AnaliseApp) => semPrevencao(a).length
    return [
      ...(projetos ? [{ id: "projeto", titulo: "Projeto", valor: nomeProjeto, filtro: true, agrupavel: true, classe: "font-semibold" } satisfies ColunaTabela<AnaliseApp>] : []),
      // o número é um link de verdade; J, K e Enter andam pela linha (a tabela marca a linha, não o link)
      { id: "numero", titulo: "Nº", valor: a => a.numero || null, classe: "tabular-nums", celula: a => <a href={rota(a)} className="hover:text-primary hover:underline">{a.numero || "-"}</a> },
      { id: "servico", titulo: "Serviço", valor: a => a.servico || null, classe: "max-w-[46ch]", celula: a => a.servico || <span className="text-muted-foreground">sem serviço</span> },
      { id: "local", titulo: "Local", valor: a => a.local || null },
      { id: "quando", titulo: "Quando", valor: a => a.quando || null },
      { id: "data", titulo: "Data", valor: a => dataIso(a.data), descPrimeiro: true, classe: "whitespace-nowrap", celula: a => a.data || "-" },
      { id: "risco", titulo: "Total do risco", valor: totalRisco, direita: true, descPrimeiro: true, classe: "font-semibold" },
      {
        id: "tratar", titulo: "Itens a tratar", valor: a => itensATratar(a).length, direita: true, descPrimeiro: true, total: ls => ls.reduce((n, a) => n + itensATratar(a).length, 0),
        celula: a => <>
          {itensATratar(a).length}
          {falta(a) > 0 && <span className="ml-1.5 rounded-full bg-[var(--selo-aviso-fundo)] px-1.5 py-0.5 text-xs font-semibold text-[var(--selo-aviso-texto)]" title="Itens de 40 para cima que ainda não estão na Prevenção">{falta(a)} sem prevenção</span>}
        </>,
        // o título da coluna explicava o corte; agora vai no Excel e nas dicas da própria célula
        exportar: a => itensATratar(a).length,
      },
      { id: "prevencao", titulo: "Na prevenção", valor: a => naPrevencao(a).length, direita: true, descPrimeiro: true, total: ls => ls.reduce((n, a) => n + naPrevencao(a).length, 0) },
      { id: "imprimir", titulo: "Imprimir", valor: () => null, exportar: () => "", classe: "text-right", celula: a => <Imprimir a={a} compacto /> },
    ]
  }, [projetos])
  return (
    <Tabela id={projetos ? "apps-todas" : "apps-projeto"} nome="APPs" linhas={ordenadas} colunas={cols} chave={a => a.id}
      aoClicar={a => ir(`/projeto/${a.projetoId}/app/${a.id}`)} />
  )
}

/** Aba APP do projeto: a lista das APPs dele, ou o preenchimento da que está aberta (#/projeto/<id>/app/<app>). */
export function AppsDoProjeto({ p }: { p: Projeto }) {
  const rota = useRota()
  const { apps, criar, pessoas } = useCentral(useShallow(s => ({ apps: s.apps, criar: s.criar, pessoas: s.pessoas })))
  const doProjeto = apps.filter(a => a.projetoId === p.id)
  const aberta = rota[3] ? doProjeto.find(a => a.id === rota[3]) : undefined
  const nova = async () => {
    // responsável = o líder do projeto (pedido do usuário, 27/11/2026): a mesma regra do report mensal, o consultor
    // do organograma do projeto e, sem ele, o responsável do cadastro; dá para trocar no campo
    const lider = membrosComFuncao(p, pessoas, /consultor|coordenador do projeto/)[0]?.pessoa.nome ?? p.responsavel ?? ""
    const r = await criar("apps", { projetoId: p.id, numero: proximoNumero(doProjeto), ...(lider ? { responsavel: lider } : {}), data: new Date().toLocaleDateString("pt-BR"), depto: "Engenharia", linhas: renumerar([novaLinha()]), assinaturas: [] })
    if (r) ir(`/projeto/${p.id}/app/${r.id}`)
  }
  if (aberta) return <EditorApp key={aberta.id} a={aberta} />
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted-foreground">Análise de Problemas Potenciais (P-PC-0291). {doProjeto.length ? `${doProjeto.length} neste projeto.` : ""}</p>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => ir("/projetos/apps")}>Ver as de todos os projetos</Button>
          <Button size="sm" onClick={nova}><Plus className="size-4" />Nova APP</Button>
        </div>
      </div>
      {rota[3] && <Vazio>Esta APP não existe mais (foi excluída).</Vazio>}
      {doProjeto.length ? <TabelaApps apps={doProjeto} /> : <Vazio acao={{ rotulo: "Nova APP", onClick: nova }}>Nenhuma APP neste projeto ainda.</Vazio>}
    </div>
  )
}

/** Projetos > APPs: todas as APPs de todos os projetos, com filtro por projeto. Criar é dentro do projeto. */
export function AppsView() {
  const { apps, projetos } = useCentral(useShallow(s => ({ apps: s.apps, projetos: s.projetos })))
  const [projetoId, setProjetoId] = useState("")
  const comApp = projetos.filter(p => apps.some(a => a.projetoId === p.id))
  const lista = projetoId ? apps.filter(a => a.projetoId === projetoId) : apps
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h2 className="text-lg font-extrabold">APPs</h2>
          <p className="text-sm text-muted-foreground">Análises de Problemas Potenciais de todos os projetos. Para criar uma, abra o projeto e vá na aba APP.</p>
        </div>
        <label className="ml-auto flex items-center gap-2 text-sm">
          Projeto
          <select className={cn(campo, "w-auto")} value={projetoId} onChange={e => setProjetoId(e.target.value)}>
            <option value="">Todos ({apps.length})</option>
            {comApp.map(p => <option key={p.id} value={p.id}>{p.nome} ({apps.filter(a => a.projetoId === p.id).length})</option>)}
          </select>
        </label>
      </div>
      {lista.length ? <TabelaApps apps={lista} projetos={projetos} /> : <Vazio acao={{ rotulo: "Ir para Projetos", onClick: () => ir("/projetos") }}>Nenhuma APP cadastrada ainda.</Vazio>}
    </div>
  )
}

/** Colunas do plano de prevenção: cada campo grava ao sair dele (a tabela só ordena, filtra e exporta pelo texto). */
function colunasPrevencao(appId: string, mudaLinha: (uid: string, parcial: Partial<LinhaApp>) => void): ColunaTabela<LinhaApp>[] {
  return [
    { id: "id", titulo: "ID", valor: l => l.idTexto || null, classe: "font-semibold tabular-nums", celula: l => l.idTexto || "-" },
    {
      id: "problema", titulo: "Problema potencial crítico", valor: l => l.problema || null, classe: "min-w-44",
      celula: l => <>{l.problema || <span className="text-muted-foreground">sem problema escrito</span>} <SeloPxg valor={pxg(l)} /></>,
    },
    { id: "causa", titulo: "Causas potenciais", valor: l => l.causa || null, classe: "min-w-48", celula: l => <CampoArea valor={l.causa} aoSalvar={x => mudaLinha(l.uid, { causa: x })} /> },
    { id: "acao", titulo: "Prevenção (o que fazer para evitar?)", valor: l => l.acao || null, classe: "min-w-56", celula: l => <CampoArea valor={l.acao} aoSalvar={x => mudaLinha(l.uid, { acao: x })} /> },
    { id: "responsavel", titulo: "Responsável", valor: l => l.responsavel || null, filtro: true, agrupavel: true, classe: "w-40 min-w-40", celula: l => <CampoArea valor={l.responsavel} aoSalvar={x => mudaLinha(l.uid, { responsavel: x })} /> },
    {
      id: "prazo", titulo: "Prazo", valor: l => (/^\d{4}-\d{2}-\d{2}$/.test(l.prazo ?? "") ? l.prazo : null), descPrimeiro: true, classe: "w-40 min-w-40",
      celula: l => <CampoData className={campo} valor={/^\d{4}-\d{2}-\d{2}$/.test(l.prazo ?? "") ? l.prazo : undefined} aoSalvar={x => mudaLinha(l.uid, { prazo: x })} />,
    },
    { id: "status", titulo: "Status", valor: l => l.status || null, filtro: true, agrupavel: true, classe: "w-32 min-w-32", celula: l => <CampoTexto className={campo} valor={l.status} aoSalvar={x => mudaLinha(l.uid, { status: x })} /> },
    {
      // no Excel da APP a evidência sai só no FR-PC-0309 (o texto e os nomes dos anexos)
      id: "evidencia", titulo: "Evidência", valor: l => l.evidencia || null, busca: l => [l.evidencia, ...(l.anexos ?? [])].filter(Boolean).join(" "), classe: "w-56 min-w-56",
      exportar: l => [l.evidencia, ...(l.anexos ?? [])].filter(Boolean).join(" | "),
      celula: l => <>
        <CampoArea valor={l.evidencia} aoSalvar={x => mudaLinha(l.uid, { evidencia: x })} placeholder="Descreva ou anexe" />
        <Anexos appId={appId} nomes={l.anexos ?? []} aoMudar={nomes => mudaLinha(l.uid, { anexos: nomes })} />
      </>,
    },
  ]
}

/** Preenchimento de uma APP: cabeçalho, análise (etapas e problemas com P x G), prevenção e assinaturas. Grava ao sair de cada campo. */
function EditorApp({ a }: { a: AnaliseApp }) {
  const { salvar, remover, pessoas } = useCentral(useShallow(s => ({ salvar: s.salvar, remover: s.remover, pessoas: s.pessoas })))
  // a tela sempre mostra o ID calculado; APP gravada sem ele (criada antes do ID automático, ou pela API)
  // é acertada uma vez ao abrir, para o Excel sair com os mesmos IDs
  const linhas = useMemo(() => renumerar(a.linhas ?? []), [a.linhas])
  const assinaturas = a.assinaturas ?? []
  const muda = (parcial: Partial<AnaliseApp>) => { void salvar("apps", { ...a, ...parcial }) }
  const semId = linhas.some((l, i) => l !== (a.linhas ?? [])[i])
  useEffect(() => {
    if (semId) void salvar("apps", { ...a, linhas })
    // só ao abrir a APP: depois disso toda mudança de linha já passa pela renumeração
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.id])
  // toda mudança nas linhas passa pela renumeração: o ID sai da posição e do nível, nunca é digitado
  const mudaLinhas = (novas: LinhaApp[]) => muda({ linhas: renumerar(novas) })
  const mudaLinha = (uid: string, parcial: Partial<LinhaApp>) => mudaLinhas(linhas.map(l => (l.uid === uid ? { ...l, ...parcial } : l)))
  // arrastar pela alça: a linha (com os subníveis dela) entra antes da linha em que for solta
  const [arrastando, setArrastando] = useState<number | null>(null)
  const [sobre, setSobre] = useState<number | null>(null)
  const soltar = (para: number) => { if (arrastando !== null) mudaLinhas(moverBloco(linhas, arrastando, para)); setArrastando(null); setSobre(null) }
  const botao = "rounded p-1 text-muted-foreground hover:bg-accent disabled:opacity-30"
  const mudaAssinatura = (i: number, parcial: { nome?: string; cargo?: string }) => muda({ assinaturas: assinaturas.map((s, j) => (j === i ? { ...s, ...parcial } : s)) })
  const voltar = () => ir(`/projeto/${a.projetoId}/app`)
  const prevencao = naPrevencao(a)
  const falta = semPrevencao(a)
  const total = totalRisco(a)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" onClick={voltar}><ArrowLeft className="size-4" />APPs do projeto</Button>
        <h2 className="min-w-0 flex-1 truncate text-lg font-extrabold">{tituloApp(a)}</h2>
        <Imprimir a={a} />
        <Button size="sm" variant="ghost" title="Excluir esta APP (dá para desfazer)" onClick={() => { void remover("apps", a.id); voltar() }}><Trash2 className="size-4" />Excluir</Button>
      </div>

      <Secao titulo="Cabeçalho">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Rotulo texto="Número"><CampoTexto className={campo} valor={a.numero} aoSalvar={v => muda({ numero: v })} /></Rotulo>
          <Rotulo texto="Responsável"><CampoTexto className={campo} valor={a.responsavel} aoSalvar={v => muda({ responsavel: v })} /></Rotulo>
          <Rotulo texto="Data"><CampoTexto className={campo} valor={a.data} aoSalvar={v => muda({ data: v })} /></Rotulo>
          <Rotulo texto="Depto"><CampoTexto className={campo} valor={a.depto} aoSalvar={v => muda({ depto: v })} /></Rotulo>
          <Rotulo texto="Serviço" className="sm:col-span-2 lg:col-span-4"><CampoArea valor={a.servico} aoSalvar={v => muda({ servico: v })} placeholder="O que vai ser feito" /></Rotulo>
          <Rotulo texto="Local"><CampoTexto className={campo} valor={a.local} aoSalvar={v => muda({ local: v })} /></Rotulo>
          <Rotulo texto="Quando" className="lg:col-span-2"><CampoTexto className={campo} valor={a.quando} aoSalvar={v => muda({ quando: v })} /></Rotulo>
          <Rotulo texto="Área" dica="só no FR-PC-0309; vazio usa o Local"><CampoTexto className={campo} valor={a.area} aoSalvar={v => muda({ area: v })} /></Rotulo>
          <Rotulo texto="Risco de não executar a atividade" dica="só no modelo da pasta App" className="sm:col-span-2 lg:col-span-4"><CampoArea valor={a.riscoNaoExecutar} aoSalvar={v => muda({ riscoNaoExecutar: v })} /></Rotulo>
        </div>
      </Secao>

      <Secao titulo="Análise: etapas e problemas potenciais" acao={<span className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted-foreground">P = probabilidade, G = gravidade, de 1 a 10 (baixa 1 a 3, média 4 a 6, alta 7 a 10)</span><SugerirRiscos a={a} aoInserir={s => mudaLinhas([...linhas, ...linhasDaSugestao(s)])} /></span>}>
        <datalist id="app-fases">{[...new Set([...FASES_APP, ...linhas.map(l => l.fase ?? "").filter(Boolean)])].map(f => <option key={f} value={f} />)}</datalist>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px] text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="w-32 pb-1" title="Arraste pela alça ou use as setas; as setas duplas mudam o nível">Mover / nível</th><th className="w-20 px-1 pb-1" title="Automático: sai da posição e do nível da linha">ID</th><th className="px-1 pb-1">Etapa (o que é necessário para alcançar o objetivo?)</th>
                <th className="w-24 px-1 pb-1">Duração</th><th className="w-16 px-1 pb-1 text-center" title="Etapa mais crítica: sai como x no modelo da pasta App">Crítica</th>
                <th className="w-44 px-1 pb-1" title="Coluna ETAPA CRÍTICA do FR-PC-0309. Escolha da lista ou digite outra">Fase</th><th className="px-1 pb-1">Problema potencial (o que pode sair errado?)</th>
                <th className="w-16 px-1 pb-1">P</th><th className="w-16 px-1 pb-1">G</th><th className="w-14 px-1 pb-1 text-center">PxG</th>
                <th className="w-24 px-1 pb-1 text-center" title="Leva o problema para a parte de Prevenção">Prevenção</th><th className="w-8 pb-1" />
              </tr>
            </thead>
            <tbody>
              {linhas.map((l, i) => {
                const v = pxg(l)
                const tratar = v >= LIMITE_TRATAR && !l.prevencao
                const nivel = l.nivel ?? 1
                const acima = destinoAcima(linhas, i)
                const abaixo = destinoAbaixo(linhas, i)
                return (
                  <tr key={l.uid} className={cn("align-top", tratar && "bg-[var(--selo-aviso-fundo)]/40", arrastando === i && "opacity-40", sobre === i && arrastando !== null && "shadow-[inset_0_2px_0_var(--primary)]")}
                    onDragOver={e => { if (arrastando !== null) { e.preventDefault(); if (sobre !== i) setSobre(i) } }} onDrop={e => { e.preventDefault(); soltar(i) }}>
                    <td className="py-1 whitespace-nowrap">
                      <span draggable title="Arraste para mudar de lugar (os subníveis vão junto)" className="inline-flex cursor-grab rounded p-1 align-middle text-muted-foreground hover:bg-accent active:cursor-grabbing"
                        onDragStart={e => { setArrastando(i); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", l.uid); const tr = e.currentTarget.closest("tr"); if (tr) e.dataTransfer.setDragImage(tr, 0, 0) }}
                        onDragEnd={() => { setArrastando(null); setSobre(null) }}><GripVertical className="size-3.5" /></span>
                      <button type="button" className={botao} disabled={acima === null} title="Subir" onClick={() => { if (acima !== null) mudaLinhas(moverBloco(linhas, i, acima)) }}><ArrowUp className="size-3.5" /></button>
                      <button type="button" className={botao} disabled={abaixo === null} title="Descer" onClick={() => { if (abaixo !== null) mudaLinhas(moverBloco(linhas, i, abaixo)) }}><ArrowDown className="size-3.5" /></button>
                      <button type="button" className={botao} disabled={nivel <= 1} title="Subir de nível (1.1 vira 2)" onClick={() => mudaLinha(l.uid, { nivel: nivel - 1 })}><ChevronsLeft className="size-3.5" /></button>
                      <button type="button" className={botao} disabled={i === 0 || nivel >= NIVEL_MAX || nivel > (linhas[i - 1]?.nivel ?? 1)} title="Virar subnível da linha de cima (2 vira 1.1)" onClick={() => mudaLinha(l.uid, { nivel: nivel + 1 })}><ChevronsRight className="size-3.5" /></button>
                    </td>
                    <td className={cn("p-1 pt-2 tabular-nums", nivel === 1 ? "font-extrabold" : "font-semibold text-muted-foreground")} style={{ paddingLeft: `${0.25 + (nivel - 1) * 0.75}rem` }}>{l.idTexto}</td>
                    <td className="p-1"><CampoArea valor={l.etapa} aoSalvar={x => mudaLinha(l.uid, { etapa: x })} /></td>
                    <td className="p-1"><CampoTexto className={campo} valor={l.duracao} aoSalvar={x => mudaLinha(l.uid, { duracao: x })} placeholder="1h" /></td>
                    <td className="p-1 pt-2.5 text-center"><input type="checkbox" aria-label="Etapa crítica" checked={!!l.critica} onChange={e => mudaLinha(l.uid, { critica: e.target.checked })} /></td>
                    <td className="p-1">
                      {/* lista de sugestões (as duas do formulário e as já usadas nesta APP), mas aceita outra digitada */}
                      <input list="app-fases" aria-label="Fase" placeholder="-" className={campo} defaultValue={l.fase ?? ""} key={`f-${l.fase ?? ""}`}
                        onFocus={e => e.target.select()}
                        onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur() }}
                        onBlur={e => { const v = e.target.value.trim(); if (v !== (l.fase ?? "")) mudaLinha(l.uid, { fase: v || undefined }) }} />
                    </td>
                    <td className="p-1"><span className="flex items-start gap-0.5"><span className="min-w-0 flex-1"><CampoArea valor={l.problema} aoSalvar={x => mudaLinha(l.uid, { problema: x })} /></span><MelhorarRisco a={a} linha={l} aoAplicar={m => mudaLinha(l.uid, aplicarMelhoria(l, m))} /></span></td>
                    {(["p", "g"] as const).map(k => (
                      <td key={k} className="p-1">
                        <select aria-label={k === "p" ? "Probabilidade" : "Gravidade"} className={campo} value={l[k] ?? ""} onChange={e => mudaLinha(l.uid, { [k]: e.target.value ? Number(e.target.value) : undefined })}>
                          <option value="">-</option>{Array.from({ length: 10 }, (_, n) => <option key={n + 1} value={n + 1}>{n + 1}</option>)}
                        </select>
                      </td>
                    ))}
                    <td className="p-1 pt-2 text-center"><SeloPxg valor={v} /></td>
                    <td className="p-1 pt-2.5 text-center">
                      <input type="checkbox" aria-label="Levar para a Prevenção" checked={!!l.prevencao} onChange={e => mudaLinha(l.uid, { prevencao: e.target.checked })} />
                      {tratar && <span className="ml-1.5 text-xs font-semibold text-[var(--selo-aviso-texto)]">tratar</span>}
                    </td>
                    <td className="py-1 pt-2"><button type="button" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-destructive" title="Tirar esta linha" onClick={() => mudaLinhas(linhas.filter(x => x.uid !== l.uid))}><X className="size-3.5" /></button></td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr onDragOver={e => { if (arrastando !== null) { e.preventDefault(); if (sobre !== linhas.length) setSobre(linhas.length) } }} onDrop={e => { e.preventDefault(); soltar(linhas.length) }}
                className={cn(sobre === linhas.length && arrastando !== null && "shadow-[inset_0_2px_0_var(--primary)]")}>
                <td colSpan={7} className="pt-2">
                  <span className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => mudaLinhas([...linhas, novaLinha()])}><Plus className="size-4" />Nível</Button>
                    <Button size="sm" variant="outline" disabled={!linhas.length} title="Entra abaixo da última linha, um nível para dentro (ou no mesmo, se ela já for subnível)" onClick={() => mudaLinhas([...linhas, { ...novaLinha(), nivel: Math.max(2, linhas.at(-1)?.nivel ?? 1) }])}><Plus className="size-4" />Subnível</Button>
                  </span>
                </td>
                <td colSpan={2} className="pt-2 text-right text-xs font-semibold uppercase text-muted-foreground">Total do risco</td>
                <td className="pt-2 text-center text-base font-extrabold tabular-nums">{total}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
        {falta.length > 0 && <p className="mt-2 text-xs text-[var(--selo-aviso-texto)]">{falta.length} {falta.length === 1 ? "problema" : "problemas"} com PxG de {LIMITE_TRATAR} para cima ainda fora da Prevenção (o formulário pede tratar os itens acima de 40).</p>}
      </Secao>

      <Secao titulo={`Prevenção (${prevencao.length})`}>
        <Tabela id="app-prevencao" nome="Prevenção da APP" linhas={prevencao} colunas={colunasPrevencao(a.id, mudaLinha)} chave={l => l.uid}
          vazio='Marque "Prevenção" na linha do problema, na Análise, para ele aparecer aqui.' />
      </Secao>

      <Secao titulo={`Assinaturas (${assinaturas.length})`} acao={<span className="text-xs text-muted-foreground">Modelo da pasta App: duas por linha, na ordem (esquerda, direita). FR-PC-0309: lista de participantes.</span>}>
        <datalist id="app-pessoas">{pessoas.map(p => <option key={p.id} value={p.nome} />)}</datalist>
        <div className="space-y-1.5">
          {assinaturas.map((s, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <input list="app-pessoas" aria-label="Nome" placeholder="Nome" className={cn(campo, "max-w-md flex-1")} defaultValue={s.nome} key={`n${i}-${s.nome}`}
                onBlur={e => {
                  const nome = e.target.value.trim()
                  if (nome === s.nome) return
                  // nome do cadastro de pessoas: o cargo vem junto se o campo ainda estiver vazio
                  const cargo = s.cargo || pessoas.find(p => p.nome === nome)?.cargo
                  mudaAssinatura(i, { nome, ...(cargo ? { cargo } : {}) })
                }} />
              <input aria-label="Cargo" placeholder="Cargo" className={cn(campo, "max-w-sm flex-1")} defaultValue={s.cargo ?? ""} key={`c${i}-${s.cargo ?? ""}`}
                onBlur={e => { if (e.target.value.trim() !== (s.cargo ?? "")) mudaAssinatura(i, { cargo: e.target.value.trim() }) }} />
              <button type="button" className="rounded p-1 text-muted-foreground hover:bg-accent disabled:opacity-30" disabled={i === 0} title="Subir" onClick={() => muda({ assinaturas: moverLinha(assinaturas, i, i - 1) })}><ArrowUp className="size-3.5" /></button>
              <button type="button" className="rounded p-1 text-muted-foreground hover:bg-accent disabled:opacity-30" disabled={i === assinaturas.length - 1} title="Descer" onClick={() => muda({ assinaturas: moverLinha(assinaturas, i, i + 1) })}><ArrowDown className="size-3.5" /></button>
              <button type="button" className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-destructive" title="Tirar" onClick={() => muda({ assinaturas: assinaturas.filter((_, j) => j !== i) })}><X className="size-3.5" /></button>
            </div>
          ))}
        </div>
        <Button size="sm" variant="outline" className="mt-2" onClick={() => muda({ assinaturas: [...assinaturas, { nome: "" }] })}><Plus className="size-4" />Assinatura</Button>
      </Secao>
    </div>
  )
}
