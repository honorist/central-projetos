// Programação semanal dos alocados da contratada (reunião de segunda): a Central sugere pelo
// portal, o usuário ajusta (bloco, prioridade, meta, data, situação) e o combinado
// fica salvo em dados/semanas. Daqui saem o slide e o rascunho do email.

import { useState } from "react"
import { CalendarRange, Check, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, ListChecks, Mail, Maximize2, Minimize2, Pencil, RotateCcw, Star } from "lucide-react"
import { ir } from "@/lib/rota"
import { AlocadosOs } from "./AlocadosOs"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import * as api from "@/lib/api"
import type { BlocoSemana, ItemSemana } from "@/lib/tipos"
import {
  BLOCOS, urlPortal, contagem, ddmm, itensDaSemana, linhas, emOrdemDeProjetista, montarEmail, porBloco, porProjetista, semanaDe, semanaVizinha, situacaoTexto, statusSugerido, type LinhaSemana,
} from "@/lib/programacao"
import { data } from "@/lib/format"
import { useTelaCheia } from "@/lib/telaCheia"
import { dispararAtualizacao } from "@/lib/execucoes"
import { cn } from "@/lib/utils"
import { BotaoAtualizar, EstadoExecucao } from "./Atualizar"
import { CampoData, CampoTexto, Contador, Vazio } from "./comum"
import { EditarOsPortal } from "./EditarOsPortal"
import type { Cobranca } from "@/lib/cobranca"
import { DialogEmail } from "./Cobranca"
import { assinaturaPortal, rotulo } from "@/lib/configPublica"

const chave = (i: { os: string; bloco: BlocoSemana }) => `${i.os}|${i.bloco}`

/** Aba Alocados (da contratada): "OS abertas" (tudo do portal) e "Programação da semana" (exibição, com ajuste). */
export function ProgramacaoView({ sub, os }: { sub?: string; os?: string }) {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const semana = sub === "semana"
  return (
    <div className="space-y-3">
      <div className="flex gap-1">
        <Button size="sm" variant={!semana ? "default" : "outline"} className="rounded-full" onClick={() => ir("/alocados/os")}>
          <ListChecks className="size-4" />OS abertas{snaps.alocados ? ` (${snaps.alocados.projetos.length})` : ""}
        </Button>
        <Button size="sm" variant={semana ? "default" : "outline"} className="rounded-full" onClick={() => ir("/alocados/semana")}>
          <CalendarRange className="size-4" />Programação da semana
        </Button>
      </div>
      {semana ? <ProgramacaoSemana /> : <AlocadosOs os={os ? decodeURIComponent(os) : undefined} />}
    </div>
  )
}

