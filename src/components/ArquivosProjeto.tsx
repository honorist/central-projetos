// Aba Arquivos do projeto: a pasta do projeto no SharePoint (sincronizada em 01 - Projetos\<pasta>) navegada
// como no Explorer do Windows: subpastas primeiro (inclusive as vazias), depois os arquivos; clicar na pasta entra
// nela e a trilha no topo volta. Cada item abre no Windows, no SharePoint ou copia o link do SharePoint.
// Também: status do OneDrive em cada item, versões do mesmo documento numa linha só, o que é novo desde a
// última visita, fixar no topo da aba e busca no nome e no conteúdo (PDF, Word, Excel, PowerPoint).
// Arquivo solto com a aba aberta vai para a subpasta que está na tela.
// Só a pasta ligada no cadastro do projeto: nenhuma outra pasta é listada.

import { Fragment, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { AlertCircle, AlertTriangle, Ban, CheckCircle2, ChevronDown, ChevronRight, Cloud, Copy, ExternalLink, FileText, Folder, FolderInput, FolderOpen, Globe, Pin, PinOff, RefreshCw, Search } from "lucide-react"
import * as api from "@/lib/api"
import type { Projeto } from "@/lib/tipos"
import { cn } from "@/lib/utils"
import { useCentral } from "@/store/useCentral"
import { Button } from "@/components/ui/button"
import { Carregando, Secao, Vazio } from "./comum"
import { paraBase64, temArquivo } from "@/lib/soltar"
import { agruparVersoes } from "@/lib/revisoes"
import { marcarVisita, ultimaVisita } from "@/lib/arquivosVistos"
import { BarraGreendocs, TrazerGreendocs } from "./TrazerGreendocs"
import { dispararAtualizacao } from "@/lib/execucoes"

/**
 * Abre o arquivo: no PC, no programa do Windows; na nuvem o servidor devolve o link do SharePoint e ele abre numa
 * aba (02/12/2026). Se o navegador bloquear a aba, o link vai no aviso.
 */
async function abrirNoPcOuSharePoint(projetoId: string, rel: string | undefined, mostrar: boolean, erro: (m: string) => string) {
  try {
    const r = await api.abrirArquivoProjeto(projetoId, rel, mostrar)
    if (r.url && !window.open(r.url, "_blank", "noreferrer")) toast.info("O navegador bloqueou a nova aba", { description: r.url, action: { label: "Abrir", onClick: () => window.open(r.url, "_blank", "noreferrer") } })
  } catch (e) {
    toast.error(erro((e as Error).message))
  }
}

const MB = 1024 * 1024
const tamanho = (b: number) => (b >= MB ? `${(b / MB).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)
const quando = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "-")
const sem = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
const porNome = (a: { nome: string }, b: { nome: string }) => a.nome.localeCompare(b.nome, "pt-BR", { numeric: true, sensitivity: "base" })
const porData = (a: { modificado: string | null }, b: { modificado: string | null }) => (b.modificado ?? "").localeCompare(a.modificado ?? "")
const nomeDe = (rel: string) => rel.split(/[\\/]/).at(-1) ?? rel
const dirDe = (rel: string) => rel.split(/[\\/]/).slice(0, -1).join("\\")

type Ordem = "nome" | "data"
type Conteudo = Awaited<ReturnType<typeof api.pastaProjeto>>
type BuscaConteudo = Awaited<ReturnType<typeof api.conteudoProjeto>>

/** Ícone do status do OneDrive (o mesmo significado dos ícones do Explorer). */
function StatusOneDrive({ estado }: { estado?: api.EstadoOneDrive }) {
  if (!estado) return <span className="inline-block size-3.5 shrink-0" />
  const [Icone, cor, texto] = {
    nuvem: [Cloud, "text-sky-600", "Só na nuvem: abrir baixa do SharePoint"],
    local: [CheckCircle2, "text-[var(--marca-verde-escuro)]", "Neste PC"],
    fixo: [CheckCircle2, "fill-[var(--marca-verde-escuro)] text-white", "Sempre neste PC"],
    sincronizando: [RefreshCw, "animate-spin text-sky-600", "Sincronizando"],
    erro: [AlertCircle, "text-destructive", "Erro de sincronização: veja o OneDrive"],
    aviso: [AlertTriangle, "text-[#B98900]", "Aviso do OneDrive"],
    excluido: [Ban, "text-muted-foreground", "Fora da sincronização"],
  }[estado] as [typeof Cloud, string, string]
  return <span title={texto} aria-label={texto} className="shrink-0"><Icone className={cn("size-3.5", cor)} /></span>
}

const Novo = () => <span className="shrink-0 rounded-full bg-primary/15 px-1.5 text-[10px] font-bold uppercase text-primary">novo</span>

export function ArquivosProjeto({ p }: { p: Projeto }) {
  const salvar = useCentral(s => s.salvar)
  const [rel, setRel] = useState("")
  // o que foi lido fica junto da chave (pasta + recarga): chave diferente da atual = ainda lendo
  const [lido, setLido] = useState<{ chave: string; conteudo?: Conteudo; erro?: string } | null>(null)
  const [status, setStatus] = useState<{ chave: string; mapa: Record<string, api.EstadoOneDrive> } | null>(null)
  const [recarga, setRecarga] = useState(0)
  // muda quando um "Trazer do GreenDocs" começa: a barra de andamento volta a perguntar
  const [rodadaGd, setRodadaGd] = useState(0)
  const [ordem, setOrdem] = useState<Ordem>("nome")
  const [busca, setBusca] = useState("")
  const [todos, setTodos] = useState<api.ArquivoProjeto[] | null>(null)
  const [noConteudo, setNoConteudo] = useState<{ q: string; r: BuscaConteudo } | null>(null)
  const [abertos, setAbertos] = useState<Set<string>>(new Set())
  const [sobre, setSobre] = useState(false)
  const profundidade = useRef(0)
  // última visita: lida ao abrir a aba e gravada ao sair (os "novos" ficam marcados enquanto a aba está aberta)
  const [visto] = useState(() => ultimaVisita(p.id))
  useEffect(() => () => marcarVisita(p.id), [p.id])
  const novo = (m: string | null) => !!visto && !!m && m > visto

  const chave = `${p.id}|${rel}|${recarga}`
  useEffect(() => {
    if (!p.pasta) return
    let vivo = true
    api.pastaProjeto(p.id, rel, visto ?? undefined).then(r => { if (vivo) setLido({ chave, conteudo: r }) }).catch(e => { if (vivo) setLido({ chave, erro: (e as Error).message }) })
    // o status do OneDrive vem depois (leva ~1 s): a lista aparece antes
    api.statusOneDriveProjeto(p.id, rel).then(m => { if (vivo) setStatus({ chave, mapa: m }) }).catch(() => {})
    return () => { vivo = false }
  }, [p.id, p.pasta, rel, chave, visto])
  const atual = lido?.chave === chave ? lido : null
  const conteudo = atual?.conteudo ?? null
  const erro = atual?.erro ?? null
  const estados = status?.chave === chave ? status.mapa : {}

  // busca no nome: em todas as subpastas (a lista completa só é lida quando a busca é usada)
  const termos = sem(busca).split(/\s+/).filter(Boolean)
  useEffect(() => {
    if (!termos.length || todos || !p.pasta) return
    let vivo = true
    api.arquivosProjeto(p.id).then(r => { if (vivo) setTodos(r.arquivos) }).catch(e => toast.error(`Busca: ${(e as Error).message}`))
    return () => { vivo = false }
  }, [termos.length, todos, p.id, p.pasta])
  const achados = useMemo(() => (todos ?? []).filter(a => termos.every(t => sem(a.rel).includes(t))).sort(porData), [todos, termos])

  // busca no conteúdo: espera parar de digitar; enquanto o índice está sendo montado, pergunta de novo a cada 2 s
  const q = busca.trim()
  useEffect(() => {
    if (!p.pasta || q.length < 2) return
    let vivo = true
    let relogio: ReturnType<typeof setTimeout>
    const perguntar = () => api.conteudoProjeto(p.id, q).then(r => {
      if (!vivo) return
      setNoConteudo({ q, r })
      if (r.montando) relogio = setTimeout(perguntar, 2000)
    }).catch(() => {})
    relogio = setTimeout(perguntar, 400)
    return () => { vivo = false; clearTimeout(relogio) }
  }, [p.id, p.pasta, q])
  const conteudoAtual = noConteudo?.q === q ? noConteudo.r : null
  const soNoConteudo = useMemo(() => {
    const noNome = new Set(achados.map(a => a.rel))
    return (conteudoAtual?.achados ?? []).filter(a => !noNome.has(a.rel))
  }, [conteudoAtual, achados])

  const pastas = useMemo(() => [...(conteudo?.pastas ?? [])].sort(ordem === "nome" ? porNome : porData), [conteudo, ordem])
  const grupos = useMemo(() => agruparVersoes(conteudo?.arquivos ?? []).sort((a, b) => (ordem === "nome" ? porNome(a[0], b[0]) : porData(a[0], b[0]))), [conteudo, ordem])
  const trechos = rel ? rel.split(/[\\/]/) : []
  const nomeAtual = trechos.at(-1) ?? p.pasta ?? ""
  const fixos = p.arquivosFixos ?? []

  const recarregar = () => { setTodos(null); setRecarga(r => r + 1) }
  const entrar = (r: string) => { setBusca(""); setRel(r) }
  const abrir = (r?: string, mostrar = false) => abrirNoPcOuSharePoint(p.id, r || undefined, mostrar, m => `Não abriu: ${m}`)
  // nuvem: a lista veio do PC do trabalho; abrir é pelo SharePoint e não há Explorer nem busca no conteúdo
  const naNuvem = conteudo?.daColeta
  const fixar = (r: string) => {
    const ja = fixos.includes(r)
    salvar("projetos", { ...p, arquivosFixos: ja ? fixos.filter(x => x !== r) : [...fixos, r] })
    toast.success(ja ? `"${nomeDe(r)}" saiu dos fixados` : `"${nomeDe(r)}" fixado no topo dos Arquivos`)
  }
  async function sharePoint(r: string) {
    // a janela abre já no clique (senão o navegador bloqueia) e recebe o endereço quando ele chega
    const janela = window.open("about:blank", "_blank")
    try {
      const { url } = await api.linkSharePointProjeto(p.id, r)
      if (janela) { janela.opener = null; janela.location.href = url } else window.open(url, "_blank", "noreferrer")
    } catch (e) {
      janela?.close()
      toast.error(`SharePoint: ${(e as Error).message}`)
    }
  }
  async function copiarLink(r: string, nome: string) {
    try {
      const { url } = await api.linkSharePointProjeto(p.id, r)
      await navigator.clipboard.writeText(url)
      toast.success(`Link de "${nome}" copiado`)
    } catch (e) {
      toast.error(`Não copiou: ${(e as Error).message}`)
    }
  }
  async function soltar(lista: FileList) {
    for (const f of [...lista]) {
      const id = toast.loading(`Copiando ${f.name} para ${nomeAtual}...`)
      try {
        const r = await api.enviarArquivoProjeto(p.id, f.name, await paraBase64(f), rel || undefined)
        toast.success(`${r.nome} copiado para ${nomeAtual}`, { id, description: r.arquivo })
      } catch (e) {
        toast.error(`${f.name}: ${(e as Error).message}`, { id })
      }
    }
    recarregar()
  }

  if (!p.pasta) return <Vazio>Ligue a pasta do projeto (OneDrive) nas Propriedades para ver os arquivos aqui.</Vazio>

  const acoes = (r: string, nome: string, ehArquivo: boolean) => (
    <span className="flex w-[6rem] shrink-0 items-center justify-end">
      <span className="flex items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
        {ehArquivo && !naNuvem && <Acao titulo={`Mostrar ${nome} na pasta`} onClick={() => abrir(r, true)}><FolderOpen className="size-3.5" /></Acao>}
        {!ehArquivo && !naNuvem && <Acao titulo={`Abrir ${nome} no Windows`} onClick={() => abrir(r)}><ExternalLink className="size-3.5" /></Acao>}
        <Acao titulo={`Abrir ${nome} no SharePoint`} onClick={() => sharePoint(r)}><Globe className="size-3.5" /></Acao>
        <Acao titulo={`Copiar link do SharePoint de ${nome}`} onClick={() => copiarLink(r, nome)}><Copy className="size-3.5" /></Acao>
      </span>
      {ehArquivo && (
        <Acao titulo={fixos.includes(r) ? `Tirar ${nome} dos fixados` : `Fixar ${nome} no topo dos Arquivos`} onClick={() => fixar(r)}
          className={fixos.includes(r) ? "text-primary" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}>
          <Pin className={cn("size-3.5", fixos.includes(r) && "fill-current")} />
        </Acao>
      )}
    </span>
  )

  const linhaArquivo = (a: api.PastaArquivo, extra?: React.ReactNode, recuo = false) => (
    <li key={a.rel} className={cn("group flex items-center gap-2 py-1 text-sm", recuo && "pl-6 text-muted-foreground")}>
      <FileText className="size-4 shrink-0 text-muted-foreground" />
      <button type="button" className="min-w-0 truncate text-left hover:text-primary hover:underline" title={`Abrir ${a.nome}`} onClick={() => abrir(a.rel)}>{a.nome}</button>
      <StatusOneDrive estado={estados[a.nome]} />
      {novo(a.modificado) && <Novo />}
      <span className="min-w-0 flex-1">{extra}</span>
      <span className="hidden w-32 shrink-0 text-right text-xs text-muted-foreground tabular-nums sm:inline">{quando(a.modificado)}</span>
      <span className="w-20 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{tamanho(a.tamanho)}</span>
      {acoes(a.rel, a.nome, true)}
    </li>
  )

  const cabecalho = (
    <div className="flex items-center gap-2 border-b pb-1 text-xs font-semibold text-muted-foreground">
      <button type="button" className={cn("flex-1 text-left hover:text-foreground", ordem === "nome" && "text-foreground")} onClick={() => setOrdem("nome")}>Nome{ordem === "nome" && " ▲"}</button>
      <button type="button" className={cn("hidden w-32 text-right hover:text-foreground sm:block", ordem === "data" && "text-foreground")} onClick={() => setOrdem("data")}>Modificado{ordem === "data" && " ▼"}</button>
      <span className="w-20 text-right">Tamanho</span>
      <span className="w-[6rem]" />
    </div>
  )

  const leitura = conteudoAtual?.montando ? `lendo o conteúdo dos arquivos: ${conteudoAtual.feitos} de ${conteudoAtual.total}` : ""

  return (
    <div className="relative space-y-3" data-soltar-proprio
      onDragEnter={e => { if (!temArquivo(e)) return; profundidade.current++; setSobre(true) }}
      onDragOver={e => { if (temArquivo(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy" } }}
      onDragLeave={e => { if (!temArquivo(e)) return; profundidade.current = Math.max(0, profundidade.current - 1); if (!profundidade.current) setSobre(false) }}
      onDrop={e => {
        if (!temArquivo(e)) return
        // a página do projeto também recebe arquivos (para a raiz): o preventDefault avisa que já foi tratado aqui
        e.preventDefault()
        profundidade.current = 0
        setSobre(false)
        void soltar(e.dataTransfer.files)
      }}>
      <div className="flex flex-wrap items-center gap-2">
        {/* celular: o caminho fica numa linha inteira e os botões descem (02/12/2026) */}
        <nav aria-label="Caminho da pasta" className="flex min-w-0 flex-1 basis-full flex-wrap items-center gap-0.5 text-sm md:basis-auto">
          <button type="button" className={cn("rounded px-1.5 py-0.5 hover:bg-accent", !trechos.length && "font-semibold")} onClick={() => entrar("")}>{p.pasta}</button>
          {trechos.map((t, i) => (
            <span key={i} className="flex items-center gap-0.5">
              <ChevronRight className="size-3.5 text-muted-foreground" />
              <button type="button" className={cn("rounded px-1.5 py-0.5 hover:bg-accent", i === trechos.length - 1 && "font-semibold")} onClick={() => entrar(trechos.slice(0, i + 1).join("\\"))}>{t}</button>
            </span>
          ))}
        </nav>
        {/* na nuvem o PC do trabalho baixa para a pasta dele, pela ponte (02/12/2026) */}
        <TrazerGreendocs p={p} aoTerminar={recarregar} naNuvem={!!naNuvem} aoComecar={() => setRodadaGd(n => n + 1)} />
        {naNuvem
          ? <Button size="sm" variant="outline" onClick={() => void dispararAtualizacao("arquivos")} title="Pede ao PC do trabalho a lista nova das pastas (ele precisa estar ligado)"><RefreshCw className="size-4" />Pedir lista nova ao PC</Button>
          : <Button size="sm" variant="outline" onClick={recarregar} title="Ler a pasta de novo"><RefreshCw className="size-4" />Recarregar</Button>}
        {!naNuvem && <Button size="sm" variant="outline" onClick={() => abrir(rel)} title="Abrir esta pasta no Explorer"><ExternalLink className="size-4" />Abrir no Windows</Button>}
        <Button size="sm" variant="outline" onClick={() => sharePoint(rel)} title="Abrir esta pasta no SharePoint"><Globe className="size-4" />SharePoint</Button>
        <Button size="sm" variant="outline" onClick={() => copiarLink(rel, nomeAtual)} title="Copiar o link do SharePoint desta pasta"><Copy className="size-4" />Copiar link</Button>
      </div>

      <BarraGreendocs p={p} reinicio={rodadaGd} />

      {naNuvem && (
        <p className="rounded-md border border-dashed px-3 py-1.5 text-xs text-muted-foreground">
          Lista enviada pelo PC do trabalho{naNuvem.pc ? ` (${naNuvem.pc})` : ""}{naNuvem.em ? ` em ${new Date(naNuvem.em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}. Os arquivos abrem no SharePoint; enviar arquivo e buscar dentro do conteúdo, só na Central do PC.
        </p>
      )}

      <div className="relative">
        <Search className="absolute left-2.5 top-2 size-4 text-muted-foreground" />
        <input className="h-8 w-full rounded-md border bg-card pl-8 pr-2 text-sm" placeholder="Buscar no nome e dentro dos arquivos (PDF, Word, Excel, PowerPoint), em todas as subpastas" aria-label="Buscar arquivo" value={busca} onChange={e => setBusca(e.target.value)} />
      </div>

      {termos.length ? (
        <div className="space-y-3">
          <Secao titulo={todos ? `No nome (${achados.length})` : "No nome"}>
            {!todos ? <Carregando tipo="tabela" rotulo="Lendo todas as subpastas" /> : !achados.length ? <p className="text-sm text-muted-foreground">Nenhum arquivo com "{busca}" no nome.</p> : (
              <ul className="divide-y">
                {achados.map(a => linhaArquivo(a, <IrParaPasta dir={a.dir} entrar={entrar} />))}
              </ul>
            )}
          </Secao>
          <Secao titulo={q.length < 2 ? "Dentro dos arquivos" : `Dentro dos arquivos (${soNoConteudo.length})`} acao={leitura && <span className="text-xs text-muted-foreground">{leitura}</span>}>
            {q.length < 2 ? <p className="text-sm text-muted-foreground">Digite ao menos 2 letras.</p>
              : !conteudoAtual ? <Carregando tipo="tabela" rotulo="Procurando dentro dos arquivos" />
              : !soNoConteudo.length ? <p className="text-sm text-muted-foreground">{conteudoAtual.montando ? "Nada ainda; a leitura continua." : `Nenhum outro arquivo tem "${q}" no conteúdo.`}{conteudoAtual.pulados > 0 && ` ${conteudoAtual.pulados} arquivo(s) só na nuvem ou grandes demais não foram lidos.`}</p>
              : (
                <ul className="divide-y">
                  {soNoConteudo.map(a => (
                    <li key={a.rel} className="group flex items-start gap-2 py-1.5 text-sm">
                      <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <button type="button" className="hover:text-primary hover:underline" title={`Abrir ${a.rel}`} onClick={() => abrir(a.rel)}>{nomeDe(a.rel)}</button>
                        <IrParaPasta dir={dirDe(a.rel)} entrar={entrar} />
                        <p className="line-clamp-2 text-xs text-muted-foreground"><Realce texto={a.trecho} termos={termos} /></p>
                      </div>
                      {acoes(a.rel, nomeDe(a.rel), true)}
                    </li>
                  ))}
                </ul>
              )}
          </Secao>
        </div>
      ) : erro ? (
        <Vazio acao={{ rotulo: "Tentar de novo", onClick: recarregar }}>Não deu para ler a pasta: {erro}</Vazio>
      ) : !conteudo ? (
        <Carregando tipo="tabela" rotulo="Lendo a pasta" />
      ) : (
        <section className="rounded-xl border bg-card p-4">
          {cabecalho}
          {!pastas.length && !grupos.length ? <Vazio>Pasta vazia. Arraste arquivos para cá para copiar para "{nomeAtual}".</Vazio> : (
            <ul className="divide-y">
              {pastas.map(d => (
                <li key={d.rel} className={cn("group flex items-center gap-2 py-1 text-sm", !d.itens && "text-muted-foreground")}>
                  <Folder className={cn("size-4 shrink-0", d.itens ? "fill-[var(--marca-verde-escuro)]/15 text-[var(--marca-verde-escuro)]" : "text-muted-foreground")} />
                  <button type="button" className="min-w-0 truncate text-left hover:text-primary hover:underline" title={`Entrar em ${d.nome}`} onClick={() => entrar(d.rel)}>{d.nome}</button>
                  <StatusOneDrive estado={estados[d.nome]} />
                  {d.novos > 0 && <span className="shrink-0 rounded-full bg-primary/15 px-1.5 text-[10px] font-bold text-primary" title="Arquivos novos ou alterados desde a sua última visita">{d.novos} {d.novos === 1 ? "novo" : "novos"}</span>}
                  <span className="flex-1" />
                  <span className="hidden w-32 shrink-0 text-right text-xs text-muted-foreground tabular-nums sm:inline">{d.itens ? quando(d.modificado) : ""}</span>
                  <span className="w-20 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{d.itens ? `${d.itens} ${d.itens === 1 ? "arquivo" : "arquivos"}` : "vazia"}</span>
                  {acoes(d.rel, d.nome, false)}
                </li>
              ))}
              {grupos.map(([atualV, ...antigas]) => {
                const aberto = abertos.has(atualV.rel)
                const alternar = () => setAbertos(s => { const n = new Set(s); if (n.has(atualV.rel)) n.delete(atualV.rel); else n.add(atualV.rel); return n })
                return (
                  <Fragment key={atualV.rel}>
                    {linhaArquivo(atualV, antigas.length > 0 && (
                      <button type="button" onClick={alternar} aria-expanded={aberto} title="Versões anteriores deste documento"
                        className="inline-flex items-center gap-0.5 rounded-full border px-1.5 text-[11px] text-muted-foreground hover:bg-accent">
                        {aberto ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}+{antigas.length} {antigas.length === 1 ? "versão anterior" : "versões anteriores"}
                      </button>
                    ))}
                    {aberto && antigas.map(a => linhaArquivo(a, undefined, true))}
                  </Fragment>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {sobre && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-start justify-center rounded-xl border-2 border-dashed border-primary bg-primary/10 pt-24">
          <div className="flex items-center gap-2 rounded-full bg-card px-4 py-2 text-sm font-semibold shadow">
            <FolderInput className="size-4 text-primary" />
            Solte para copiar para "{nomeAtual}"
          </div>
        </div>
      )}
    </div>
  )
}

/** Arquivos fixados no topo da aba Arquivos do projeto: abrem com um clique; o alfinete tira da lista. */
export function ArquivosFixos({ p }: { p: Projeto }) {
  const salvar = useCentral(s => s.salvar)
  const fixos = p.arquivosFixos ?? []
  if (!fixos.length || !p.pasta) return null
  const abrir = (r: string) => abrirNoPcOuSharePoint(p.id, r, false, m => `Não abriu: ${m}. Se o arquivo mudou de lugar, tire e fixe de novo.`)
  const tirar = (r: string) => salvar("projetos", { ...p, arquivosFixos: fixos.filter(x => x !== r) })
  return (
    <Secao titulo="Arquivos fixados">
      <ul className="space-y-1">
        {fixos.map(r => (
          <li key={r} className="group flex items-center gap-2 text-sm">
            <FileText className="size-4 shrink-0 text-muted-foreground" />
            <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-primary hover:underline" title={`Abrir ${r}`} onClick={() => abrir(r)}>{nomeDe(r)}</button>
            <Acao titulo={`Tirar ${nomeDe(r)} do Cadastro`} onClick={() => tirar(r)} className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"><PinOff className="size-3.5" /></Acao>
          </li>
        ))}
      </ul>
    </Secao>
  )
}

function IrParaPasta({ dir, entrar }: { dir: string; entrar: (r: string) => void }) {
  return <button type="button" className="ml-2 text-xs text-muted-foreground hover:text-primary hover:underline" title="Ir para a subpasta" onClick={() => entrar(dir)}>{dir || "(raiz)"}</button>
}

/** Trecho com as palavras da busca em destaque. */
function Realce({ texto, termos }: { texto: string; termos: string[] }) {
  const base = sem(texto)
  const marcas: [number, number][] = []
  for (const t of termos) for (let i = base.indexOf(t); i >= 0; i = base.indexOf(t, i + t.length)) marcas.push([i, i + t.length])
  marcas.sort((a, b) => a[0] - b[0])
  const partes: React.ReactNode[] = []
  let pos = 0
  for (const [ini, fim] of marcas) {
    if (ini < pos) continue
    partes.push(texto.slice(pos, ini), <mark key={ini} className="rounded bg-primary/20 px-0.5 text-foreground">{texto.slice(ini, fim)}</mark>)
    pos = fim
  }
  partes.push(texto.slice(pos))
  return <>{partes}</>
}

function Acao({ titulo, onClick, children, className }: { titulo: string; onClick: () => void; children: React.ReactNode; className?: string }) {
  return (
    <button type="button" className={cn("rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground", className)} title={titulo} aria-label={titulo} onClick={onClick}>
      {children}
    </button>
  )
}
