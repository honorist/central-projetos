// Janela dos termos do projeto, aberta pela tela Hoje.
// O centro é a trilha do ciclo TAP > TRP > TRD > TEP: a forma do círculo diz a situação (cheio = aprovado,
// anel = em andamento, vazado = não emitido) e a linha se preenche até o último termo aprovado. As SMs
// (solicitações de mudança) não são etapa: podem ser várias, ficam num botão à parte com a quantidade.
// Clicar noutro termo troca o que é mostrado, sem fechar. "Abrir no GreenDocs" vai ao item no site;
// "Abrir o PDF aprovado" abre o arquivo que a coleta já baixou para a pasta do projeto.

import { useEffect, useState } from "react"
import { ExternalLink, FileCheck2, Link2, Search, Unlink } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import * as api from "@/lib/api"
import { exemploDocumento } from "@/lib/configPublica"
import { urlGreendocs, urlGreendocsItem } from "@/lib/links"
import { situacaoDasSms, termoAprovado, type LinhaProjeto, type SiglaJanela, type TermoLinha } from "@/lib/projetosHoje"
import type { TermoLigado, TermoProjeto } from "@/lib/tipos"
import { useCentral } from "@/store/useCentral"
import { cn } from "@/lib/utils"
import { diasEntre, hojeISO } from "@/lib/vinculos"
import { Dias } from "./comum"

type Baixados = Record<string, { rel: string }>
type Situacao = TermoLinha["situacao"]

const FORMA: Record<Situacao, string> = {
  ok: "bg-[var(--marca-verde)] border-[var(--marca-verde)] text-white",
  andamento: "bg-card border-[var(--status-warning)] text-[var(--selo-aviso-texto-forte)] border-[3px]",
  nao: "bg-card border-dashed border-muted-foreground/50 text-muted-foreground",
}

function Passo({ sigla, nome, situacao, ativo, onClick }: { sigla: string; nome: string; situacao: Situacao; ativo: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={ativo}
      className="group relative z-10 flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-lg py-1 focus-visible:outline-none">
      <span className={cn(
        "grid place-items-center rounded-full border-2 font-[family-name:var(--font-display)] leading-none transition-all duration-200",
        ativo ? "size-12 text-lg shadow-[0_0_0_4px_var(--background),0_0_0_6px_var(--marca-verde)] sm:size-14 sm:text-xl" : "size-10 text-sm group-hover:scale-105 group-focus-visible:shadow-[0_0_0_3px_var(--marca-verde)] sm:size-11 sm:text-base",
        FORMA[situacao],
      )}>{sigla}</span>
      <span className={cn("text-center text-2xs leading-tight sm:text-xs", ativo ? "font-bold text-foreground" : "text-muted-foreground")}>{nome}</span>
    </button>
  )
}

/** Até 2 nomes por extenso; mais que isso, os 2 primeiros e "mais N" (a lista inteira fica no title). */
function resumirPessoas(nomes?: string) {
  const l = (nomes ?? "").split(/,\s*/).map(x => x.trim()).filter(Boolean)
  return l.length <= 2 ? l.join(" e ") : `${l.slice(0, 2).join(", ")} e mais ${l.length - 2}`
}

function situacaoTexto(d: TermoProjeto) {
  if (termoAprovado(d)) return { cor: "text-[var(--marca-verde-escuro)]", texto: "Aprovado" }
  const etapa = d.etapa?.replace(/^Aprovação Adicional /, "Aprovação de ") ?? "Em andamento"
  return { cor: "text-[var(--selo-aviso-texto-forte)]", texto: d.comQuem ? `${etapa}, com ${resumirPessoas(d.comQuem)}` : etapa }
}

type Achado = Awaited<ReturnType<typeof api.buscarTermoGreendocs>>[number]