function ProgramacaoSemana() {
  const { snaps, remover } = useCentral(useShallow(s => ({ snaps: s.snaps, remover: s.remover })))
  const [inicio, setInicio] = useState(() => semanaDe().inicio)
  const [detalhe, setDetalhe] = useState<LinhaSemana | null>(null)
  const [gerando, setGerando] = useState(false)
  // abre só para ver (feito, esta semana, pendências); "Ajustar a semana" liga a edição e o backlog
  const [ajustando, setAjustando] = useState(false)
  const { ref, cheia: telaCheia, alternar } = useTelaCheia()
  const cheia = telaCheia || !ajustando
  const edita = ajustando && !telaCheia
  const snap = snaps.alocados
  const { fim } = semanaDe(inicio)
  const { salva, itens, gravar } = useSemana(inicio)
  const ls = linhas(itens, snap)
  const c = contagem(itens)
  const mudar = (l: LinhaSemana, patch: Partial<ItemSemana>) =>
    gravar(itens.map(i => (chave(i) === chave(l) ? { ...i, ...patch } : i)))
  async function mover(l: LinhaSemana, bloco: BlocoSemana) {
    if (itens.some(i => i.os === l.os && i.bloco === bloco)) return toast.info(`A OS ${l.os} já está em ${BLOCOS.find(b => b.id === bloco)?.titulo}`)
    await mudar(l, { bloco, ...(bloco === "semana" && !l.meta ? { meta: "Finalizar" } : {}) })
    // pergunta se muda também o status no portal da contratada (nunca muda sem confirmação)
    const sugerido = statusSugerido(bloco, l.parcial)
    if (sugerido && sugerido !== l.status) setPortal({ l, status: sugerido })
  }
  const [portal, setPortal] = useState<{ l: LinhaSemana; status: string } | null>(null)

  async function slide() {
    setGerando(true)
    try {
      const corpo = { inicio, fim, contagem: c, realizado: emOrdemDeProjetista(porBloco(ls, "realizado")), semana: emOrdemDeProjetista(porBloco(ls, "semana")),
        backlog: emOrdemDeProjetista(porBloco(ls, "backlog")), pendencias: emOrdemDeProjetista(porBloco(ls, "pendencia")) }
      const { blob, nome, caminho } = await api.slideProgramacao(corpo)
      const url = URL.createObjectURL(blob)
      const a = Object.assign(document.createElement("a"), { href: url, download: nome })
      a.click()
      URL.revokeObjectURL(url)
      toast.success(`Slide gerado: ${nome}`, { description: caminho })
    } catch (e) {
      toast.error(`Não gerou o slide: ${(e as Error).message}`)
    } finally {
      setGerando(false)
    }
  }
  const email = () => montarEmail(ls, inicio, fim)
  async function copiarEmail() {
    const m = email()
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([m.html], { type: "text/html" }), "text/plain": new Blob([m.texto], { type: "text/plain" }) })])
    } catch {
      await navigator.clipboard.writeText(m.texto)
    }
    toast.success("Email copiado (cole no Outlook)")
  }
  // abre a janela de e-mail (ver, copiar ou criar o rascunho), como em todas as telas (29/11/2026)
  const [emailAberto, setEmailAberto] = useState<Cobranca | null>(null)
  function rascunho() {
    const m = email()
    setEmailAberto({ para: "", assunto: m.assunto, html: m.html, texto: m.texto })
  }

  /** Linhas de um bloco com a faixa do projetista antes de cada grupo (como no email). */
  const agrupado = (lista: LinhaSemana[], colunas: number, linha: (l: LinhaSemana, i: number) => React.ReactNode) =>
    porProjetista(lista).flatMap(([proj, grupo]) => [
      <tr key={`g-${proj}`}><td colSpan={colunas} className="bg-[#F3F6F1] px-2 py-1 font-bold text-[var(--marca-verde-escuro)] dark:bg-muted/40">{proj.toUpperCase()}</td></tr>,
      ...grupo.map(linha),
    ])

  if (!snap) return <Vazio>Ainda não há coleta do portal dos Alocados. Clique em Atualizar no topo.</Vazio>

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <BotaoAtualizar tarefa="alocados" rotulo="Atualizar portal" titulo="Lê o portal dos Alocados" />
        <EstadoExecucao tarefa="alocados" curto />
        <div className="ml-auto flex flex-wrap gap-2">
          {salva && ajustando && (
            <Button size="sm" variant="ghost" title="Descarta o combinado salvo desta semana e volta para a sugestão do portal"
              onClick={() => remover("semanas", salva.id)}><RotateCcw className="size-4" />Refazer sugestão</Button>
          )}
          <Button size="sm" variant={ajustando ? "default" : "outline"} onClick={() => setAjustando(a => !a)}
            title={ajustando ? "Volta para a exibição" : "Mover OS entre os blocos, prioridade, meta, data e situação (e o backlog)"}>
            {ajustando ? <><Check className="size-4" />Pronto</> : <><Pencil className="size-4" />Ajustar a semana</>}
          </Button>
          <Button size="sm" variant="outline" onClick={copiarEmail}><Copy className="size-4" />Copiar email</Button>
          <Button size="sm" variant="outline" onClick={rascunho} title="Abre o email para ver, copiar ou criar o rascunho no Outlook; nunca envia"><Mail className="size-4" />Ver email</Button>
            {emailAberto && <DialogEmail titulo="Email da programação semanal" descricao={`${inicio} a ${fim}`} base={emailAberto} onFechar={() => setEmailAberto(null)} />}
          <Button size="sm" variant="outline" onClick={slide} disabled={gerando}><Download className="size-4" />{gerando ? "Gerando..." : "Gerar slide"}</Button>
          <Button size="sm" onClick={alternar}><Maximize2 className="size-4" />Apresentar</Button>
        </div>
      </div>

      <div ref={ref} className={cn("space-y-4 rounded-xl border bg-card p-5", telaCheia && "overflow-auto rounded-none border-0 p-8")}>
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-[var(--marca-verde-escuro)] px-4 py-3 text-white">
          <h2 className={cn("font-[var(--font-brand)] font-extrabold", telaCheia ? "text-3xl" : "text-xl")}>Programação Semanal: Projetos Alocados / {rotulo("contratada")}</h2>
          <div className="ml-auto flex items-center gap-1">
            {!telaCheia && <Button size="icon" variant="ghost" className="size-7 text-white hover:bg-white/15" onClick={() => setInicio(semanaVizinha(inicio, -1).inicio)}><ChevronLeft className="size-4" /></Button>}
            <span className="font-bold tabular-nums">{ddmm(inicio)} a {ddmm(fim)}/{inicio.slice(0, 4)}</span>
            {!telaCheia && <Button size="icon" variant="ghost" className="size-7 text-white hover:bg-white/15" onClick={() => setInicio(semanaVizinha(inicio, 1).inicio)}><ChevronRight className="size-4" /></Button>}
          </div>
          {telaCheia && <Button size="sm" variant="ghost" className="text-white hover:bg-white/15" onClick={alternar}><Minimize2 className="size-4" />Sair</Button>}
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
          <Conta n={c.concluidos} t="concluídos" cor="text-[#41AB34]" />
          <Conta n={c.parciais} t="parciais" cor="text-[#B7791F]" />
          <Conta n={c.semana} t="esta semana" cor="text-[var(--marca-verde-escuro)]" />
          {edita && <Conta n={c.backlog} t="no backlog" cor="text-muted-foreground" />}
          <Conta n={c.pendencias} t="com pendência" cor="text-[#C0392B]" />
          {!telaCheia && (
            <span className="ml-auto text-xs text-muted-foreground">
              {salva ? `Combinado salvo, editado em ${data(salva.atualizadoEm)}` : "Sugestão do portal: ajuste e o combinado fica salvo"} · por projetista, em ordem de OS
            </span>
          )}
        </div>

        <Bloco titulo="Realizado" vazio="Nada concluído ou parcial nesta semana.">
          {porBloco(ls, "realizado").length > 0 && (
            <Tabela cab={["ID", "Projeto", "Solicitante", "Prioridade", "Situação"]} edita={!cheia}>
              {agrupado(porBloco(ls, "realizado"), cheia ? 5 : 6, (l, i) => (
                <Linha key={chave(l)} l={l} i={i} edita={!cheia} aoAbrir={setDetalhe} aoMover={b => mover(l, b)} aoPrioridade={() => mudar(l, { prioridade: !l.prioridade })}>
                  <td className="px-2 py-1">
                    {cheia ? (
                      <span className={cn("font-bold", l.parcial ? "text-[#B7791F]" : "text-[#41AB34]")}>{situacaoTexto(l)}</span>
                    ) : (
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => mudar(l, { parcial: !l.parcial })}
                            className={cn("rounded-full px-2 py-0.5 text-2xs font-bold", l.parcial ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]" : "bg-[var(--green-100)] text-[var(--green-900)]")}>
                            {l.parcial ? "Parcial" : "Concluído"}
                          </button>
                          <CampoTexto valor={l.situacao} placeholder="situação" aoSalvar={v => mudar(l, { situacao: v })} className={cn("font-bold", l.parcial ? "text-[#B7791F]" : "text-[#41AB34]")} />
                        </div>
                        {l.parcial && (
                          <div className="grid grid-cols-2 gap-1">
                            <CampoTexto valor={l.feito} placeholder="o que foi feito" aoSalvar={v => mudar(l, { feito: v })} className="text-xs" />
                            <CampoTexto valor={l.falta} placeholder="o que falta" aoSalvar={v => mudar(l, { falta: v })} className="text-xs" />
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                </Linha>
              ))}
            </Tabela>
          )}
        </Bloco>

        <Bloco titulo={`Esta semana · ${ddmm(inicio)} a ${ddmm(fim)}`} vazio="Nada combinado para esta semana.">
          {porBloco(ls, "semana").length > 0 && (
            <Tabela cab={["ID", "Projeto", "Solicitante", "Prioridade", "Meta", "Data"]} edita={!cheia}>
              {agrupado(porBloco(ls, "semana"), cheia ? 6 : 7, (l, i) => (
                  <Linha key={chave(l)} l={l} i={i} edita={!cheia} aoAbrir={setDetalhe} aoMover={b => mover(l, b)} aoPrioridade={() => mudar(l, { prioridade: !l.prioridade })}>
                    <td className="px-2 py-1">{cheia ? l.meta : <CampoTexto valor={l.meta} placeholder="meta" aoSalvar={v => mudar(l, { meta: v })} />}</td>
                    <td className="px-2 py-1 text-center tabular-nums">
                      {cheia ? (l.data ? ddmm(l.data) : "A definir") : <CampoData valor={l.data} aoSalvar={v => mudar(l, { data: v, dataManual: true })} className="w-36" />}
                    </td>
                  </Linha>
              ))}
            </Tabela>
          )}
        </Bloco>

        <div className={cn("grid gap-4", edita && "xl:grid-cols-2")}>
          {/* backlog só ajustando: a exibição é feito, esta semana e pendências (o backlog está em "OS abertas") */}
          {edita && (
            <Bloco titulo={`Backlog (${c.backlog})`} vazio="Backlog vazio.">
              {porBloco(ls, "backlog").length > 0 && (
                <Tabela cab={["ID", "Projeto", "Solicitante", "Prioridade"]} edita={edita}>
                  {agrupado(porBloco(ls, "backlog"), edita ? 5 : 4, (l, i) => (
                    <Linha key={chave(l)} l={l} i={i} edita={edita} aoAbrir={setDetalhe} aoMover={b => mover(l, b)} aoPrioridade={() => mudar(l, { prioridade: !l.prioridade })} />
                  ))}
                </Tabela>
              )}
            </Bloco>
          )}
          <Bloco titulo={`Pendências e pontos de atenção (${c.pendencias})`} vazio="Sem pendências.">
            {porBloco(ls, "pendencia").length > 0 && (
              <Tabela cab={["ID", "Projeto", "Solicitante", "Prioridade", "Situação"]} edita={!cheia}>
                {agrupado(porBloco(ls, "pendencia"), cheia ? 5 : 6, (l, i) => (
                  <Linha key={chave(l)} l={l} i={i} edita={!cheia} aoAbrir={setDetalhe} aoMover={b => mover(l, b)} aoPrioridade={() => mudar(l, { prioridade: !l.prioridade })}>
                    <td className="px-2 py-1 text-[#C0392B]">{cheia ? l.situacao : <CampoTexto valor={l.situacao} placeholder="situação" aoSalvar={v => mudar(l, { situacao: v })} className="text-[#C0392B]" />}</td>
                  </Linha>
                ))}
              </Tabela>
            )}
          </Bloco>
        </div>
      </div>
      <DetalheOs l={detalhe} semana={inicio} aoFechar={() => setDetalhe(null)} aoMudarStatus={l => { setDetalhe(null); setPortal({ l, status: l.status ?? "Em Execução" }) }} />
      <ConfirmarPortal pedido={portal} aoFechar={() => setPortal(null)} />
    </div>
  )
}

/** Confirmação antes de mudar o status no portal dos Alocados (compartilhado com a contratada). */
export function ConfirmarPortal({ pedido, aoFechar }: { pedido: { l: LinhaSemana; status: string } | null; aoFechar: () => void }) {
  const [status, setStatus] = useState("")
  const [gravando, setGravando] = useState(false)
  const [anterior, setAnterior] = useState(pedido)
  if (pedido !== anterior) { setAnterior(pedido); setStatus(pedido?.status ?? "") }
  async function confirmar() {
    if (!pedido) return
    setGravando(true)
    try {
      const r = await api.alterarStatusPortal(pedido.l.os, status)
      toast.success(r.semMudanca ? `OS ${r.id} já estava como ${r.para} no portal` : `Portal da ${rotulo("contratada")}: OS ${r.id} de "${r.de ?? "-"}" para "${r.para}"`)
      dispararAtualizacao("alocados") // relê o portal para a Central mostrar o status novo
      aoFechar()
    } catch (e) {
      toast.error(`Não mudou no portal: ${(e as Error).message}`)
    } finally {
      setGravando(false)
    }
  }
  return (
    <Dialog open={!!pedido} onOpenChange={o => !o && aoFechar()}>
      <DialogContent className="sm:max-w-md">
        {pedido && (
          <>
            <DialogHeader><DialogTitle>Mudar também no {rotulo("portalContratada")}?</DialogTitle></DialogHeader>
            <p className="text-sm">
              OS <b>{pedido.l.os}</b> "{pedido.l.nome}"<br />
              Status no portal hoje: <b>{pedido.l.status ?? "-"}</b>
            </p>
            <label className="text-sm">
              Novo status no portal
              <select className="mt-1 w-full rounded-md border bg-background px-2 py-1.5" value={status} onChange={e => setStatus(e.target.value)}>
                {api.statusPortal().map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <p className="text-xs text-muted-foreground">
              O portal é compartilhado com a {rotulo("contratada")}: a mudança aparece para eles e fica no histórico do portal como "{assinaturaPortal()}".
              {status === "Concluído" && " Concluído põe o avanço em 100%."}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={aoFechar}>Só na Central</Button>
              <Button onClick={confirmar} disabled={gravando || !status}>{gravando ? "Gravando..." : "Mudar no portal"}</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Conta({ n, t, cor }: { n: number; t: string; cor: string }) {
  return <span><b className={cn("text-lg tabular-nums", cor)}><Contador valor={n} /></b> {t}</span>
}

function Bloco({ titulo, vazio, children }: { titulo: string; vazio: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 font-[var(--font-brand)] text-sm font-extrabold uppercase tracking-wide text-[#41AB34]">{titulo}</h3>
      {children || <p className="text-sm text-muted-foreground">{vazio}</p>}
    </section>
  )
}

function Tabela({ cab, edita, children }: { cab: string[]; edita: boolean; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="bg-[var(--marca-verde-escuro)] text-left text-white">
            {cab.map(t => <th key={t} className="px-2 py-1.5">{t}</th>)}
            {edita && <th className="w-28 px-2 py-1.5">Mover</th>}
          </tr>
        </thead>
        <tbody className="cp-cascata">{children}</tbody>
      </table>
    </div>
  )
}

function Linha({ l, i, edita, aoAbrir, aoMover, aoPrioridade, children }: {
  l: LinhaSemana; i: number; edita: boolean
  aoAbrir: (l: LinhaSemana) => void; aoMover: (b: BlocoSemana) => void; aoPrioridade: () => void
  children?: React.ReactNode
}) {
  return (
    <tr className={cn("border-b border-[#DDE3DA] align-middle", i % 2 && "bg-[#F3F6F1] dark:bg-muted/30")}>
      <td className="px-2 py-1 font-bold tabular-nums">{l.os}</td>
      <td className="px-2 py-1">
        <button type="button" className="text-left hover:underline" onClick={() => aoAbrir(l)}>{l.nome}</button>
        {l.nova && <span className="ml-2 rounded-full bg-[var(--selo-info-fundo)] px-1.5 py-0.5 text-3xs font-bold text-[var(--selo-info-texto)]">nova no portal</span>}
      </td>
      <td className="px-2 py-1">{l.consultor}</td>
      <td className="px-2 py-1">
        {edita ? (
          <button type="button" onClick={aoPrioridade} title={l.prioridade ? "Tirar prioridade" : "Marcar como prioridade"}
            className={cn("flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-bold", l.prioridade ? "bg-[#94C11F] text-[#22301A]" : "text-muted-foreground hover:bg-accent")}>
            <Star className={cn("size-3.5", l.prioridade && "fill-current")} />{l.prioridade ? "Prioridade" : ""}
          </button>
        ) : l.prioridade ? <span className="rounded-full bg-[#94C11F] px-2 py-0.5 text-2xs font-bold text-[#22301A]">Prioridade</span> : null}
      </td>
      {children}
      {edita && (
        <td className="px-2 py-1">
          <select aria-label="Bloco da programação" className="w-full rounded border bg-background px-1 py-0.5 text-xs" value={l.bloco} onChange={e => aoMover(e.target.value as BlocoSemana)}>
            {BLOCOS.map(b => <option key={b.id} value={b.id}>{b.titulo.split(" e ")[0]}</option>)}
          </select>
        </td>
      )}
    </tr>
  )
}

/** Janela da OS: o que a coleta trouxe e "Editar no portal" (grava no portal oficial da contratada, com revisão). */
/** Combinado de uma semana (salvo ou sugerido) e como gravar um ajuste nele. */
function useSemana(inicio: string) {
  const { snaps, semanas, criar, salvar } = useCentral(useShallow(s => ({ snaps: s.snaps, semanas: s.semanas, criar: s.criar, salvar: s.salvar })))
  const salva = semanas.find(s => s.inicio === inicio)
  const anterior = semanas.find(s => s.inicio === semanaVizinha(inicio, -1).inicio)
  const itens = itensDaSemana(snaps.alocados, inicio, salva, anterior)
  /** Qualquer ajuste grava o combinado da semana (a primeira edição cria o registro a partir da sugestão). */
  async function gravar(novos: ItemSemana[]) {
    // "nova" só marca na tela a OS que chegou depois do combinado; não vai para o JSON
    const limpos = novos.map((i: ItemSemana & { nova?: boolean }) => Object.fromEntries(Object.entries(i).filter(([k]) => k !== "nova")) as ItemSemana)
    if (salva) await salvar("semanas", { ...salva, itens: limpos })
    else await criar("semanas", { inicio, fim: semanaDe(inicio).fim, itens: limpos })
  }
  return { salva, itens, gravar }
}

export function DetalheOs({ l, aoFechar, semana }: { l: LinhaSemana | null; aoFechar: () => void; aoMudarStatus?: (l: LinhaSemana) => void; semana?: string }) {
  const { snaps } = useCentral(useShallow(s => ({ snaps: s.snaps })))
  const [editando, setEditando] = useState<string | null>(null)
  const a = l ? [...(snaps.alocados?.projetos ?? []), ...(snaps.alocados?.concluidos ?? [])].find(x => x.id === l.os) : undefined
  // prioridade é da programação (combinado da semana), não do portal
  const inicio = semana ?? semanaDe().inicio
  const { itens, gravar } = useSemana(inicio)
  const daOs = l ? itens.filter(i => i.os === l.os) : []
  const prioridade = daOs.some(i => i.prioridade)
  async function alternarPrioridade() {
    if (!l) return
    const novos = daOs.length ? itens.map(i => (i.os === l.os ? { ...i, prioridade: !prioridade } : i)) : [...itens, { os: l.os, bloco: "backlog" as const, prioridade: true }]
    await gravar(novos)
    toast.success(`OS ${l.os}: ${prioridade ? "prioridade retirada" : "marcada como prioridade"} na programação de ${ddmm(inicio)}`)
  }
  return (
    <Dialog open={!!l} onOpenChange={o => { if (!o) { setEditando(null); aoFechar() } }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {l && (
          <>
            <DialogHeader><DialogTitle>{l.os} "{l.nome}"</DialogTitle></DialogHeader>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Solicitante</dt><dd>{l.solicitante || "-"}</dd>
              <dt className="text-muted-foreground">Projetista</dt><dd>{l.projetista}{a?.disciplina && ` · ${a.disciplina}`}</dd>
              <dt className="text-muted-foreground">Status no portal</dt><dd>{a?.status ?? "-"}{a?.avanco !== undefined && ` · ${a.avanco}%`}</dd>
              <dt className="text-muted-foreground">Recebido / previsão / entrega</dt><dd>{a?.recebido || "-"} · {data(a?.previsao)} · {data(a?.entrega)}</dd>
            </dl>
            {a?.observacoes && <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs">{a.observacoes}</pre>}
            {editando === l.os
              ? <EditarOsPortal os={l.os} aoTerminar={() => setEditando(null)} />
              : <div className="flex gap-2">
                  <Button size="sm" onClick={() => setEditando(l.os)}><Pencil className="size-4" />Editar no portal</Button>
                  <Button size="sm" variant="outline" onClick={alternarPrioridade} title="Prioridade da programação da semana (continua nas próximas semanas)"
                    className={cn(prioridade && "border-[#94C11F] bg-[#94C11F]/20")}>
                    <Star className={cn("size-4", prioridade && "fill-[#94C11F] text-[#94C11F]")} />{prioridade ? "Prioridade (tirar)" : "Marcar prioridade"}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => window.open(urlPortal(), "_blank", "noreferrer")}><ExternalLink className="size-4" />Abrir o portal</Button>
                </div>}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
