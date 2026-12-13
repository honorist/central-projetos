// Aba Reports: o report mensal para os clientes. Escolhe o mês (padrão: o que acabou), escreve o
// report de cada projeto com as sugestões da Central e gera, por cliente, o rascunho no Outlook
// (corpo com o report; o PPTX no layout do "Relatório Mensal" vai anexado). Nada é enviado.

import { useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { CalendarRange, CheckCircle2, ExternalLink, Eye, FileDown, ImagePlus, Loader2, Mail, Pencil, Plus, Trash2, X } from "lucide-react"
import * as api from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { useLembrado } from "@/lib/lembrar"
import { financeiroDoProjeto, hojeISO, objetivoDoProjeto } from "@/lib/vinculos"
import { cn } from "@/lib/utils"
import { ir } from "@/lib/rota"
import type { Cobranca } from "@/lib/cobranca"
import type { Cliente, Farol, Projeto, ReportMensal, ResumoCronograma } from "@/lib/tipos"
import { comMarco } from "@/lib/marcos"
import { abrirGestaoFel, estudoDestaque, type EstudoDestaque } from "@/lib/gestaoFel"
import { lerGestaoFel, mesesComReportFel, reportFelDoMes, type RegistroGestaoFel } from "@/lib/reportsGestaoFel"
import { anexosDoRascunho, ccDaArea, cfeEstimado, dadosPptx, datasDoCronograma, faltando, faroisAutomaticos, itensDoCliente, mesAnterior, reportEmHtml, rotuloMes, sugestoesDoMes } from "@/lib/reportMensal"
import { DialogEmail } from "./Cobranca"
import { Secao, ValorUsd, Vazio } from "./comum"
import { projetoAtivo } from "@/lib/projetoAtivo"
import { datasDivergentes, mesDoReport } from "@/lib/reportDatas"
import { data } from "@/lib/format"
import { envolverMarca } from "@/lib/markdownTexto"

/** Ctrl+B / Ctrl+I nos textos do report: põe ** ou * em volta do trecho selecionado (markdown, 07/12/2026). */
function onAtalhoMd(e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>, aplicar: (v: string) => void) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
  const tecla = e.key.toLowerCase()
  if (tecla !== "b" && tecla !== "i") return
  e.preventDefault()
  const el = e.currentTarget
  const x = envolverMarca(el.value, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, tecla === "b" ? "**" : "*")
  aplicar(x.valor)
  requestAnimationFrame(() => el.setSelectionRange(x.ini, x.fim))
}