/** Liga um documento do GreenDocs (antigo, sem o PEP ou de outro tipo de item) como termo do projeto. */
function LigarTermo({ projetoId, sigla, titulo }: { projetoId: string; sigla: SiglaJanela; titulo: string }) {
  const projeto = useCentral(st => st.projetos.find(x => x.id === projetoId))
  const salvar = useCentral(st => st.salvar)
  const [texto, setTexto] = useState("")
  const [achados, setAchados] = useState<Achado[] | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const procurar = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (texto.trim().length < 5) { toast.error(`Digite o número do documento, por exemplo ${exemploDocumento()}`); return }
    setOcupado(true)
    try { setAchados(await api.buscarTermoGreendocs(texto.trim())) } catch (er) { toast.error((er as Error).message) } finally { setOcupado(false) }
  }
  const ligar = async (d: Achado) => {
    if (!projeto) return
    const novo: TermoLigado = { tipo: sigla, docId: d.docId, item: d.item, ...(d.rev ? { rev: d.rev } : {}), ...(d.etapa ? { etapa: d.etapa } : {}), concluido: d.concluido, ...(d.comQuem ? { comQuem: d.comQuem } : {}), ...(d.desde ? { desde: d.desde } : {}), ...(d.proximo ? { proximo: d.proximo } : {}), ...(d.proximaEtapa ? { proximaEtapa: d.proximaEtapa } : {}), ...(d.proximoFim ? { proximoFim: true } : {}), ligadoEm: new Date().toISOString() }
    const lista = [...(projeto.termosLigados ?? []).filter(x => x.docId !== d.docId), novo]
    if (await salvar("projetos", { ...projeto, termosLigados: lista })) {
      toast.success(`${d.item} ligado como ${sigla} de ${projeto.nome}`)
      setAchados(null); setTexto("")
    }
  }
  return (
    <div className="mt-4 rounded-lg border bg-card p-3">
      <p className="mb-1 text-sm font-semibold">{titulo}</p>
      <p className="mb-2 text-xs text-muted-foreground">Para documentos cadastrados sem o PEP ou como documento de estudo. Digite o número e escolha o documento certo.</p>
      <form onSubmit={procurar} className="flex flex-col gap-2 sm:flex-row">
        <Input value={texto} onChange={e => setTexto(e.target.value)} placeholder={`Ex.: ${exemploDocumento()}`} className="h-8" aria-label="Número do documento no GreenDocs" />
        <Button type="submit" size="sm" disabled={ocupado}><Search className="size-4" />{ocupado ? "Procurando..." : "Procurar"}</Button>
      </form>
      {achados && !achados.length && <p className="mt-2 text-xs text-muted-foreground">Nenhum documento com esse número no GreenDocs (Multi Projetos). Confira o número.</p>}
      {achados && achados.length > 0 && (
        <ul className="mt-2 divide-y rounded-md border">
          {achados.map(d => (
            <li key={d.docId} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
              <div className="min-w-0 flex-1 basis-56">
                <div className="text-sm font-semibold break-words">{d.item}{d.rev ? <span className="font-normal text-muted-foreground"> revisão {d.rev}</span> : null}</div>
                <div className="text-2xs break-words text-muted-foreground" title={d.comQuem || undefined}>
                  {termoAprovado(d) ? "aprovado" : d.etapa}{d.comQuem ? `, com ${resumirPessoas(d.comQuem)}` : ""}{d.desde && !termoAprovado(d) ? `, desde ${d.desde.split("-").reverse().join("/")}` : ""}
                </div>
              </div>
              <Button size="sm" variant="outline" className="shrink-0" onClick={() => ligar(d)}><Link2 className="size-4" />Ligar como {sigla}</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function JanelaTermo({ linha, sigla, onFechar }: { linha: LinhaProjeto; sigla: SiglaJanela; onFechar: () => void }) {
  const [ativa, setAtiva] = useState<SiglaJanela>(sigla)
  const [baixados, setBaixados] = useState<Baixados | null>(null)
  useEffect(() => {
    let vivo = true
    api.arquivosBaixados().then(r => vivo && setBaixados(r[linha.projeto.id] ?? {})).catch(() => vivo && setBaixados({}))
    return () => { vivo = false }
  }, [linha.projeto.id])

  const termos = linha.termos
  const etapa = ativa === "SM" ? null : termos.find(x => x.sigla === ativa) ?? termos[0]
  // a linha da trilha vai até o último termo aprovado (fração entre o primeiro e o último círculo)
  const ultimoOk = termos.reduce((u, x, i) => (x.situacao === "ok" ? i : u), -1)
  const [preenche, setPreenche] = useState(0)
  useEffect(() => { const id = requestAnimationFrame(() => setPreenche(ultimoOk <= 0 ? 0 : ultimoOk / (termos.length - 1))); return () => cancelAnimationFrame(id) }, [ultimoOk, termos.length])

  const abrirPdf = (rel: string) => api.abrirArquivoProjeto(linha.projeto.id, rel).catch(e => toast.error(`O PDF não abriu: ${(e as Error).message}`))
  const abrirSite = (url: string) => window.open(url, "_blank", "noopener")
  const projeto = useCentral(st => st.projetos.find(x => x.id === linha.projeto.id))
  const salvar = useCentral(st => st.salvar)
  const ligadoAMao = (docId?: number) => docId !== undefined && !!projeto?.termosLigados?.some(x => x.docId === docId)
  const desligar = async (docId: number) => {
    if (!projeto) return
    if (await salvar("projetos", { ...projeto, termosLigados: (projeto.termosLigados ?? []).filter(x => x.docId !== docId) })) toast.success("Documento desligado do projeto")
  }

  /** Um documento: código, situação, dias na etapa, quem vem depois e as ações. */
  const Documento = ({ d }: { d: TermoProjeto }) => {
    const arq = d.docId !== undefined ? baixados?.[`gd:${d.docId}`] : undefined
    const s = situacaoTexto(d)
    return (
      <div>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-[family-name:var(--font-display)] text-2xl leading-none tracking-wide break-all text-foreground sm:text-3xl">{d.item}</span>
          {d.rev && <span className="text-sm text-muted-foreground">revisão {d.rev}</span>}
          {etapa && d.tipo !== etapa.sigla && <span className="text-sm text-muted-foreground">({d.tipo})</span>}
        </div>
        <p className={cn("mt-1 text-sm font-semibold break-words", s.cor)} title={d.comQuem || undefined}>{s.texto}</p>
        {!termoAprovado(d) && d.desde && (
          <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Dias dias={diasEntre(d.desde, hojeISO())} />
            <span>parado nesta etapa desde {d.desde.split("-").reverse().join("/")}</span>
          </p>
        )}
        {!termoAprovado(d) && (d.proximo || d.proximoFim) && (
          <p className="mt-1.5 text-xs text-muted-foreground">
            Depois: {d.proximoFim ? <b className="text-foreground">termo finalizado</b> : <><b className="text-foreground">{d.proximo}</b>{d.proximaEtapa ? ` (${d.proximaEtapa})` : ""}</>}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {arq && <Button size="sm" onClick={() => abrirPdf(arq.rel)}><FileCheck2 className="size-4" />Abrir o PDF aprovado</Button>}
          {d.docId !== undefined && <Button size="sm" variant="outline" onClick={() => abrirSite(urlGreendocsItem(d.docId!))}><ExternalLink className="size-4" />Abrir no GreenDocs</Button>}
          {ligadoAMao(d.docId) && <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => desligar(d.docId!)} title="Ligado à mão: tirar este documento do projeto"><Unlink className="size-4" />Desligar</Button>}
        </div>
        {arq && <p className="mt-2 text-2xs break-all text-muted-foreground" title={arq.rel}>Na pasta do projeto: {arq.rel.replace(/\\/g, " / ")}</p>}
        {/Migrad/i.test(d.etapa ?? "") && !arq && <p className="mt-2 text-2xs text-muted-foreground">Este documento foi migrado para o Meridian: o PDF aprovado está lá.</p>}
        {d.tipo !== "SM" && termoAprovado(d) && baixados && !arq && !/Migrad/i.test(d.etapa ?? "") && (
          <p className="mt-2 text-2xs text-muted-foreground">{linha.projeto.pasta ? "O PDF aprovado ainda não foi baixado para a pasta do projeto; ele vem na próxima coleta do GreenDocs." : "O projeto não tem pasta ligada, então o PDF aprovado não é baixado. Ligue a pasta no cadastro do projeto."}</p>
        )}
      </div>
    )
  }

  const sms = linha.sms
  const situacaoSm = situacaoDasSms(sms)

  return (
    <Dialog open onOpenChange={a => !a && onFechar()}>
      <DialogContent className="max-h-[90vh] w-[calc(100vw-1.5rem)] gap-0 overflow-x-hidden overflow-y-auto p-0 sm:max-w-xl"
        // ao ligar ou desligar, o botão clicado some da tela e o foco cai fora da janela: isso não é "clicar fora"
        onFocusOutside={e => e.preventDefault()}>
        <DialogHeader className="px-4 pt-5 pb-2 text-left sm:px-6">
          <DialogTitle className="pr-6 text-lg leading-snug">{linha.projeto.nome}</DialogTitle>
          <DialogDescription>Termos do projeto no GreenDocs</DialogDescription>
        </DialogHeader>

        {/* trilha do ciclo e, à parte, as solicitações de mudança */}
        <div className="mx-2 mt-2 mb-4 flex items-start gap-2 sm:mx-6 sm:gap-4">
          <div className="relative flex min-w-0 flex-1 justify-between">
            <div className="absolute top-[calc(0.25rem+1.5rem)] right-[12.5%] left-[12.5%] h-1 -translate-y-1/2 rounded-full bg-muted sm:top-[calc(0.25rem+1.75rem)]" aria-hidden>
              <div className="h-full rounded-full bg-[var(--marca-verde-escuro)] transition-[width] duration-700 ease-out motion-reduce:transition-none" style={{ width: `${preenche * 100}%` }} />
            </div>
            {termos.map(x => <Passo key={x.sigla} sigla={x.sigla} nome={x.nome} situacao={x.situacao} ativo={ativa === x.sigla} onClick={() => setAtiva(x.sigla)} />)}
          </div>
          <div className="w-px self-stretch bg-border" aria-hidden />
          <div className="w-16 shrink-0 sm:w-20">
            <Passo sigla={sms.length ? `SM ${sms.length}` : "SM"} nome="Mudanças" situacao={situacaoSm} ativo={ativa === "SM"} onClick={() => setAtiva("SM")} />
          </div>
        </div>

        <div className="border-t bg-muted/40 px-4 py-5 sm:px-6">
          {etapa ? (
            !etapa.termos.length ? (
              <div className="space-y-3">
                <p className="text-sm">Nenhum {etapa.sigla} ({etapa.nome.toLowerCase()}) achado pelo PEP do projeto. Um termo novo, emitido com o PEP, aparece aqui sozinho.</p>
                <Button variant="outline" size="sm" onClick={() => abrirSite(urlGreendocs())}><ExternalLink className="size-4" />Abrir o GreenDocs</Button>
                <LigarTermo projetoId={linha.projeto.id} sigla={etapa.sigla} titulo="Ligar um documento que já existe" />
              </div>
            ) : (
              <div className="space-y-5">{etapa.termos.map(d => <Documento key={`${d.docId}-${d.rev}`} d={d} />)}</div>
            )
          ) : (
            <div>
              <p className="mb-3 text-sm font-semibold">{sms.length ? `${sms.length} solicitação(ões) de mudança` : "Nenhuma solicitação de mudança achada pelo PEP do projeto."}</p>
              {sms.length > 0 && <div className="space-y-5 divide-y [&>*:not(:first-child)]:pt-5">{sms.map(d => <Documento key={`${d.docId}-${d.rev}`} d={d} />)}</div>}
              <LigarTermo projetoId={linha.projeto.id} sigla="SM" titulo={sms.length ? "Ligar outra SM que já existe" : "Ligar uma SM que já existe"} />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
