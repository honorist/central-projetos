// Tela Hoje, parte de baixo (28/11/2026): "O que pede ação". RCs, Zeev, GreenDocs e To-do numa lista só,
// do mais parado para o mais recente, com filtro por sistema e o botão Cobrar em cada linha (rascunho no
// Outlook, nunca envia). O seletor troca a visão: Lista, Por pessoa (quem segura, pessoa ou área, com o
// rascunho de cobrança do bloco) ou Por sistema. Contas em lib/acoesHoje.

import { useState, type ReactNode } from "react"
import { AlarmClock, Check, EyeOff, FileClock, IdCard, Mail, Receipt, Undo2, Workflow } from "lucide-react"
import { toast } from "sonner"
import { useShallow } from "zustand/react/shallow"
import type { Cobranca } from "@/lib/cobranca"
import { NOME_TIPO, acoesDoHoje, acoesTiradas, agruparPorPessoa, agruparPorSistema, montarCobrancaAcoes, type Acao, type Grupo, type TipoAcao } from "@/lib/acoesHoje"
import { textoSoma } from "@/lib/format"
import { ValorUsd } from "./comum"
import { rcsDoHoje } from "@/lib/hoje"
import { useLembrado } from "@/lib/lembrar"
import { ir } from "@/lib/rota"
import { cn } from "@/lib/utils"
import { hojeISO } from "@/lib/vinculos"
import { useCentral } from "@/store/useCentral"
import { DialogEmail } from "./Cobranca"
import { HistoricoCobranca } from "./HistoricoCobranca"
import { useHistoricoCobranca } from "@/lib/useHistoricoCobranca"
import { NovaTarefa } from "./TarefasView"
import { relatorioEmHtml, relatorioEmTexto, relatorioSemanal } from "@/lib/relatorio"
import { useSerieSap } from "@/lib/useSerieSap"

type Visao = "lista" | "pessoa" | "sistema"
type Filtro = TipoAcao | "tudo"

const ICONE: Record<TipoAcao, ReactNode> = {
  rc: <Receipt className="size-3.5" />, zeev: <Workflow className="size-3.5" />, gd: <FileClock className="size-3.5" />, todo: <AlarmClock className="size-3.5" />, email: <Mail className="size-3.5" />, visita: <IdCard className="size-3.5" />,
}
const COR_TIPO: Record<TipoAcao, string> = { rc: "text-[var(--selo-info-texto)]", zeev: "text-[#7E4E9B]", gd: "text-[var(--marca-verde-escuro)]", todo: "text-[var(--marca-carvao)]", email: "text-[var(--selo-info-texto)]", visita: "text-[var(--marca-verde-escuro)]" }

/** Dias parado: número solto, cor pela gravidade e um traço à esquerda (sem bolinha). */
function DiasParado({ dias, todo }: { dias?: number; todo?: boolean }) {
  if (dias === undefined || (todo && !dias)) return <span className="text-2xs text-muted-foreground">-</span>
  const g = dias >= 15 ? "border-[var(--status-danger)] text-[var(--status-danger)]" : dias >= 7 ? "border-[var(--status-warning)] text-[var(--selo-aviso-texto-forte)]" : "border-border text-foreground"
  return (
    <span className={cn("inline-flex min-w-16 items-baseline justify-end gap-1 border-l-[3px] pl-2 whitespace-nowrap tabular-nums", g)} title={todo ? `atrasada há ${dias} dias` : `parado há ${dias} dias`}>
      <b className="font-[family-name:var(--font-display)] text-xl leading-none font-normal tracking-wide">{dias}</b>
      <small className="text-2xs font-bold text-muted-foreground">{todo ? "atraso" : dias === 1 ? "dia" : "dias"}</small>
    </span>
  )
}