export function ReportsView() {
  const { projetos, clientes, reports, snaps, salvar, pessoas } = useCentral(useShallow(s => ({ projetos: s.projetos, clientes: s.clientes, reports: s.reports, snaps: s.snaps, salvar: s.salvar, pessoas: s.pessoas })))
  // o mês lembrado não fica velho no mês seguinte (29/11/2026): guarda quando foi escolhido
  const [mesLembrado, setMesLembrado] = useLembrado<{ mes: string; em: string } | string>("reports-mes", mesAnterior(hojeISO()))
  const mes = mesDoReport(mesLembrado, hojeISO())
  const setMes = (m: string) => setMesLembrado({ mes: m, em: hojeISO() })
  // datas de início e fim pela linha de base do cronograma: só propostas, gravam no clique (29/11/2026)
  const [propostas, setPropostas] = useState<Record<string, NonNullable<ReturnType<typeof datasDivergentes>>>>({})
  const [modelo, setModelo] = useLembrado<"novo" | "anterior">("reports-modelo", "novo")
  const [editando, setEditando] = useState<Projeto | null>(null)
  const [email, setEmail] = useState<{ cliente: Cliente; base: Cobranca; anexos: string[] } | null>(null)
  const [gerando, setGerando] = useState<string | null>(null)
  const [previa, setPrevia] = useState<{ cliente: Cliente; id: string; slides: number } | null>(null)
  const ativos = projetos.filter(projetoAtivo)
  const semCliente = ativos.filter(p => !p.clienteId || !clientes.some(c => c.id === p.clienteId))

  // cronogramas: o resumo de cada um que está ligado (ligar é na configuração do projeto)
  const [cronos, setCronos] = useState<Record<string, ResumoCronograma>>({})
  const [erroCrono, setErroCrono] = useState<Record<string, string>>({})
  const ligados = ativos.filter(p => p.cronograma).map(p => `${p.id}=${p.cronograma}`).join("|")
  useEffect(() => {
    let vivo = true
    const espera = (ms: number) => new Promise(r => setTimeout(r, ms))
    ;(async () => {
      for (const par of ligados ? ligados.split("|") : []) {
        const id = par.slice(0, par.indexOf("=")), arquivo = par.slice(par.indexOf("=") + 1)
        if (cronos[id]?.arquivo === arquivo) continue
        setErroCrono(x => { const y = { ...x }; delete y[id]; return y })
        // logo depois de escolher, a gravação do projeto pode ainda não ter chegado ao servidor:
        // ele responde "sem cronograma" ou o arquivo antigo; tenta de novo algumas vezes
        for (let tentativa = 1; vivo; tentativa++) {
          try {
            const r = await api.cronogramaDoProjeto(id)
            if (r.arquivo !== arquivo && tentativa < 5) { await espera(1500); continue }
            if (vivo) setCronos(c => ({ ...c, [id]: r }))
            // início e fim do projeto = linha de base do cronograma
            const proj = useCentral.getState().projetos.find(x => x.id === id), d = datasDoCronograma(r)
            const dif = proj ? datasDivergentes(proj, d) : null
            if (vivo) setPropostas(x => { const y = { ...x }; if (dif) y[id] = dif; else delete y[id]; return y })
            break
          } catch (e) {
            const msg = (e as Error).message
            if (/sem cronograma ligado/i.test(msg) && tentativa < 5) { await espera(1500); continue }
            if (vivo) setErroCrono(x => ({ ...x, [id]: msg }))
            break
          }
        }
      }
    })()
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recarrega quando muda o cronograma ligado de algum projeto
  }, [ligados])
  const cronoDe = (p: Projeto) => (p.cronograma && cronos[p.id]?.arquivo === p.cronograma ? cronos[p.id] : undefined)
  const cronosValidos = Object.fromEntries(ativos.flatMap(p => (cronoDe(p) ? [[p.id, cronoDe(p)!]] : [])))

  const dadosDoCliente = async (c: Cliente) => {
    const itens = itensDoCliente(c.id, projetos, reports, snaps, mes, cronosValidos, pessoas)
    return { itens, dados: dadosPptx(c, mes, itens, reports, hojeISO(), snaps.sap?.cambio, modelo) }
  }
  /** Gera o PPTX do cliente no servidor (fica na pasta Report Mensal) e devolve o arquivo. */
  const gerarPptx = async (c: Cliente) => {
    const { itens, dados } = await dadosDoCliente(c)
    const r = await api.pptxReport(dados)
    // cada projeto do report ganha o marco na Linha do tempo (uma vez por dia)
    const hoje = hojeISO()
    for (const { projeto } of itens) {
      const marcos = comMarco(projeto.marcos, { data: hoje, tipo: "report", texto: `Report mensal de ${rotuloMes(mes)} gerado (${c.nome})` })
      if (marcos !== projeto.marcos) void salvar("projetos", { ...projeto, marcos })
    }
    return { itens, ...r }
  }
  const ver = async (c: Cliente) => {
    setGerando(c.id)
    try {
      const { dados } = await dadosDoCliente(c)
      setPrevia({ cliente: c, ...(await api.previaReport(dados)) })
    } catch (e) { toast.error(`Não gerou a prévia: ${(e as Error).message}`) } finally { setGerando(null) }
  }
  const baixar = async (c: Cliente) => {
    setGerando(c.id)
    try {
      const { blob, nome, caminho } = await gerarPptx(c)
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url; a.download = nome; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
      toast.success(`PPTX salvo em ${caminho}`)
    } catch (e) { toast.error(`Não gerou o PPTX: ${(e as Error).message}`) } finally { setGerando(null) }
  }
  const rascunho = async (c: Cliente) => {
    setGerando(c.id)
    try {
      const { itens, caminho } = await gerarPptx(c)
      const { assunto, html } = reportEmHtml(c, mes, itens, { comAnexo: true })
      const texto = html.replace(/<br>/g, "\n").replace(/<\/(p|tr|li)>/g, "\n").replace(/<[^>]+>/g, "").replace(/\n{3,}/g, "\n\n").trim()
      // Cc: o do cliente mais o pessoal da área dos organogramas dos projetos (o usuário revê antes)
      const extra = ccDaArea(itens, pessoas, [c.para, c.cc].filter(Boolean).join(";"))
      const cc = [c.cc, ...extra].filter(Boolean).join("; ")
      if (extra.length) toast.info(`${extra.length} e-mail(s) da área dos projetos sugerido(s) no Cc`)
      setEmail({ cliente: c, base: { para: c.para ?? "", cc: cc || undefined, assunto, html, texto }, anexos: anexosDoRascunho(caminho) })
    } catch (e) { toast.error(`Não gerou o report: ${(e as Error).message}`) } finally { setGerando(null) }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-semibold">
          Mês de referência
          <Input type="month" className="w-44" value={mes} onChange={e => e.target.value && setMes(e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold" title="O novo é o executivo; o anterior fica guardado de backup">
          Modelo
          <select className="h-9 rounded-md border bg-background px-2 text-sm font-normal" value={modelo} onChange={e => setModelo(e.target.value as "novo" | "anterior")}>
            <option value="novo">Novo (executivo)</option>
            <option value="anterior">Anterior (backup)</option>
          </select>
        </label>
        <span className="text-sm text-muted-foreground">{rotuloMes(mes)} · um report por cliente, só com os projetos dele</span>
      </div>

      {Object.entries(propostas).filter(([id]) => ativos.some(p => p.id === id)).map(([id, dif]) => {
        const p = ativos.find(x => x.id === id)!
        const txt = (r?: { atual?: string; cronograma: string }) => (r ? `${data(r.cronograma)} (no projeto: ${r.atual ? data(r.atual) : "vazio"})` : "")
        return (
          <p key={id} className="flex flex-wrap items-center gap-2 rounded-md border border-[#F2B705] bg-[var(--selo-aviso-fundo)] px-3 py-2 text-sm text-[var(--selo-aviso-texto-forte)]">
            <span><b>{p.nome}:</b> o cronograma diz{dif.inicio ? ` início ${txt(dif.inicio)}` : ""}{dif.inicio && dif.fim ? " e" : ""}{dif.fim ? ` fim ${txt(dif.fim)}` : ""}.</span>
            <Button size="sm" variant="outline" className="ml-auto h-7" onClick={async () => {
              if (await salvar("projetos", { ...p, ...(dif.inicio ? { inicio: dif.inicio.cronograma } : {}), ...(dif.fim ? { fim: dif.fim.cronograma } : {}) })) setPropostas(x => { const y = { ...x }; delete y[id]; return y })
            }}>Usar as do cronograma</Button>
          </p>
        )
      })}

      <CadastroClientes />

      {clientes.map(c => {
        const meus = ativos.filter(p => p.clienteId === c.id)
        const completos = meus.filter(p => !faltando(reports.find(r => r.projetoId === p.id && r.mes === mes), !!cronoDe(p)).length).length
        return (
          <Secao key={c.id} titulo={`${c.nome} (${meus.length} projeto${meus.length === 1 ? "" : "s"})`}
            acao={<div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{completos} de {meus.length} completos</span>
              {gerando === c.id && <span className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />gerando...</span>}
              <Button size="sm" variant="outline" disabled={!meus.length || !!gerando} onClick={() => ver(c)} title="Mostra os slides aqui na Central antes de baixar ou mandar"><Eye className="size-4" />Ver</Button>
              <Button size="sm" variant="outline" disabled={!meus.length || !!gerando} onClick={() => baixar(c)} title="Gera o PPTX na pasta Report Mensal e baixa"><FileDown className="size-4" />Baixar</Button>
              <Button size="sm" disabled={!meus.length || !!gerando} onClick={() => rascunho(c)}><Mail className="size-4" />Criar rascunho</Button>
            </div>}>
            {meus.length ? (
              <div className="divide-y">
                {meus.map(p => <LinhaProjeto key={p.id} p={p} mes={mes} crono={cronoDe(p)} erroCrono={erroCrono[p.id]} onEditar={() => setEditando(p)} />)}
              </div>
            ) : <Vazio>Nenhum projeto deste cliente. Escolha o cliente nos projetos abaixo.</Vazio>}
          </Secao>
        )
      })}

      {semCliente.length > 0 && (
        <Secao titulo={`Projetos sem cliente (${semCliente.length})`} acao={<span className="text-xs text-muted-foreground">escolha o cliente para o projeto entrar no report dele</span>}>
          <div className="divide-y">
            {semCliente.map(p => <LinhaProjeto key={p.id} p={p} mes={mes} crono={cronoDe(p)} erroCrono={erroCrono[p.id]} onEditar={() => setEditando(p)} />)}
          </div>
        </Secao>
      )}

      {estudoDestaque() && <ReportGestaoFel mes={mes} estudo={estudoDestaque()!} />}

      {editando && <EditorReport p={editando} mes={mes} crono={cronoDe(editando)} onFechar={() => setEditando(null)} />}
      {previa && (
        <PreviaReport titulo={`${previa.cliente.nome} · ${rotuloMes(mes)}`} id={previa.id} slides={previa.slides} ocupado={!!gerando}
          onBaixar={() => baixar(previa.cliente)} onRascunho={() => { const c = previa.cliente; setPrevia(null); rascunho(c) }} onFechar={() => setPrevia(null)} />
      )}
      {email && (
        <DialogEmail titulo={`Report mensal: ${email.cliente.nome}`} descricao={`${rotuloMes(mes)} · revise e crie o rascunho; nada é enviado`}
          base={email.base} anexos={email.anexos} onFechar={() => setEmail(null)} />
      )}
    </div>
  )
}

/** Report mensal do estudo em FEL em destaque (gestaoFel.projeto): só leitura do que foi escrito no app da Gestão FEL
 *  (dados/gestaofel); escrever, ver os slides e criar o rascunho continuam lá, o botão abre o app. */
function ReportGestaoFel({ mes, estudo }: { mes: string; estudo: EstudoDestaque }) {
  // o texto é escrito na janela da Gestão FEL: ao voltar para a Central, lê de novo (staleTime 0 + refetch no foco)
  const q = useQuery({ queryKey: ["gestao-fel", estudo.numero], queryFn: () => lerGestaoFel(estudo.numero), staleTime: 0, refetchOnWindowFocus: "always", retry: false })
  // o foco do Query só ouve visibilitychange; a Gestão FEL pode estar ao lado (janela visível), então ouve o focus também
  const { refetch } = q
  useEffect(() => {
    const voltou = () => { void refetch() }
    window.addEventListener("focus", voltou)
    return () => window.removeEventListener("focus", voltou)
  }, [refetch])
  const reg: RegistroGestaoFel | null = q.data ?? null
  const estado: "lendo" | "ok" | "erro" = q.isError ? "erro" : q.isPending ? "lendo" : "ok"
  const rep = reportFelDoMes(reg, mes)
  const outros = mesesComReportFel(reg).filter(m => m !== mes)
  const bloco = (titulo: string, itens: string[]) => itens.length > 0 && (
    <div>
      <p className="text-xs font-semibold text-muted-foreground">{titulo}</p>
      <p className="whitespace-pre-wrap">{itens.join("\n")}</p>
    </div>
  )
  return (
    <Secao titulo={`Estudo em FEL: ${reg?.titulo || estudo.titulo} (FAST ${estudo.numero})`}
      acao={<div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">escrito na Gestão FEL · aqui só leitura</span>
        <Button size="sm" variant="outline" onClick={() => abrirGestaoFel(estudo.numero, estudo.titulo)} title="Abre a Gestão FEL numa janela própria; o Report mensal fica no botão do cabeçalho de lá"><ExternalLink className="size-4" />Abrir na Gestão FEL</Button>
      </div>}>
      {estado === "lendo" ? <Vazio>Lendo o report do estudo...</Vazio>
        : estado === "erro" ? <Vazio>Não consegui ler a Gestão FEL deste estudo.</Vazio>
        : !rep ? <Vazio>Sem report escrito para {rotuloMes(mes)}.</Vazio>
        : (
          <div className="space-y-3 text-sm">
            {rep.destaque && <p className="rounded-md bg-muted px-3 py-2 font-semibold">{rep.destaque}</p>}
            <div className="grid gap-3 md:grid-cols-2">
              {bloco("Entregas do mês", rep.entregas)}
              {bloco("Próximos passos", rep.proximos)}
              {bloco("Riscos e pontos de atenção", rep.riscos)}
              {bloco("Apoio", rep.apoio)}
            </div>
            <p className="text-xs text-muted-foreground">{rep.imagens} {rep.imagens === 1 ? "imagem" : "imagens"} no report de {rotuloMes(mes)}</p>
          </div>
        )}
      {estado === "ok" && outros.length > 0 && <p className="mt-3 text-xs text-muted-foreground">Outros meses com report escrito: {outros.map(rotuloMes).join(", ")}</p>}
    </Secao>
  )
}

/** Os slides do report como imagem (gerados pelo PowerPoint deste PC): ver antes de baixar ou mandar. */
function PreviaReport({ titulo, id, slides, ocupado, onBaixar, onRascunho, onFechar }: {
  titulo: string; id: string; slides: number; ocupado: boolean; onBaixar: () => void; onRascunho: () => void; onFechar: () => void
}) {
  const [atual, setAtual] = useState(1)
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/80" onClick={onFechar}>
      <div className="flex flex-wrap items-center gap-2 bg-background px-4 py-2" onClick={e => e.stopPropagation()}>
        <p className="font-semibold">Prévia · {titulo}</p>
        <span className="text-sm text-muted-foreground">slide {atual} de {slides}</span>
        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={ocupado} onClick={onBaixar}><FileDown className="size-4" />Baixar PPTX</Button>
          <Button size="sm" disabled={ocupado} onClick={onRascunho}><Mail className="size-4" />Criar rascunho</Button>
          <Button size="sm" variant="ghost" onClick={onFechar} aria-label="Fechar"><X className="size-4" /></Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 gap-3 p-3" onClick={e => e.stopPropagation()}>
        <div className="flex w-44 shrink-0 flex-col gap-2 overflow-y-auto">
          {Array.from({ length: slides }, (_, i) => i + 1).map(n => (
            <button key={n} type="button" onClick={() => setAtual(n)} className={cn("rounded border-2 bg-white", n === atual ? "border-primary" : "border-transparent opacity-70 hover:opacity-100")}>
              <img src={api.urlPreviaReport(id, n)} alt={`Slide ${n}`} className="w-full" loading="lazy" />
            </button>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 items-center justify-center">
          <img src={api.urlPreviaReport(id, atual)} alt={`Slide ${atual}`} className="max-h-full max-w-full rounded bg-white shadow-2xl" />
        </div>
      </div>
    </div>
  )
}

/** Projeto na lista do cliente: o cliente, o que o cronograma ligado diz (ligar é no projeto) e o que falta no report do mês. */
function LinhaProjeto({ p, mes, crono, erroCrono, onEditar }: {
  p: Projeto; mes: string; crono?: ResumoCronograma; erroCrono?: string; onEditar: () => void
}) {
  const { clientes, reports, salvar } = useCentral(useShallow(s => ({ clientes: s.clientes, reports: s.reports, salvar: s.salvar })))
  const falta = faltando(reports.find(r => r.projetoId === p.id && r.mes === mes), !!crono)
  const mudar = (campo: "clienteId", v: string) => {
    const novo: Projeto = { ...p, [campo]: v }
    if (!v) delete novo[campo]
    salvar("projetos", novo)
  }
  return (
    <div className="space-y-1 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-64 flex-1"><b>{p.nome}</b> <span className="text-xs text-muted-foreground">{p.pep}</span></span>
        <select className="h-8 rounded-md border bg-background px-2 text-sm" value={p.clienteId ?? ""} onChange={e => mudar("clienteId", e.target.value)} aria-label={`Cliente de ${p.nome}`}>
          <option value="">sem cliente</option>
          {clientes.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </select>
        {falta.length ? <span className="text-xs text-[var(--selo-aviso-texto)]">falta: {falta.join(", ")}</span>
          : <span className="flex items-center gap-1 text-xs text-[var(--marca-verde-escuro)]"><CheckCircle2 className="size-3.5" />completo</span>}
        <Button size="sm" variant="outline" onClick={onEditar}><Pencil className="size-4" />Report de {rotuloMes(mes).split("/")[0].toLowerCase()}</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-1 text-xs">
        <CalendarRange className="size-3.5 text-muted-foreground" />
        {p.cronograma && <span className="max-w-[34rem] truncate" title={p.cronograma}>{p.cronograma.replace(/\.mpp$/i, "")}</span>}
        {crono ? (
          <span className="text-muted-foreground">
            físico <b className="text-foreground">{crono.realizado ?? "-"}%</b> de {crono.previsto ?? "-"}% previsto · término {crono.tendencia?.split("-").reverse().join("/") ?? "-"}
            {crono.dataStatus && ` · status ${crono.dataStatus.split("-").reverse().join("/")}`}
          </span>
        ) : p.cronograma ? (
          <span className={erroCrono ? "text-destructive" : "text-muted-foreground"}>{erroCrono ?? "lendo o cronograma..."}</span>
        ) : (
          <span className="text-muted-foreground">sem cronograma ligado · <button type="button" className="text-primary underline" onClick={() => ir(`/projeto/${p.id}`)}>ligar na configuração do projeto</button></span>
        )}
      </div>
    </div>
  )
}

/** Clientes (áreas) e para quem vai o e-mail de cada um. */
function CadastroClientes() {
  const { clientes, criar, salvar, remover } = useCentral(useShallow(s => ({ clientes: s.clientes, criar: s.criar, salvar: s.salvar, remover: s.remover })))
  const [novo, setNovo] = useState({ nome: "", para: "", cc: "" })
  const [aberto, setAberto] = useState(!clientes.length)
  const adicionar = async () => {
    if (!novo.nome.trim()) return toast.error("Informe o nome do cliente")
    const dados: Partial<Cliente> = { nome: novo.nome.trim(), ...(novo.para.trim() ? { para: novo.para.trim() } : {}), ...(novo.cc.trim() ? { cc: novo.cc.trim() } : {}) }
    if (await criar("clientes", dados)) setNovo({ nome: "", para: "", cc: "" })
  }
  const mudar = (c: Cliente, campo: "nome" | "para" | "cc", v: string) => {
    const t = v.trim()
    if (t === (c[campo] ?? "") || (campo === "nome" && !t)) return
    const novo: Cliente = { ...c, [campo]: t }
    if (!t) delete novo[campo as "para" | "cc"]
    salvar("clientes", novo)
  }
  return (
    <Secao titulo={`Clientes (${clientes.length})`} acao={<Button size="sm" variant="ghost" onClick={() => setAberto(a => !a)}>{aberto ? "Fechar" : "Editar clientes"}</Button>}>
      {!aberto ? (
        <p className="text-sm text-muted-foreground">{clientes.map(c => c.nome).join(" · ") || "Nenhum cliente ainda."}</p>
      ) : (
        <div className="space-y-2">
          {clientes.map(c => (
            <div key={c.id} className="grid gap-2 sm:grid-cols-[12rem_1fr_1fr_auto]">
              <Input defaultValue={c.nome} onBlur={e => mudar(c, "nome", e.target.value)} aria-label="Nome do cliente" />
              <Input defaultValue={c.para} placeholder="Para (e-mails separados por ;)" onBlur={e => mudar(c, "para", e.target.value)} />
              <Input defaultValue={c.cc} placeholder="Cc" onBlur={e => mudar(c, "cc", e.target.value)} />
              <Button size="sm" variant="ghost" title="Excluir cliente" onClick={() => remover("clientes", c.id)}><Trash2 className="size-4" /></Button>
            </div>
          ))}
          <div className="grid gap-2 sm:grid-cols-[12rem_1fr_1fr_auto]">
            <Input value={novo.nome} onChange={e => setNovo({ ...novo, nome: e.target.value })} placeholder="Novo cliente (ex.: Caustificação)" />
            <Input value={novo.para} onChange={e => setNovo({ ...novo, para: e.target.value })} placeholder="Para" />
            <Input value={novo.cc} onChange={e => setNovo({ ...novo, cc: e.target.value })} placeholder="Cc" />
            <Button size="sm" onClick={adicionar}><Plus className="size-4" />Adicionar</Button>
          </div>
        </div>
      )}
    </Secao>
  )
}

const FAROIS: { v: Farol; cor: string }[] = [{ v: "verde", cor: "#00B050" }, { v: "amarelo", cor: "#F2B705" }, { v: "vermelho", cor: "#C00000" }]

const LADO_MAX_FOTO = 1920
/**
 * A foto como vai para o report: girada pela orientação do celular (EXIF), reduzida até
 * 1920 px no lado maior, mantendo a proporção, e regravada em JPG (fica leve no PPTX e no e-mail).
 */
async function fotoReduzida(f: File): Promise<{ nome: string; base64: string }> {
  const img = await createImageBitmap(f, { imageOrientation: "from-image" })
  const fator = Math.min(1, LADO_MAX_FOTO / Math.max(img.width, img.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(img.width * fator)
  canvas.height = Math.round(img.height * fator)
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("navegador sem canvas")
  ctx.fillStyle = "#FFFFFF" // PNG transparente não fica preto no JPG
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  img.close()
  const dataUrl = canvas.toDataURL("image/jpeg", 0.86)
  return { nome: f.name.replace(/\.[^.]+$/, "") + ".jpg", base64: dataUrl.split(",")[1] ?? "" }
}

/** O report de um projeto no mês: textos com as sugestões da Central, status e avanço físico. */
function EditorReport({ p, mes, crono, onFechar }: { p: Projeto; mes: string; crono?: ResumoCronograma; onFechar: () => void }) {
  const { reports, tarefas, snaps, criar, salvar } = useCentral(useShallow(s => ({ reports: s.reports, tarefas: s.tarefas, snaps: s.snaps, criar: s.criar, salvar: s.salvar })))
  const objetivo = objetivoDoProjeto(p, snaps.engv10)
  const atual = reports.find(r => r.projetoId === p.id && r.mes === mes)
  const anterior = reports.filter(r => r.projetoId === p.id && r.mes < mes).sort((a, b) => b.mes.localeCompare(a.mes))[0]
  // report antigo guardava a descrição do projeto como objetivo: não é texto do mês
  const [r, setR] = useState<Partial<ReportMensal>>(() => (atual ? (atual.objetivos?.trim() === p.descricao?.trim() ? { ...atual, objetivos: undefined } : atual) : {
    projetoId: p.id, mes, entregas: [], proximos: [],
    seguranca: "Sem ocorrência",
    // riscos e status do mês anterior são o ponto de partida deste
    // os riscos do mês anterior são o ponto de partida; prazo e custo são calculados
    ...(anterior?.riscos ? { riscos: anterior.riscos } : {}),
  }))
  const sug = useMemo(() => sugestoesDoMes(p, snaps, tarefas, mes), [p, snaps, tarefas, mes])
  const fin = useMemo(() => financeiroDoProjeto(p, snaps.sap), [p, snaps.sap])
  const est = useMemo(() => cfeEstimado(fin, snaps.sap?.cambio?.usdBrl), [fin, snaps.sap])
  const baselineVale = r.prazo?.baseline ?? crono?.baseline ?? p.fim
  const tendenciaVale = r.prazo?.tendencia ?? crono?.tendencia ?? baselineVale
  const auto = faroisAutomaticos({ budget: fin.budget, cfe: fin.temDados || r.cfe !== undefined ? r.cfe ?? est.cfe : undefined, baseline: baselineVale, tendencia: tendenciaVale })
  // físico: o digitado à mão vale; sem ele, o do cronograma (que fica guardado no report do mês, para a curva)
  const manual = r.fisico?.fonte === "manual"
  const fisicoCrono = crono && (crono.realizado !== undefined || crono.previsto !== undefined)
    ? { previsto: crono.previsto, realizado: crono.realizado, dataStatus: crono.dataStatus, fonte: "cronograma" as const } : undefined
  const fisicoMostrado = manual ? r.fisico : fisicoCrono ?? r.fisico
  // o placeholder do campo fica na moeda da carteira (é nela que se digita o CFE); o texto, em US$ com R$ no mouse (30/11/2026)
  const fmt = (n: number) => `${fin.moeda === "BRL" ? "R$" : "US$"} ${n.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`
  const usdInteiro = (n: number) => `US$ ${n.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`
  const din = (n: number) => <ValorUsd valor={n} moeda={fin.moeda ?? "USD"} usdBrl={snaps.sap?.cambio?.usdBrl} formatoUsd={usdInteiro} />
  const motivo = {
    prazo: auto.atraso === undefined ? "sem data de término" : auto.atraso <= 0 ? "no prazo" : `${auto.atraso} dias de atraso`,
    custo: auto.overRun === undefined ? "sem dado do SAP" : `over run ${(auto.overRun * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`,
  }
  const [gravando, setGravando] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [soltando, setSoltando] = useState(false)
  const limpo = (x: Partial<ReportMensal>) => ({
    ...x, entregas: (x.entregas ?? []).map(s => s.trim()).filter(Boolean), proximos: (x.proximos ?? []).map(s => s.trim()).filter(Boolean),
    ...(x.fisico?.fonte !== "manual" && fisicoCrono ? { fisico: fisicoCrono } : {}),
  })
  const gravar = async () => {
    setGravando(true)
    const ok = atual ? await salvar("reports", { ...atual, ...limpo(r) } as ReportMensal) : await criar("reports", limpo(r))
    setGravando(false)
    if (ok) { toast.success(`Report de ${rotuloMes(mes)} salvo`); onFechar() }
  }
  // as fotos ficam na pasta do report: se ele ainda não existe, é criado antes
  const enviarFotos = async (arquivos: FileList | null) => {
    if (!arquivos?.length) return
    setEnviando(true)
    try {
      const reg = atual ?? (await criar("reports", limpo(r)))
      if (!reg) return
      const nomes = [...(r.fotos ?? [])]
      for (const f of [...arquivos]) {
        if (f.size > 40 * 1024 * 1024) { toast.error(`${f.name}: maior que 40 MB`); continue }
        const { nome, base64 } = await fotoReduzida(f)
        nomes.push((await api.enviarFotoReport(reg.id, nome, base64)).nome)
      }
      setR(x => ({ ...x, fotos: nomes }))
      await salvar("reports", { ...reg, ...limpo(r), fotos: nomes } as ReportMensal)
    } catch (e) { toast.error(`Foto não enviada: ${(e as Error).message}`) } finally { setEnviando(false) }
  }
  // tira do report na hora; o arquivo só é apagado quando o aviso some sem Desfazer
  const tirarFoto = async (nome: string) => {
    if (!atual) return
    const antes = r.fotos ?? []
    const nomes = antes.filter(x => x !== nome)
    try {
      setR(x => ({ ...x, fotos: nomes }))
      await salvar("reports", { ...atual, ...limpo(r), fotos: nomes } as ReportMensal)
    } catch (e) { toast.error(`Não tirou a foto: ${(e as Error).message}`); return }
    let desfeito = false
    const apagar = () => { if (!desfeito) api.removerFotoReport(atual.id, nome).catch(() => { /* fica órfã na pasta, sem efeito no report */ }) }
    toast("Foto tirada do report", {
      action: { label: "Desfazer", onClick: () => {
        desfeito = true
        setR(x => ({ ...x, fotos: antes }))
        void salvar("reports", { ...atual, ...limpo(r), fotos: antes } as ReportMensal)
      } },
      onAutoClose: apagar,
      onDismiss: apagar,
    })
  }
  const lista = (campo: "entregas" | "proximos" | "apoio", rotulo: string, sugeridos: string[], dica?: string) => {
    const itens = r[campo] ?? []
    const livres = sugeridos.filter(s => !itens.includes(s))
    return (
      <div className="space-y-1.5">
        <p className="text-sm font-semibold">{rotulo}{dica && <span className="font-normal text-muted-foreground"> ({dica})</span>}</p>
        {itens.map((t, i) => (
          <div key={i} className="flex gap-1">
            <Input value={t} onChange={e => setR({ ...r, [campo]: itens.map((x, j) => (j === i ? e.target.value : x)) })} onKeyDown={e => onAtalhoMd(e, v => setR({ ...r, [campo]: itens.map((x, j) => (j === i ? v : x)) }))} />
            <Button size="sm" variant="ghost" title="Tirar" onClick={() => setR({ ...r, [campo]: itens.filter((_, j) => j !== i) })}><X className="size-4" /></Button>
          </div>
        ))}
        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setR({ ...r, [campo]: [...itens, ""] })}><Plus className="size-3.5" />Escrever item</Button>
        {livres.length > 0 && (
          <div className="flex flex-wrap gap-1">
            <span className="text-2xs text-muted-foreground">Sugestões:</span>
            {livres.map(s => (
              <button key={s} type="button" title="Clique para incluir" onClick={() => setR({ ...r, [campo]: [...itens, s] })}
                className="rounded-full border border-dashed px-2 py-0.5 text-2xs text-muted-foreground hover:border-primary hover:text-foreground">+ {s}</button>
            ))}
          </div>
        )}
      </div>
    )
  }
  const num = (s: string) => (s.trim() === "" ? undefined : Math.max(0, Math.min(100, Number(s.replace(",", ".")))))
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onFechar}>
      <div className="h-full w-[min(920px,96vw)] space-y-4 overflow-y-auto bg-background p-5 shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-start gap-2">
          <div>
            <p className="text-xs text-muted-foreground">Report de {rotuloMes(mes)}</p>
            <h2 className="text-lg font-bold">{p.pep ? `${p.pep} · ` : ""}{p.nome}</h2>
          </div>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={onFechar} aria-label="Fechar"><X className="size-4" /></Button>
        </div>

        <div className="space-y-1">
          <p className="text-sm font-semibold">Objetivos <span className="font-normal text-muted-foreground">
            ({objetivo.fonte === "projeto" ? "da aba do projeto" : objetivo.fonte === "engv10" ? "do FAST no EngV10" : objetivo.fonte === "descricao" ? "da descrição do projeto" : "o projeto ainda não tem"}; escreva aqui só se este mês for diferente, ou edite na aba do projeto)</span></p>
          <Textarea rows={3} value={r.objetivos ?? ""} placeholder={objetivo.texto || "Escreva os objetivos na aba do projeto"} onChange={e => setR({ ...r, objetivos: e.target.value })} />
        </div>

        <p className="text-xs text-muted-foreground">Nos textos do mês: **negrito**, *itálico*, # título no começo da linha e - item. Ctrl+B e Ctrl+I marcam o trecho selecionado.</p>
        <div className="grid gap-4 md:grid-cols-2">
          {lista("entregas", "Entregas do mês", sug.entregas)}
          {lista("proximos", "Próximos passos", sug.proximos)}
        </div>

        <div className="space-y-1">
          <p className="text-sm font-semibold">Destaque do mês <span className="font-normal text-muted-foreground">(uma frase; vai na visão geral e no topo do projeto no e-mail. Vazio = a 1ª entrega)</span></p>
          <Input value={r.destaque ?? ""} placeholder={r.entregas?.[0] || "Ex.: Skid de medição montado e testado"} onChange={e => setR({ ...r, destaque: e.target.value })} onKeyDown={e => onAtalhoMd(e, v => setR({ ...r, destaque: v }))} />
        </div>

        {lista("apoio", "Precisamos de vocês", sug.apoio, "decisões, aprovações, acessos ou liberações que dependem do cliente; sai em destaque no e-mail e na visão geral")}

        {/* plano de recuperação (modelo novo do report): sai no slide só quando o prazo está atrasado */}
        {(() => {
          const atrasado = (r.status?.prazo ?? auto.prazo) === "vermelho" || (auto.atraso ?? 0) > 30
          const rec = r.recuperacao ?? {}
          const acoes = rec.acoes ?? []
          const muda = (x: Partial<NonNullable<ReportMensal["recuperacao"]>>) => setR({ ...r, recuperacao: { ...rec, ...x } })
          const mudaAcao = (i: number, x: Partial<{ acao: string; responsavel?: string; ate?: string; dias?: number }>) => muda({ acoes: acoes.map((a, j) => (j === i ? { ...a, ...x } : a)) })
          return (
            <div className={cn("space-y-2 rounded-lg border p-3", atrasado ? "border-[#E8A1A4] bg-[#FDF6F6]" : "border-dashed")}>
              <p className="text-sm font-semibold">Plano de recuperação{" "}
                <span className="font-normal text-muted-foreground">{atrasado ? `(prazo atrasado${auto.atraso ? ` ${auto.atraso} dias` : ""}: sai no slide do projeto)` : "(só sai no slide quando o prazo estiver atrasado)"}</span>
              </p>
              <div className="grid gap-2 sm:grid-cols-[1fr_13rem]">
                <Input value={rec.causa ?? ""} placeholder="Causa do atraso (ex.: atraso na entrega do skid pelo fornecedor)" onChange={e => muda({ causa: e.target.value })} />
                <label className="flex items-center gap-2 text-xs text-muted-foreground">Nova data<Input type="date" value={rec.novaData ?? ""} onChange={e => muda({ novaData: e.target.value || undefined })} /></label>
              </div>
              {acoes.map((a, i) => (
                <div key={i} className="grid items-center gap-2 sm:grid-cols-[1fr_9rem_9.5rem_5rem_auto]">
                  <Input value={a.acao} placeholder="Ação" onChange={e => mudaAcao(i, { acao: e.target.value })} />
                  <Input value={a.responsavel ?? ""} placeholder="Responsável" onChange={e => mudaAcao(i, { responsavel: e.target.value })} />
                  <Input type="date" value={a.ate ?? ""} title="Até quando" onChange={e => mudaAcao(i, { ate: e.target.value || undefined })} />
                  <Input type="number" min={0} value={a.dias ?? ""} placeholder="dias" title="Quantos dias a ação recupera" onChange={e => mudaAcao(i, { dias: e.target.value === "" ? undefined : Number(e.target.value) })} />
                  <Button size="sm" variant="ghost" title="Tirar" onClick={() => muda({ acoes: acoes.filter((_, j) => j !== i) })}><X className="size-4" /></Button>
                </div>
              ))}
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => muda({ acoes: [...acoes, { acao: "" }] })}><Plus className="size-3.5" />Ação de recuperação</Button>
            </div>
          )
        })()}

        <div className="space-y-1">
          <p className="text-sm font-semibold">Riscos / pontos de atenção</p>
          <Textarea rows={3} value={r.riscos ?? ""} onChange={e => setR({ ...r, riscos: e.target.value })} onKeyDown={e => onAtalhoMd(e, v => setR({ ...r, riscos: v }))} placeholder="Sem pontos de atenção no mês." />
          {sug.riscos.some(s => !(r.riscos ?? "").includes(s)) && (
            <div className="flex flex-wrap gap-1">
              <span className="text-2xs text-muted-foreground">Sugestões:</span>
              {sug.riscos.filter(s => !(r.riscos ?? "").includes(s)).map(s => (
                <button key={s} type="button" onClick={() => setR({ ...r, riscos: [r.riscos, s].filter(Boolean).join("\n") })}
                  className="rounded-full border border-dashed px-2 py-0.5 text-2xs text-muted-foreground hover:border-primary hover:text-foreground">+ {s}</button>
              ))}
            </div>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <p className="text-sm font-semibold">Status</p>
            {(["prazo", "custo"] as const).map(k => {
              const manual = r.status?.[k]
              const calculado = auto[k]
              const vale = manual ?? calculado
              return (
                <div key={k} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-16 capitalize">{k}</span>
                  {FAROIS.map(f => (
                    <button key={f.v} type="button" title={f.v} aria-label={`${k} ${f.v}`} onClick={() => setR({ ...r, status: { ...r.status, [k]: f.v } })}
                      className={cn("size-6 rounded-full border-2", vale === f.v ? "border-foreground" : "border-transparent opacity-40")} style={{ background: f.cor }} />
                  ))}
                  {(manual
                    ? <button type="button" className="text-2xs text-primary underline" onClick={() => { const st = { ...r.status }; delete st[k]; setR({ ...r, status: st }) }}>voltar ao automático ({motivo[k]})</button>
                    : <span className="text-2xs text-muted-foreground">automático · {motivo[k]}</span>)}
                </div>
              )
            })}
            <p className="text-2xs text-muted-foreground">Custo: over run até 0% verde, até 10% amarelo, acima vermelho. Prazo: sem atraso verde, até 30 dias amarelo, acima vermelho.</p>
          </div>
          <div className="space-y-2">
            <p className="text-sm font-semibold">Avanço físico (%)</p>
            <div className="flex items-center gap-2 text-sm">
              <label className="flex items-center gap-1">Previsto <Input className="w-20" inputMode="decimal" value={fisicoMostrado?.previsto ?? ""} onChange={e => setR({ ...r, fisico: { ...fisicoMostrado, previsto: num(e.target.value), fonte: "manual" } })} /></label>
              <label className="flex items-center gap-1">Realizado <Input className="w-20" inputMode="decimal" value={fisicoMostrado?.realizado ?? ""} onChange={e => setR({ ...r, fisico: { ...fisicoMostrado, realizado: num(e.target.value), fonte: "manual" } })} /></label>
            </div>
            <p className="text-2xs text-muted-foreground">
              {manual && fisicoCrono
                ? <>Corrigido à mão. <button type="button" className="text-primary underline" onClick={() => { const x = { ...r }; delete x.fisico; setR(x) }}>Voltar ao do cronograma ({fisicoCrono.realizado}% de {fisicoCrono.previsto}%)</button></>
                : fisicoCrono ? `Do cronograma${crono?.dataStatus ? `, status de ${crono.dataStatus.split("-").reverse().join("/")}` : ""} (${crono?.fonte}). Digite só para corrigir.`
                  : p.cronograma ? "Lendo o cronograma do projeto..." : "Sem cronograma ligado (ligue na configuração do projeto): digite aqui."}
            </p>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <p className="text-sm font-semibold">Prazo (término)</p>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-1">Base line <Input type="date" className="w-40" value={baselineVale ?? ""} onChange={e => setR({ ...r, prazo: { ...r.prazo, baseline: e.target.value || undefined } })} /></label>
              <label className="flex items-center gap-1">Tendência <Input type="date" className="w-40" value={tendenciaVale ?? ""} onChange={e => setR({ ...r, prazo: { ...r.prazo, tendencia: e.target.value || undefined } })} /></label>
            </div>
            <p className="text-2xs text-muted-foreground">
              {crono?.baseline ? "Do cronograma (término da linha de base e o atual); mude só para corrigir." : "O desvio em dias sai da diferença. Sem tendência, vale a base line (sem desvio)."}
            </p>
          </div>
          <div className="space-y-2">
            <p className="text-sm font-semibold">Custo final estimado (CFE)</p>
            <Input className="w-48" inputMode="decimal" placeholder={`calculado: ${fmt(est.cfe)}`} value={r.cfe ?? ""}
              onChange={e => { const t = e.target.value.trim(); const n = Number(t.replace(/\./g, "").replace(",", ".")); setR({ ...r, cfe: t && Number.isFinite(n) ? n : undefined }) }} />
            <p className="text-2xs text-muted-foreground">
              {fin.temDados
                ? <>Calculado do SAP: Realizado {din(fin.real)} + Compromissado {din(fin.compromisso)} (já inclui as RCs) = {din(est.comprometido)}; nunca abaixo do Orçamento ({din(fin.budget)}). Digite só para corrigir{fin.moeda === "BRL" ? ", em R$ (a moeda da carteira)" : ""}.</>
                : "Sem dado do SAP para este PEP: digite o CFE."}
            </p>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1">
            <p className="text-sm font-semibold">Segurança e meio ambiente</p>
            <Input value={r.seguranca ?? ""} onChange={e => setR({ ...r, seguranca: e.target.value })} />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold">Comentários</p>
            <Textarea rows={2} value={r.comentarios ?? ""} onChange={e => setR({ ...r, comentarios: e.target.value })} />
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-semibold">Fotos <span className="font-normal text-muted-foreground">(as 3 primeiras entram no PPTX, sem distorcer; a Central reduz e acerta a orientação)</span></p>
          <div className="flex flex-wrap gap-2">
            {(r.fotos ?? []).map(nome => (
              <div key={nome} className="relative">
                {atual && <img src={api.urlFotoReport(atual.id, nome)} alt={nome} className="h-24 w-32 rounded border bg-muted object-contain" />}
                <button type="button" title="Tirar a foto" onClick={() => tirarFoto(nome)} className="absolute top-1 right-1 rounded-full bg-black/60 p-0.5 text-white"><X className="size-3.5" /></button>
              </div>
            ))}
            <label
              onDragOver={e => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setSoltando(true) } }}
              onDragLeave={() => setSoltando(false)}
              onDrop={e => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setSoltando(false); if (!enviando) enviarFotos(e.dataTransfer.files) }}
              className={cn("flex h-24 w-32 cursor-pointer flex-col items-center justify-center gap-1 rounded border border-dashed text-center text-xs text-muted-foreground hover:border-primary", enviando && "opacity-50", soltando && "border-2 border-primary bg-primary/10 text-foreground")}>
              {enviando ? <Loader2 className="size-5 animate-spin" /> : <ImagePlus className="size-5" />}
              {enviando ? "Enviando..." : soltando ? "Solte aqui" : "Adicionar ou arrastar fotos"}
              <input type="file" accept="image/jpeg,image/png" multiple className="hidden" disabled={enviando} onChange={e => { enviarFotos(e.target.files); e.target.value = "" }} />
            </label>
          </div>
        </div>

        <div className="flex items-center gap-2 border-t pt-3">
          <Button onClick={gravar} disabled={gravando}>Salvar report</Button>
          <Button variant="ghost" onClick={onFechar}>Cancelar</Button>
          <span className="ml-auto text-xs text-muted-foreground">As sugestões vêm das tarefas, Zeev, Alocados, SAP e GreenDocs do projeto no mês.</span>
        </div>
      </div>
    </div>
  )
}
