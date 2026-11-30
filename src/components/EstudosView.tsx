// Estudos do EngV10 em que o usuário é consultor de engenharia: lista com
// filtro por status e painel com os dados do site e atalho para o FAST.

import { Fragment, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react"
import { ArrowLeft, Copy, ExternalLink, Layers, Loader2, Search, Sparkles } from "lucide-react"
import * as api from "@/lib/api"
import { useLembrado } from "@/lib/lembrar"
import { BotaoFixar } from "./PainelLateral"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import type { Fast, OrcamentoFast } from "@/lib/tipos"
import { data } from "@/lib/format"
import { ir } from "@/lib/rota"
import { abrirGestaoFel } from "@/lib/gestaoFel"
import { cn } from "@/lib/utils"
import { semEntidades } from "@/lib/texto"
import { Pilula, Secao, ValorUsd, Vazio } from "./comum"
import { TextoLegivel } from "./TextoLegivel"
import { LinkProjeto } from "./Links"
import { Trilha } from "./Trilha"
import { urlSistema } from "@/lib/configPublica"

/** Portal do EngV10 (sistemas.engv10), página de FASTs e business cases; login com o e-mail da empresa. */
const urlEngv10 = () => `${urlSistema("engv10")}/business-case`

const COR_STATUS: Record<string, string> = {
  "EM ANDAMENTO": "bg-accent text-accent-foreground",
  "AGUARDANDO APROVAÇÃO": "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]",
  "REVISÃO FINAL": "bg-[var(--selo-info-fundo)] text-[var(--selo-info-texto)]",
  "CONCLUÍDO": "bg-[var(--green-100)] text-[var(--green-900)]",
  "Concluído": "bg-[var(--green-100)] text-[var(--green-900)]",
}

/** O EngV10 não abre um FAST pela URL: abre o site e copia o número para colar na busca. */
async function abrirNoSite(f: Fast) {
  try {
    await navigator.clipboard.writeText(String(f.numero))
    toast.success(`Número do FAST ${f.numero} copiado. Cole na busca do EngV10.`)
  } catch {
    toast.info(`Procure o FAST ${f.numero} no EngV10.`)
  }
  window.open(urlEngv10(), "_blank", "noreferrer")
}

type Coluna = "numero" | "titulo" | "status" | "area" | "responsavel" | "nota" | "atualizadoEm"

function ordenar(lista: Fast[], { col, desc }: { col: Coluna; desc: boolean }) {
  const valor = (f: Fast) => f[col] ?? (col === "nota" || col === "numero" ? -1 : "")
  return [...lista].sort((a, b) => {
    const x = valor(a), y = valor(b)
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR")
    return (desc ? -c : c) || b.numero - a.numero
  })
}

export function EstudosView({ numero }: { numero?: string }) {
  const { snaps, projetos } = useCentral(useShallow(s => ({ snaps: s.snaps, projetos: s.projetos })))
  const [texto, setTexto] = useLembrado("estudos-texto", "")
  const [status, setStatus] = useLembrado("estudos-status", "")
  const [ordem, setOrdemGuardada] = useLembrado<{ col: Coluna; desc: boolean }>("estudos-ordem", { col: "nota", desc: true })
  const setOrdem = (f: (o: { col: Coluna; desc: boolean }) => { col: Coluna; desc: boolean }) => setOrdemGuardada(f(ordem))
  const [agrupar, setAgrupar] = useLembrado("estudos-agrupar", false)
  // coletas antigas gravaram o texto com entidades HTML (opera&ccedil;&atilde;o): limpa na leitura
  const fasts = useMemo(() => (snaps.engv10?.fasts ?? []).map(f => ({
    ...f, titulo: semEntidades(f.titulo), descricao: f.descricao && semEntidades(f.descricao), area: f.area && semEntidades(f.area),
    campos: f.campos && Object.fromEntries(Object.entries(f.campos).map(([k, v]) => [semEntidades(k), semEntidades(v)])),
    businessCase: f.businessCase && { ...f.businessCase, secoes: f.businessCase.secoes.map(s => ({ ...s, titulo: semEntidades(s.titulo), texto: semEntidades(s.texto) })) },
  })), [snaps.engv10])
  const statusLista = useMemo(() => [...new Set(fasts.map(f => f.status).filter(Boolean) as string[])].sort(), [fasts])
  // filtro e ordenação só quando algo muda; a busca espera a digitação assentar
  const textoAdiado = useDeferredValue(texto)
  const lista = useMemo(() => {
    const t = textoAdiado.toLowerCase().trim()
    return ordenar(
      fasts
        .filter(f => !status || f.status === status)
        .filter(f => !t || [String(f.numero), f.titulo, f.area, f.responsavel, f.descricao].some(x => x?.toLowerCase().includes(t))),
      ordem,
    )
  }, [fasts, status, textoAdiado, ordem])

  if (!snaps.engv10) return <Vazio>Ainda não há coleta do EngV10. Use Atualizar em Integrações.</Vazio>

  const aberto = numero ? fasts.find(f => String(f.numero) === numero) : undefined
  if (numero) {
    if (!aberto) return <Vazio>FAST {numero} não está na última coleta. <button className="underline" onClick={() => ir("/estudos")}>Voltar</button></Vazio>
    return <DetalheFast f={aberto} projetoId={projetos.find(p => p.fast === aberto.numero)?.id} />
  }

  // FAST -> projeto ativo da Central ligado a ele (o mesmo vínculo do detalhe)
  const projetoDoFast = new Map(projetos.filter(p => p.fast !== undefined).map(p => [p.fast as (typeof fasts)[number]["numero"], p.id]))
  const porStatus = new Map<string, number>()
  fasts.forEach(f => porStatus.set(f.status ?? "-", (porStatus.get(f.status ?? "-") ?? 0) + 1))
  const grupos = agrupar
    ? statusLista.concat(lista.some(f => !f.status) ? ["-"] : []).map(s => ({ s, itens: lista.filter(f => (f.status ?? "-") === s) })).filter(g => g.itens.length)
    : [{ s: "", itens: lista }]
  const cab = (col: Coluna, rotulo: string, extra = "") => (
    <th className={cn("cursor-pointer select-none py-2 hover:text-foreground", extra)} onClick={() => setOrdem(o => ({ col, desc: o.col === col ? !o.desc : col === "nota" || col === "atualizadoEm" }))}>
      {rotulo}{ordem.col === col && <span className="ml-0.5">{ordem.desc ? "▼" : "▲"}</span>}
    </th>
  )

  return (
    <div className="space-y-4">
      <div className="cp-cascata flex flex-wrap gap-2">
        {[...porStatus.entries()].map(([s, n]) => (
          <button key={s} type="button" onClick={() => setStatus(status === s ? "" : s)}
            className={cn("rounded-xl border bg-card px-4 py-2 text-left transition hover:-translate-y-0.5", status === s && "border-primary")}>
            <p className="sobretitulo">{s}</p>
            <p className="text-2xl font-extrabold tabular-nums">{n}</p>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-2 size-4 text-muted-foreground" />
          <input className="h-8 w-72 rounded-md border bg-card pl-8 pr-2 text-sm" placeholder="Buscar número, título, área" value={texto} onChange={e => setTexto(e.target.value)} />
        </div>
        <select aria-label="Filtrar por status" className="h-8 rounded-md border bg-card px-2 text-sm" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">Todos os status</option>
          {statusLista.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={agrupar} onChange={e => setAgrupar(e.target.checked)} /> agrupar por status
        </label>
        <p className="ml-auto text-xs text-muted-foreground">{lista.length} de {fasts.length} estudos · EngV10 de {data(snaps.engv10.data)} · clique no título da coluna para ordenar</p>
      </div>
      {!lista.length ? <Vazio>Nenhum estudo com esses filtros.</Vazio> : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>{cab("numero", "FAST", "px-3")}{cab("titulo", "Título")}{cab("status", "Status")}{cab("area", "Área")}{cab("responsavel", "Gerente / responsável")}{cab("nota", "GUT", "text-center")}{cab("atualizadoEm", "Atualizado")}<th /></tr>
            </thead>
            {grupos.map(g => (
            <tbody key={g.s || "_todos"} className="cp-cascata">
              {agrupar && (
                <tr className="bg-muted/60"><td colSpan={8} className="px-3 py-1.5">
                  <Pilula texto={g.s} className={COR_STATUS[g.s]} /><span className="ml-2 text-xs text-muted-foreground">{g.itens.length}</span>
                </td></tr>
              )}
              {g.itens.map(f => (
                <tr key={f.numero} data-linha tabIndex={0} className="cursor-pointer border-t hover:bg-muted/60 focus:bg-muted/60 focus:outline-none" onClick={() => ir(`/estudos/${f.numero}`)} onKeyDown={e => e.key === "Enter" && ir(`/estudos/${f.numero}`)}>
                  <td className="px-3 py-1.5 font-mono text-xs font-bold">#{f.numero}</td>
                  <td className="max-w-md font-semibold">{f.titulo}{projetoDoFast.get(f.numero) && <LinkProjeto id={projetoDoFast.get(f.numero)!} className="ml-2 whitespace-nowrap rounded bg-secondary px-1.5 py-0.5 text-2xs font-semibold text-[var(--marca-verde-escuro)]" />}</td>
                  <td><Pilula texto={f.status} className={COR_STATUS[f.status ?? ""]} /></td>
                  <td className="text-xs">{f.area ?? "-"}</td>
                  <td className="text-xs">{f.responsavel ?? "-"}</td>
                  <td className="text-center font-bold tabular-nums">{f.nota ?? "-"}</td>
                  <td className="whitespace-nowrap text-xs">{data(f.atualizadoEm)}</td>
                  <td className="pr-2 text-right" onClick={e => e.stopPropagation()}>
                    <Button variant="ghost" size="sm" className="h-7" title="Abrir no EngV10" onClick={() => abrirNoSite(f)}><ExternalLink className="size-4" /></Button>
                  </td>
                </tr>
              ))}
            </tbody>
            ))}
          </table>
        </div>
      )}
    </div>
  )
}

/**
 * Resumo do FAST para apresentar em reunião, feito pelo Claude a partir do business case
 * (só com o que está no texto). Fica guardado; "Refazer" pede outro.
 */
function ResumoApresentacao({ numero }: { numero: number }) {
  const [r, setR] = useState<{ texto: string; geradoEm: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [erroGuardado, setErroGuardado] = useState<string | null>(null)
  useEffect(() => { api.resumoFastGuardado(numero).then(x => { setR(x); setErroGuardado(null) }).catch(e => setErroGuardado((e as Error).message)) }, [numero])
  const gerar = async (refazer: boolean) => {
    setOcupado(true)
    try { setR(await api.resumoFast(numero, refazer)) } catch (e) { toast.error((e as Error).message) } finally { setOcupado(false) }
  }
  return (
    <Secao titulo="Resumo para apresentação" acao={
      <span className="flex gap-1.5">
        {r && <Button size="sm" variant="outline" onClick={async () => { await navigator.clipboard.writeText(r.texto).catch(() => null); toast.success("Resumo copiado") }}><Copy className="size-4" />Copiar</Button>}
        <Button size="sm" variant={r ? "ghost" : "default"} disabled={ocupado} onClick={() => gerar(!!r)}>
          {ocupado ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}{ocupado ? "Resumindo (até 1 min)..." : r ? "Refazer" : "Resumir com o Claude"}
        </Button>
      </span>
    }>
      {r ? (
        <>
          <TextoLegivel texto={r.texto} className="max-w-[76ch]" />
          <p className="mt-2 text-2xs text-muted-foreground">Feito pelo Claude em {new Date(r.geradoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}, só com o que está no business case. Confira os números antes de apresentar.</p>
        </>
      ) : erroGuardado
        ? <Vazio>Não deu para ler o resumo guardado ({erroGuardado}). O botão "Resumir com o Claude" faz um novo.</Vazio>
        : <Vazio>Um resumo curto (o que é, problema, solução, ganhos, CAPEX e prazo) para levar à reunião.</Vazio>}
    </Secao>
  )
}

/**
 * O orçamento do FAST como no portal EngV10: grupos com os itens, subtotal, contingência e total.
 * Na tela em US$ com o R$ do EngV10 no mouse (30/11/2026): pelo câmbio do próprio orçamento (o mesmo
 * do "Total em US$" do portal); sem ele, pela PTAX do dia; sem nenhum, o R$ com o aviso "sem câmbio".
 */
function TabelaOrcamento({ o }: { o: OrcamentoFast }) {
  const ptax = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  const taxa = o.cambioUsd && o.cambioUsd > 0 ? o.cambioUsd : ptax
  const fonte = o.cambioUsd && o.cambioUsd > 0 ? "câmbio do orçamento" : "PTAX do dia"
  const r = (v: number) => <ValorUsd valor={v} moeda="BRL" usdBrl={taxa} fonteTaxa={fonte} />
  const num = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 2 })
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
            <tr><th className="px-2 py-1.5">Código</th><th className="px-2">Descrição</th><th className="px-2">Disciplina</th><th className="px-2 text-right">Qtde</th><th className="px-2">Un.</th><th className="px-2 text-right">Unitário</th><th className="px-2 text-right">Total</th></tr>
          </thead>
          <tbody>
            {o.grupos.map(g => (
              <Fragment key={g.codigo}>
                <tr className="border-t bg-[var(--green-050)] font-semibold">
                  <td className="px-2 py-1.5">{g.codigo}</td><td className="px-2" colSpan={5}>{g.descricao}</td><td className="px-2 text-right tabular-nums">{r(g.subtotal)}</td>
                </tr>
                {g.itens.map((i, k) => (
                  <tr key={`${i.codigo}-${k}`} className="border-t">
                    <td className="px-2 py-1 tabular-nums text-muted-foreground">{i.codigo}</td>
                    <td className="px-2">{i.descricao}{i.moedaOrigem && <span className="ml-1 text-2xs text-muted-foreground">({i.moedaOrigem})</span>}</td>
                    <td className="px-2 text-xs text-muted-foreground">{i.disciplina ?? ""}</td>
                    <td className="px-2 text-right tabular-nums">{num(i.qtde)}</td>
                    <td className="px-2 text-xs">{i.unidade ?? ""}</td>
                    <td className="px-2 text-right tabular-nums">{r(i.unitario)}</td>
                    <td className="px-2 text-right tabular-nums">{r(i.total)}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
          <tfoot className="border-t-2 text-sm">
            <tr><td colSpan={6} className="px-2 py-1 text-right">Subtotal</td><td className="px-2 text-right tabular-nums">{r(o.subtotal)}</td></tr>
            {o.contingencia > 0 && <tr><td colSpan={6} className="px-2 py-1 text-right">Contingência ({Math.round(o.contingenciaPct * 100)}%)</td><td className="px-2 text-right tabular-nums">{r(o.contingencia)}</td></tr>}
            {o.reservaRiscos > 0 && <tr><td colSpan={6} className="px-2 py-1 text-right">Reserva de riscos</td><td className="px-2 text-right tabular-nums">{r(o.reservaRiscos)}</td></tr>}
            <tr className="font-bold"><td colSpan={6} className="px-2 py-1.5 text-right">Total</td><td className="px-2 text-right tabular-nums">{o.totalUsd !== undefined ? <ValorUsd usd={o.totalUsd} brl={o.total} /> : r(o.total)}</td></tr>
            {taxa !== undefined && <tr className="text-xs text-muted-foreground"><td colSpan={7} className="px-2 pb-1.5 text-right">Valores em US$ pelo {fonte}: US$ 1 = R$ {num(taxa)} · o R$ do EngV10 aparece ao passar o mouse</td></tr>}
          </tfoot>
        </table>
      </div>
      {(o.aprovacao || o.duracaoMeses) && (
        <p className="text-xs text-muted-foreground">
          {o.aprovacao && `Aprovação prevista: ${data(o.aprovacao)}`}{o.aprovacao && o.duracaoMeses ? " · " : ""}{o.duracaoMeses ? `duração: ${o.duracaoMeses} meses` : ""}
        </p>
      )}
    </div>
  )
}

// "Resumo: ..." e "Síntese" abrem o business case em destaque; o resto vira o documento
const ehResumo = (titulo: string) => /^resumo:|^s[ií]ntese$/i.test(titulo)

function BusinessCase({ f }: { f: Fast }) {
  const bc = f.businessCase
  const secoes = useMemo(() => bc?.secoes ?? [], [bc])
  const resumo = secoes.filter(s => ehResumo(s.titulo))
  const corpo = secoes.filter(s => !ehResumo(s.titulo))
  const [ativa, setAtiva] = useState(0)
  // índice acompanha a leitura: marca a seção que está no topo da tela
  useEffect(() => {
    const els = corpo.map((_, i) => document.getElementById(`bc-${f.numero}-${i}`)).filter(Boolean) as HTMLElement[]
    if (!els.length || typeof IntersectionObserver === "undefined") return
    const obs = new IntersectionObserver(es => {
      const visivel = es.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      if (visivel) setAtiva(Number(visivel.target.getAttribute("data-i")))
    }, { rootMargin: "0px 0px -70% 0px" })
    els.forEach(el => obs.observe(el))
    return () => obs.disconnect()
  }, [f.numero, corpo.length]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!bc) return (
    <Secao titulo="Business case">
      <Vazio>O business case deste FAST ainda não foi trazido do EngV10. Ele entra na próxima coleta.</Vazio>
    </Secao>
  )
  if (!secoes.length) return (
    <Secao titulo="Business case"><Vazio>{bc.status ?? "Sem business case cadastrado."}</Vazio></Secao>
  )
  const ir = (i: number) => document.getElementById(`bc-${f.numero}-${i}`)?.scrollIntoView({ behavior: "smooth", block: "start" })
  const status = bc.status?.replace(/^"|"$/g, "")
  return (
    <Secao titulo="Business case" acao={status && <Pilula texto={status} className="bg-secondary" />}>
      {resumo.length > 0 && (
        <div className="mb-8 rounded-xl border-l-4 border-[var(--marca-verde-escuro)] bg-[var(--green-100)]/40 px-5 py-4">
          <p className="sobretitulo mb-3">Em resumo</p>
          <div className="space-y-4">
            {resumo.map(s => (
              <div key={s.titulo}>
                <p className="mb-1 text-xs font-bold uppercase tracking-wide text-[var(--green-900)]">{s.titulo.replace(/^resumo:\s*/i, "")}</p>
                <TextoLegivel texto={s.texto} />
              </div>
            ))}
          </div>
        </div>
      )}
      {/* celular: atalhos em linha; tela larga: índice fixo ao lado */}
      <nav className="mb-6 flex flex-wrap gap-1.5 lg:hidden">
        {corpo.map((s, i) => (
          <button key={i} type="button" onClick={() => ir(i)} className="rounded-full border px-2.5 py-0.5 text-xs font-semibold hover:bg-accent">{s.titulo}</button>
        ))}
      </nav>
      <div className="grid gap-10 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <nav className="hidden lg:block">
          <ol className="sticky top-4 space-y-0.5 border-l text-sm">
            {corpo.map((s, i) => (
              <li key={i}>
                <button type="button" onClick={() => ir(i)}
                  className={cn("-ml-px flex w-full gap-2 border-l-2 border-transparent py-1 pl-3 text-left text-muted-foreground transition hover:text-foreground",
                    ativa === i && "border-[var(--marca-verde-escuro)] font-semibold text-foreground")}>
                  <span className="tabular-nums opacity-60">{String(i + 1).padStart(2, "0")}</span>{s.titulo}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <div className="min-w-0 max-w-[76ch] space-y-12">
          {corpo.map((s, i) => (
            <article key={i} id={`bc-${f.numero}-${i}`} data-i={i} className="scroll-mt-6">
              <header className="mb-4 flex items-baseline gap-3 border-b pb-2">
                <span className="font-[var(--font-brand)] text-sm font-extrabold tabular-nums text-[var(--marca-verde-escuro)]">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="font-[var(--font-brand)] text-lg font-bold leading-tight">{s.titulo}</h3>
              </header>
              {s.orcamento ? <TabelaOrcamento o={s.orcamento} />
                // coleta antiga: o orçamento veio como o documento cru em texto ("__id: ..., Linhas: Id: sec_1...")
                : /^__id:|\nLinhas:/.test(s.texto) ? <Vazio>O orçamento desta coleta veio no formato antigo. Atualize o EngV10 para ver a tabela.</Vazio>
                  : <TextoLegivel texto={s.texto} />}
            </article>
          ))}
        </div>
      </div>
    </Secao>
  )
}

function DetalheFast({ f, projetoId }: { f: Fast; projetoId?: string }) {
  const campos = Object.entries(f.campos ?? {})
  const ptax = useCentral(s => s.snaps.sap?.cambio?.usdBrl)
  const resumo: [string, ReactNode][] = [
    ["Gerente / responsável", f.responsavel ?? "-"],
    ["Seu papel", f.papelDoUsuario === "autor" ? "Consultor de engenharia" : (f.papelDoUsuario ?? "-")],
    ["Fase", f.fase ?? "-"],
    ["Aberto em", data(f.criadoEm)],
    ["Atualizado em", data(f.atualizadoEm)],
    ["Orçamento no EngV10", f.orcamento?.valor ? <ValorUsd valor={f.orcamento.valor} moeda={f.orcamento.moeda ?? "BRL"} usdBrl={ptax} /> : "sem orçamento"],
  ]
  return (
    <div className="space-y-5">
      <Trilha passos={[{ rotulo: "Estudos", rota: "/estudos" }, { rotulo: `FAST #${f.numero}` }]} />
      <div className="flex flex-wrap items-start gap-3">
        <Button variant="ghost" size="sm" onClick={() => ir("/estudos")}><ArrowLeft className="size-4" />Estudos</Button>
        <div className="min-w-72 flex-1">
          <p className="sobretitulo">FAST #{f.numero}</p>
          <h2 className="max-w-[60ch] text-2xl leading-snug">{f.titulo}</h2>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Pilula texto={f.status} className={COR_STATUS[f.status ?? ""]} />
            {f.area && <Pilula texto={f.area} className="bg-secondary" />}
            {f.nota !== undefined && <Pilula texto={`GUT ${f.nota}`} className="bg-secondary" />}
          </div>
        </div>
        <div className="flex gap-2">
          <BotaoFixar item={{ tipo: "fast", chave: String(f.numero), titulo: `FAST #${f.numero} ${f.titulo}`.slice(0, 100), rota: `/estudos/${f.numero}` }} />
          {projetoId && <Button variant="outline" size="sm" onClick={() => ir(`/projeto/${projetoId}`)}>Projeto na Central</Button>}
          <Button variant="outline" size="sm" onClick={() => abrirGestaoFel(f.numero, f.titulo ?? "")} title="Fases FEL, entregáveis, EAP, equipe, CAPEX e financeiro deste estudo, numa janela própria">
            <Layers className="size-4" />Gestão FEL
          </Button>
          <Button variant="outline" size="sm" onClick={async () => {
            await navigator.clipboard.writeText(String(f.numero)).catch(() => null)
            toast.success("Número copiado")
          }}><Copy className="size-4" />Copiar nº</Button>
          <Button size="sm" onClick={() => abrirNoSite(f)} title="O EngV10 não abre um FAST pelo link: abre o site e copia o número para colar na busca"><ExternalLink className="size-4" />Abrir no EngV10</Button>
        </div>
      </div>

      <dl className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3 lg:grid-cols-6">
        {resumo.map(([r, v]) => (
          <div key={r} className="bg-card px-4 py-3">
            <dt className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">{r}</dt>
            <dd className="mt-0.5 text-sm font-semibold">{v}</dd>
          </div>
        ))}
      </dl>

      <Secao titulo="Escopo">
        {f.descricao ? <TextoLegivel texto={f.descricao} className="max-w-[76ch] text-base leading-8" /> : <Vazio>Sem descrição na coleta.</Vazio>}
      </Secao>

      <ResumoApresentacao numero={f.numero} />

      <BusinessCase f={f} />

      <Secao titulo="Dados do EngV10">
        {!campos.length ? <Vazio>Sem campos na coleta.</Vazio> : (
          <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {campos.map(([rotulo, valor]) => (
              <div key={rotulo} className="border-b border-dashed pb-2">
                <dt className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">{rotulo}</dt>
                <dd className="mt-0.5 text-sm">{valor}</dd>
              </div>
            ))}
          </dl>
        )}
      </Secao>
    </div>
  )
}