function Etapas({ e }: { e?: Acao["etapas"] }) {
  if (!e) return null
  return (
    <span className="ml-1 inline-flex gap-0.5 align-middle">
      {e.feitas.map(x => <i key={`f${x}`} className="rounded bg-[#E3F1E7] px-1 text-3xs font-bold not-italic text-[#1E6B34]">{x}</i>)}
      {e.faltam.map((x, i) => <i key={`p${x}`} className={cn("rounded px-1 text-3xs font-bold not-italic", i === 0 ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)] ring-1 ring-[#E0A100]" : "bg-secondary text-muted-foreground")}>{x}</i>)}
    </span>
  )
}

const TagQuem = ({ area }: { area: boolean }) => (
  <span className={cn("rounded px-1 text-3xs font-bold", area ? "bg-[var(--selo-info-fundo)] text-[var(--selo-info-texto)]" : "bg-muted text-muted-foreground")}>{area ? "área" : "pessoa"}</span>
)

export function PainelAcoesHoje() {
  const { projetos, snaps, tarefas, pessoas, salvar, descartes, criar, remover, visitas } = useCentral(useShallow(s => ({ projetos: s.projetos, snaps: s.snaps, tarefas: s.tarefas, pessoas: s.pessoas, salvar: s.salvar, descartes: s.descartes, criar: s.criar, remover: s.remover, visitas: s.visitas })))
  const [verTiradas, setVerTiradas] = useState(false)
  const [visao, setVisao] = useLembrado<Visao>("hoje-acoes-visao", "lista")
  const [filtro, setFiltro] = useState<Filtro>("tudo")
  const [todas, setTodas] = useState(false)
  const [email, setEmail] = useState<{ quem: string; chaves: string[]; base: Cobranca } | null>(null)
  // resumo semanal em um clique (29/11/2026): andou, pendente e vence de cada projeto ativo
  const [resumo, setResumo] = useState<Cobranca | null>(null)
  const { dados: serieSap } = useSerieSap(snaps.sap?.coletadoEm ?? "")
  const abrirResumo = () => {
    // o SAP de 7 dias atrás (série do SAP): o que andou no SAP na semana e RC liberada esperando pedido
    const limite = new Date(Date.parse(hoje) - 7 * 86400000).toISOString().slice(0, 10)
    const semanaPassada = serieSap.filter(d => d.data <= limite).at(-1)
    const s = relatorioSemanal(projetos, snaps, tarefas, hoje, semanaPassada)
    setResumo({ para: "", assunto: `Resumo semanal dos projetos, ${hoje.split("-").reverse().join("/")}`, html: relatorioEmHtml(s, hoje), texto: relatorioEmTexto(s, hoje) })
  }
  const { historico, anterior } = useHistoricoCobranca()
  const hoje = hojeISO()
  const acoes = acoesDoHoje({ projetos, snaps, tarefas, hoje, descartes, visitas })
  // em US$ com R$ no mouse; sem câmbio do dia, por moeda (29/11/2026)
  const semPedido = rcsDoHoje(projetos, snaps.sap, hoje).total
  const temSemPedido = Object.values(semPedido.porMoeda).some(v => v > 0)
  const somaSemPedido = textoSoma(semPedido)

  // Cobrar abre a janela do email (ver, copiar ou criar o rascunho), igual a Documentos (29/11/2026)
  // recobrança (29/11/2026): se algum item já teve cobrança enviada, o e-mail começa retomando a anterior
  const cobrar = (quem: string, itens: Acao[], area: boolean) => {
    const chaves = itens.map(a => a.chave)
    const c = montarCobrancaAcoes(quem, itens, { area, cadastro: pessoas, anterior: anterior(chaves) })
    const texto = new DOMParser().parseFromString(c.html, "text/html").body.textContent?.replace(/\n{3,}/g, "\n\n").trim() ?? ""
    setEmail({ quem, chaves, base: { ...c, texto } })
  }
  const concluir = (a: Acao) => a.tarefa && salvar("tarefas", { ...a.tarefa, status: "Feito", concluidaEm: hoje })
  // tirar da lista (02/12/2026): some daqui e não volta (fica nos descartes, vale em qualquer aparelho); dá para desfazer
  const tiradas = acoesTiradas({ projetos, snaps, tarefas, hoje, descartes, visitas })
  const tirar = async (a: Acao) => {
    const d = await criar("descartes", { tipo: "acao-hoje", chave: a.chave, titulo: `${a.codigo ? `${a.codigo} · ` : ""}${a.titulo}` })
    if (d) toast.success("Tirado da lista", { description: a.titulo, action: { label: "Desfazer", onClick: () => void remover("descartes", d.id) } })
  }
  const voltar = (a: Acao) => {
    for (const d of descartes.filter(x => x.tipo === "acao-hoje" && x.chave === a.chave)) void remover("descartes", d.id)
  }

  const linha = (a: Acao, mostrarTipo = true, mostrarQuem = true) => (
    <tr key={a.chave} tabIndex={a.rota ? 0 : -1} role={a.rota ? "link" : undefined} onClick={() => a.rota && ir(a.rota)} onKeyDown={e => { if (e.key === "Enter" && a.rota) ir(a.rota) }}
      className={cn("border-b border-border/60 last:border-0", a.rota && "cursor-pointer hover:bg-[var(--marca-verde)]/5 focus-visible:bg-[var(--marca-verde)]/10 focus-visible:outline-none")}>
      {mostrarTipo && <td className="py-1.5 pr-2 align-top"><span className={cn("inline-flex items-center gap-1 text-2xs font-extrabold whitespace-nowrap", COR_TIPO[a.tipo])}>{ICONE[a.tipo]}{NOME_TIPO[a.tipo]}</span></td>}
      <td className="py-1.5 pr-3 align-top">
        <span className="text-sm font-semibold">{a.codigo && <>{a.codigo} · </>}{a.titulo}</span><Etapas e={a.etapas} />
        <div className="text-xs text-muted-foreground">
          {a.projeto && <>{a.projeto} · </>}{a.situacao}
          {mostrarQuem && !a.comVoce && a.com && <>, com <b className="text-foreground">{a.com}</b> <TagQuem area={a.area} /></>}
          {mostrarQuem && a.comVoce && a.tipo !== "todo" && <>, <b className="text-[var(--marca-verde-escuro)]">com você</b></>}
        </div>
      </td>
      <td className="py-1.5 pr-3 text-right align-top text-sm font-bold whitespace-nowrap tabular-nums">{a.valor ? <ValorUsd usd={a.valor.usd} brl={a.valor.brl} usdBrl={snaps.sap?.cambio?.usdBrl} /> : ""}</td>
      <td className="py-1.5 pr-2 text-right align-top"><DiasParado dias={a.dias} todo={a.tipo === "todo"} /></td>
      <td className="w-20 py-1.5 text-right align-top whitespace-nowrap">
        {a.tipo !== "todo" && (
          <button type="button" onClick={e => { e.stopPropagation(); void tirar(a) }} onKeyDown={e => e.stopPropagation()} title="Tirar da lista (não aparece mais aqui; dá para pôr de volta embaixo)"
            aria-label={`Tirar ${a.titulo} da lista`} className="mr-1 inline-flex rounded-full p-1 align-middle text-muted-foreground hover:bg-muted hover:text-foreground"><EyeOff className="size-3.5" /></button>
        )}
        {a.tipo === "todo" && (
          <button type="button" onClick={e => { e.stopPropagation(); concluir(a) }} title="Marcar como feita"
            className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-extrabold text-muted-foreground hover:border-[var(--marca-verde)] hover:text-[var(--marca-verde-escuro)]"><Check className="size-3" />Feita</button>
        )}
        {/* tarefa delegada também tem Cobrar (revisão 29/11) */}
        {!a.comVoce && a.com ? (
          <>
            <button type="button" onClick={e => { e.stopPropagation(); cobrar(a.com!, [a], a.area) }} onKeyDown={e => e.stopPropagation()}
              title={`Email de cobrança para ${a.com}: ver, copiar ou criar o rascunho (não envia)`}
              className="rounded-full border border-[var(--marca-verde)] px-2 py-0.5 text-2xs font-extrabold text-[var(--marca-verde-escuro)] hover:bg-[var(--marca-verde)]/10 disabled:opacity-50">Cobrar</button>
            <HistoricoCobranca h={historico(a.chave)} hoje={hoje} />
          </>
        ) : null}
      </td>
    </tr>
  )

  const tabela = (itens: Acao[], mostrarTipo = true, mostrarQuem = true) => (
    <div className="overflow-x-auto"><table className="w-full"><tbody>{itens.map(a => linha(a, mostrarTipo, mostrarQuem))}</tbody></table></div>
  )

  const bloco = (g: Grupo, porSistema: boolean) => (
    <section key={g.chave} className="rounded-xl border bg-card px-4 py-3">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        {porSistema && <span className={COR_TIPO[g.chave as TipoAcao]}>{ICONE[g.chave as TipoAcao]}</span>}
        <span className={cn("font-[family-name:var(--font-display)] text-xl leading-none tracking-wide", g.comVoce && !porSistema ? "text-[var(--marca-verde-escuro)]" : "text-foreground")}>{g.titulo}</span>
        {!porSistema && !g.comVoce && <TagQuem area={g.area} />}
        <span className="text-xs text-muted-foreground">{g.acoes.length} item(ns){g.maisAntigo ? <>, o mais antigo há <b className="text-foreground">{g.maisAntigo} dias</b></> : null}{porSistema && g.chave === "rc" && temSemPedido ? <>, sem pedido <b className="text-foreground" title={somaSemPedido.titulo}>{somaSemPedido.texto}</b></> : null}</span>
        {/* sem responsável identificado (grupo "?"): não há a quem cobrar (revisão 29/11) */}
        {!porSistema && !g.comVoce && g.titulo !== "?" && (
          <button type="button" onClick={() => cobrar(g.titulo, g.acoes, g.area)}
            className="ml-auto rounded-md border border-[var(--marca-verde)] px-2.5 py-1 text-xs font-extrabold text-[var(--marca-verde-escuro)] hover:bg-[var(--marca-verde)]/10 disabled:opacity-50">
            Email de cobrança
          </button>
        )}
      </div>
      {(g.comVoce || g.chave === "todo") && <NovaTarefa className="my-2" />}
      {g.acoes.length ? tabela(g.acoes, !porSistema, porSistema) : <p className="py-2 text-sm text-muted-foreground">Nada aqui.</p>}
    </section>
  )

  const contagem = (t: Filtro) => (t === "tudo" ? acoes.length : acoes.filter(a => a.tipo === t).length)
  const filtradas = acoes.filter(a => filtro === "tudo" || a.tipo === filtro)
  const LIMITE = 15
  const visiveis = todas ? filtradas : filtradas.slice(0, LIMITE)

  return (
    <div className="space-y-3">
      <section className="rounded-xl border bg-card px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="titulo-secao text-xs">Pendências ({acoes.length})</h2>
          <button type="button" onClick={abrirResumo} title="Andou, pendente e vence de cada projeto ativo na semana: ver, copiar ou criar o rascunho (não envia)" className="rounded-md border border-[var(--marca-verde)] px-2.5 py-0.5 text-xs font-extrabold text-[var(--marca-verde-escuro)] hover:bg-[var(--marca-verde)]/10">Resumo semanal</button>
          <div className="ml-2 inline-flex overflow-hidden rounded-full border" role="tablist" aria-label="Visão">
            {([["lista", "Lista"], ["pessoa", "Por pessoa"], ["sistema", "Por sistema"]] as [Visao, string][]).map(([k, t]) => (
              <button key={k} type="button" role="tab" aria-selected={visao === k} onClick={() => setVisao(k)}
                className={cn("px-3 py-1 text-xs font-extrabold", visao === k ? "bg-[var(--marca-verde)] text-white" : "bg-card text-muted-foreground hover:text-foreground")}>{t}</button>
            ))}
          </div>
          {temSemPedido && <span className="ml-auto text-xs text-muted-foreground">RCs sem pedido: <b className="text-foreground cursor-help" title={somaSemPedido.titulo}>{somaSemPedido.texto}</b></span>}
        </div>
        {visao === "lista" && (
          <>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(["tudo", "rc", "zeev", "gd", "todo"] as Filtro[]).map(t => (
                <button key={t} type="button" onClick={() => { setFiltro(t); setTodas(false) }} aria-pressed={filtro === t}
                  className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-extrabold", filtro === t ? "border-[var(--marca-verde)] bg-[var(--marca-verde)]/10 text-[var(--marca-verde-escuro)]" : "bg-card text-[var(--marca-carvao)]")}>
                  {t === "tudo" ? "Tudo" : <span className={cn("inline-flex items-center gap-1", COR_TIPO[t])}>{ICONE[t]}{NOME_TIPO[t]}</span>}
                  <span className="rounded-full bg-muted px-1.5 text-2xs">{contagem(t)}</span>
                </button>
              ))}
            </div>
            <NovaTarefa className="my-2" />
            {filtradas.length ? tabela(visiveis) : <p className="py-4 text-center text-sm text-muted-foreground">Nada pedindo ação aqui.</p>}
            {filtradas.length > LIMITE && (
              <button type="button" onClick={() => setTodas(v => !v)} className="mt-2 text-xs font-semibold text-primary hover:underline">{todas ? "mostrar menos" : `ver todos (${filtradas.length})`}</button>
            )}
          </>
        )}
        {tiradas.length > 0 && (
          <div className="mt-2 border-t pt-2 text-xs text-muted-foreground">
            <button type="button" onClick={() => setVerTiradas(v => !v)} className="font-semibold hover:text-foreground hover:underline">
              {tiradas.length} {tiradas.length === 1 ? "tirado" : "tirados"} da lista · {verTiradas ? "esconder" : "ver"}
            </button>
            {verTiradas && (
              <ul className="mt-1 space-y-0.5">
                {tiradas.map(a => (
                  <li key={a.chave} className="flex items-center gap-2">
                    <span className={cn("inline-flex items-center gap-1 font-extrabold", COR_TIPO[a.tipo])}>{ICONE[a.tipo]}{NOME_TIPO[a.tipo]}</span>
                    <span className="min-w-0 flex-1 truncate">{a.codigo && <>{a.codigo} · </>}{a.titulo}</span>
                    <button type="button" onClick={() => voltar(a)} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-extrabold hover:text-foreground"><Undo2 className="size-3" />Pôr de volta</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
      {visao === "pessoa" && agruparPorPessoa(acoes).map(g => bloco(g, false))}
      {visao === "sistema" && agruparPorSistema(acoes).map(g => bloco(g, true))}
      {resumo && <DialogEmail titulo="Resumo semanal dos projetos" descricao="Projetos ativos, últimos 7 dias e próximos 7" base={resumo} onFechar={() => setResumo(null)} />}
      {email && <DialogEmail titulo="Email de cobrança" descricao={`${email.quem} · ${email.chaves.length} ${email.chaves.length === 1 ? "item" : "itens"}`} base={email.base}
        cobranca={{ itens: email.chaves, quem: email.quem }} onFechar={() => setEmail(null)} />}
    </div>
  )
}
