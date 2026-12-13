import { useEffect, useMemo, useState } from "react"
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import * as api from "@/lib/api"
import { data, dinheiroNaMoeda, emUsd, formatBRL, formatUSD, somaUsd, textoUsd } from "@/lib/format"
import type { ColunaTabela } from "@/lib/tabela"
import { Tabela } from "../tabela/Tabela"
import { curvaDoProjeto, curvaEmUsd, previsaoEstouro } from "@/lib/sap-serie"
import type { LiberacaoPedido, Projeto, SapPedido, SapRc, StatusPedido } from "@/lib/tipos"
import { useSerieSap } from "@/lib/useSerieSap"
import { cn } from "@/lib/utils"
import { financeiroDoProjeto, realSemPedido, valorUsdDaRc, type Financeiro } from "@/lib/vinculos"
import { useCentral } from "@/store/useCentral"
import { ArquivosPedido } from "../ArquivosPedido"
import { BotaoAtualizar } from "../Atualizar"
import { Barra, KpiUsd, Secao, ValorUsd, Vazio } from "../comum"
import { LinkPedido, ListaLinks } from "../Links"
import { PedidosAbertos } from "../financeiro/PedidosAbertos"
import { SeloColeta } from "../SeloColeta"
import { LiberacaoDoPedido, SituacaoPedido, VerificarTodosPedidos } from "../SituacaoPedido"
import { TabelaRcs } from "../TabelaRcs"
import { irParaCampo } from "./irParaCampo"

/** Resumo das RCs não eliminadas: quantas faltam em cada etapa de liberação, quantas em cotação e com pedido. */
function resumoRcs(rcs: SapRc[]) {
  const vivas = rcs.filter(r => !r.eliminada)
  const porEtapa = new Map<string, number>()
  for (const r of vivas) for (const e of r.pendentes ?? []) porEtapa.set(e, (porEtapa.get(e) ?? 0) + 1)
  return {
    total: vivas.length,
    emLiberacao: vivas.filter(r => (r.pendentes?.length ?? 0) > 0).length,
    porEtapa: [...porEtapa.entries()].sort((a, b) => b[1] - a[1]),
    emCotacao: vivas.filter(r => !(r.pendentes?.length) && !r.pedido && r.statusMe5a === "A").length,
    comPedido: vivas.filter(r => !!r.pedido || r.statusMe5a === "B").length,
  }
}

export function BlocoFinanceiro({ p, fin: finProp }: { p: Projeto; fin?: Financeiro }) {
  const snaps = useCentral(s => s.snaps)
  const fin = useMemo(() => finProp ?? financeiroDoProjeto(p, snaps.sap), [finProp, p, snaps.sap])
  const { dados: serieBruta, erro: erroSerie } = useSerieSap(snaps.sap?.coletadoEm ?? "")
  const serie = useMemo(() => curvaDoProjeto(serieBruta, p), [serieBruta, p])
  const previsao = useMemo(() => previsaoEstouro(serie), [serie])
  const cambio = snaps.sap?.cambio?.usdBrl
  const compras = useMemo(() => montarCompras(fin.pedidos, fin.rcs, cambio, realSemPedido(fin)), [fin, cambio])
  const nPedidos = compras.filter(c => !c.semPedido).length
  const resumo = useMemo(() => resumoRcs(fin.rcs), [fin.rcs])
  // arquivos da pasta do projeto: a coluna "Arquivos" das compras liga cada pedido a contrato, proposta e medições
  const [arquivos, setArquivos] = useState<api.ArquivoProjeto[] | null>(null)
  useEffect(() => {
    if (!p.pasta) return
    let vivo = true
    api.arquivosProjeto(p.id).then(r => { if (vivo) setArquivos(r.arquivos) }).catch(() => {})
    return () => { vivo = false }
  }, [p.id, p.pasta])
  if (!p.pep) return <Vazio acao={{ rotulo: "Preencher o PEP", onClick: () => irParaCampo("PEP") }}>Cadastre o PEP do projeto para ver budget, real, compromisso e RCs.</Vazio>
  if (!snaps.sap) return <Vazio acao={<BotaoAtualizar tarefa="sap" rotulo="Coletar o SAP agora" compacto />}>Ainda não há coleta do SAP.</Vazio>
  const emReal = fin.moeda === "BRL"
  // tudo em US$ com o R$ no mouse (30/11/2026): carteira em R$ converte pela PTAX do dia
  const moeda = fin.moeda ?? "USD"
  const txt = (n: number) => textoUsd(dinheiroNaMoeda(n, moeda, cambio))
  const curva = curvaEmUsd(serie, moeda, cambio)
  const moedaTxt = fin.moeda && fin.moeda !== "BRL" ? fin.moeda : "moeda não confirmada no SAP"
  const eliminadas = fin.rcs.filter(r => r.eliminada)
  const aguardando = fin.rcs.filter(r => !r.eliminada && !r.pedido)
  return (
    <div className="space-y-4">
      {!emReal && !fin.moeda && (
        <p className="rounded-lg border border-[var(--status-warning)] bg-[var(--selo-aviso-fundo)] px-3 py-2 text-sm text-[var(--selo-aviso-texto-forte)]">
          Carteira em {moedaTxt}.
        </p>
      )}
      <div className="cp-cascata grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiUsd rotulo="Orçamento" valor={fin.budget} moeda={moeda} usdBrl={cambio} detalhe={p.budget !== undefined ? "cadastrado na Central" : "do PEP no SAP"} />
        <KpiUsd rotulo="Realizado" valor={fin.real} moeda={moeda} usdBrl={cambio} />
        <KpiUsd rotulo="Compromissado" valor={fin.compromisso} moeda={moeda} usdBrl={cambio}
          detalhe={fin.foraDoSap.length ? `inclui ${txt(fin.compromisso - fin.compromissoSap)} do pedido ${fin.foraDoSap.map(x => x.pedido).join(", ")} · memorizado, ainda fora do SAP` : undefined} />
        <KpiUsd rotulo="Saldo" valor={fin.saldo} moeda={moeda} usdBrl={cambio} tom={fin.saldo < 0 ? "perigo" : "ok"} detalhe={`SAP de ${data(snaps.sap.data)}`} />
      </div>
      <Secao titulo="Consumo do orçamento" acao={<span className="flex items-center gap-2 text-xs text-muted-foreground">{Math.round(fin.consumoPct * 100)}% do orçamento <SeloColeta fonte="sap" /></span>}>
        <Barra altura="h-4" total={Math.max(fin.budget, fin.real + fin.compromisso)} fatias={[
          { valor: fin.real, cor: "var(--marca-verde-escuro)", rotulo: `Realizado ${txt(fin.real)}` },
          { valor: fin.compromisso, cor: "var(--marca-lima)", rotulo: `Compromissado ${txt(fin.compromisso)}` },
        ]} />
        <div className="mt-2 flex gap-4 text-xs text-muted-foreground">
          <span><i className="mr-1 inline-block size-2.5 rounded-full bg-[var(--marca-verde-escuro)]" />Realizado</span>
          <span><i className="mr-1 inline-block size-2.5 rounded-full bg-[var(--marca-lima)]" />Compromissado</span>
          <span><i className="mr-1 inline-block size-2.5 rounded-full bg-[var(--neutral-200)]" />Saldo</span>
        </div>
      </Secao>
      {erroSerie && <p className="text-xs text-muted-foreground">Evolução no tempo indisponível: {erroSerie}</p>}
      {serie.length > 1 && (
        <Secao titulo="Evolução no tempo" acao={<span className="text-xs text-muted-foreground">{serie.length} coletas do SAP · linha tracejada = orçamento</span>}>
          {previsao && (
            <p className={cn("mb-3 rounded-lg px-3 py-2 text-sm", previsao.jaEstourou ? "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" : previsao.data ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)]" : "bg-muted text-muted-foreground")}>
              {previsao.jaEstourou ? <><b>O saldo já está negativo.</b> </>
                : previsao.data ? <>No ritmo dos últimos 60 dias (<ValorUsd valor={previsao.porDia * 30} moeda={moeda} usdBrl={cambio} /> por mês), <b>o saldo zera por volta de {data(previsao.data)}</b>{previsao.emDias !== undefined && ` (em ${previsao.emDias} dias)`}.</>
                  : <>Sem consumo novo nos últimos 60 dias: sem previsão de estouro.</>}
            </p>
          )}
          <div className="h-60">
            <ResponsiveContainer>
              <ComposedChart data={curva.pontos} margin={{ left: 10, right: 10 }}>
                <CartesianGrid stroke="var(--neutral-200)" vertical={false} />
                <XAxis dataKey="data" tickFormatter={d => data(d).slice(0, 5)} stroke="var(--neutral-500)" fontSize={11} />
                <YAxis tickFormatter={v => `${curva.emUsd ? "US$" : "R$"} ${(v / 1000).toLocaleString("pt-BR")} mil`} stroke="var(--neutral-500)" fontSize={11} width={84} />
                <Tooltip formatter={(v, _n, item) => rotuloCurva(Number(v), curva.emUsd, (item.payload as { cambio?: number } | undefined)?.cambio ?? cambio)} labelFormatter={d => data(String(d))} />
                <Area type="monotone" dataKey="real" name="Realizado" stackId="1" stroke="var(--chart-3)" fill="var(--chart-3)" fillOpacity={0.5} animationDuration={900} />
                <Area type="monotone" dataKey="compromisso" name="Compromissado" stackId="1" stroke="var(--chart-2)" fill="var(--chart-2)" fillOpacity={0.5} animationDuration={900} />
                <Line type="stepAfter" dataKey="budget" name="Orçamento" stroke="var(--selo-perigo-texto)" strokeDasharray="6 4" dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          {serie.at(-1)?.cambio && <p className="mt-1 text-xs text-muted-foreground">Câmbio do dia da última coleta: R$ {serie.at(-1)!.cambio!.toLocaleString("pt-BR", { minimumFractionDigits: 4 })} por US$ (PTAX do Banco Central).</p>}
        </Secao>
      )}
      <Secao titulo={`Compras do projeto (${nPedidos} pedidos${nPedidos < compras.length ? " + realizado sem pedido" : ""})`} acao={<span className="text-xs text-muted-foreground">cada RC aprovada vira pedido; aqui aparece uma vez só</span>}>
        <TabelaCompras compras={compras} cambio={cambio} p={p} arquivos={arquivos} />
      </Secao>
      <PedidosAbertos projetoId={p.id} />
      <Secao titulo={`RCs aguardando pedido (${aguardando.length})`} acao={
        <span className="text-xs text-muted-foreground" title="RCs não eliminadas: quantas faltam em cada etapa de liberação, em cotação e já com pedido">
          {resumo.emLiberacao ? `falta liberar ${resumo.emLiberacao}${resumo.porEtapa.length ? ` (${resumo.porEtapa.map(([e, n]) => `${e} ${n}`).join(", ")})` : ""}` : "nenhuma em liberação"}
          {` · em cotação ${resumo.emCotacao} · com pedido ${resumo.comPedido} de ${resumo.total}`}
        </span>
      }>
        {aguardando.length ? <TabelaRcs rcs={aguardando} projeto={p.nome} id="rcs-aguardando" nome="RCs aguardando pedido" /> : <Vazio>Nenhuma RC aguardando: todas já viraram pedido.</Vazio>}
      </Secao>
      {eliminadas.length > 0 && (
        <details className="rounded-xl border bg-card p-4">
          <summary className="titulo-secao cursor-pointer text-xs">RCs eliminadas ({eliminadas.length})</summary>
          <div className="mt-3"><TabelaRcs rcs={eliminadas} id="rcs-eliminadas" nome="RCs eliminadas" /></div>
        </details>
      )}
      {fin.peps.length > 0 && (
        <details className="rounded-xl border bg-card p-4">
          <summary className="titulo-secao cursor-pointer text-xs">Por elemento PEP ({fin.peps.length})</summary>
          <div className="mt-3"><TabelaPeps peps={fin.peps} moeda={moeda} cambio={cambio} /></div>
        </details>
      )}
    </div>
  )
}

interface Compra {
  pedido: string
  descricao?: string
  fornecedor?: string
  fornecedorCodigo?: string
  rcs: string[]
  valorRcUsd?: number
  /** valor da RC em R$, como está na ME5A (o US$ sai do SAP ou da PTAX) */
  valorRcBrl?: number
  realUsd?: number
  compromissoUsd?: number
  realBrl?: number
  compromissoBrl?: number
  /** linha do realizado do PEP que não tem pedido de compra (lançamento direto no SAP) */
  semPedido?: boolean
}

const SEM_PEDIDO = "sem pedido"

/** Junta pedidos (partidas da S_ALR) e as RCs que viraram pedido: uma linha por pedido, mais a do realizado sem pedido. */
function montarCompras(pedidos: SapPedido[], rcs: SapRc[], cambio?: number, semPedidoUsd = 0): Compra[] {
  const m = new Map<string, Compra>()
  // o mesmo pedido em dois PEPs do projeto (pai e filho fora dele) vira uma linha com a soma (07/12/2026)
  const soma = (a?: number, b?: number) => (a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0))
  for (const pd of pedidos) {
    const ja = m.get(pd.pedido)
    if (ja) {
      Object.assign(ja, { realUsd: soma(ja.realUsd, pd.realUsd), compromissoUsd: soma(ja.compromissoUsd, pd.compromissoUsd), realBrl: soma(ja.realBrl, pd.realBrl), compromissoBrl: soma(ja.compromissoBrl, pd.compromissoBrl) })
      for (const rc of pd.rcs ?? []) if (!ja.rcs.includes(rc)) ja.rcs.push(rc)
      continue
    }
    m.set(pd.pedido, { pedido: pd.pedido, descricao: pd.descricao, fornecedor: pd.fornecedor, fornecedorCodigo: pd.fornecedorCodigo, rcs: [...(pd.rcs ?? [])], realUsd: pd.realUsd, compromissoUsd: pd.compromissoUsd, realBrl: pd.realBrl, compromissoBrl: pd.compromissoBrl })
  }
  for (const rc of rcs) {
    if (rc.eliminada || !rc.pedido) continue
    const c = m.get(rc.pedido) ?? { pedido: rc.pedido, rcs: [] }
    c.descricao ??= rc.descricao
    c.fornecedor ??= rc.fornecedor
    if (!c.rcs.includes(rc.rc)) c.rcs.push(rc.rc)
    // US$ do SAP só se bater com o R$; senão o R$ pela PTAX
    const usd = valorUsdDaRc(rc, cambio)
    if (usd !== undefined) c.valorRcUsd = (c.valorRcUsd ?? 0) + usd
    if (rc.moeda !== "USD") c.valorRcBrl = (c.valorRcBrl ?? 0) + rc.valor
    m.set(rc.pedido, c)
  }
  if (semPedidoUsd > 0) m.set(SEM_PEDIDO, { pedido: SEM_PEDIDO, semPedido: true, rcs: [], descricao: "Realizado lançado direto no PEP, sem pedido de compra", realUsd: semPedidoUsd })
  return [...m.values()].sort((a, b) => ((b.realUsd ?? 0) + (b.compromissoUsd ?? 0)) - ((a.realUsd ?? 0) + (a.compromissoUsd ?? 0)))
}

/** Compras do projeto em US$ com o R$ no mouse (as partidas da S_ALR vêm em US$; RC só em R$ vai pela PTAX). */
function colunasCompras(cambio: number | undefined, p: Projeto, arquivos: api.ArquivoProjeto[] | null,
  statusPedidos: Record<string, StatusPedido> | undefined, liberacao: Record<string, LiberacaoPedido> | undefined): ColunaTabela<Compra>[] {
  // zero é zero (não "-"): "-" fica só para o que o SAP não informou
  const v = (usd?: number, brl?: number) => (usd === undefined && brl === undefined ? "-" : <ValorUsd usd={usd} brl={brl} usdBrl={cambio} />)
  // o número do valor: o US$ do SAP ou o R$ pela PTAX; sem câmbio e sem US$ fica vazio
  const usdDe = (usd?: number, brl?: number) => usd ?? (brl !== undefined && cambio && cambio > 0 ? brl / cambio : null)
  const dinheiro = (id: string, titulo: string, usd: (c: Compra) => number | undefined, brl: (c: Compra) => number | undefined, classe: string): ColunaTabela<Compra> => ({
    id, titulo, valor: c => usdDe(usd(c), brl(c)), direita: true, descPrimeiro: true, classe,
    celula: c => v(usd(c), brl(c)),
    total: l => v(l.reduce((s, c) => s + (usd(c) ?? 0), 0)),
  })
  return [
    {
      id: "rc", titulo: "RC", valor: c => (c.semPedido ? null : c.rcs.join(", ") || "sem RC"), classe: "py-1 font-mono text-xs",
      celula: c => (c.semPedido ? "-" : c.rcs.length ? <ListaLinks tipo="rc" numeros={c.rcs} /> : <span className="text-muted-foreground" title="Pedido sem RC (compra direta)">sem RC</span>),
    },
    {
      id: "pedido", titulo: "Documento de compra", valor: c => c.pedido, classe: "font-mono text-xs font-semibold",
      celula: c => (c.semPedido
        ? <span className="text-muted-foreground" title="O SAP mostra este valor no Realizado do PEP, mas sem pedido de compra e sem partida individual na S_ALR (lançamento direto: reserva de material, ordem, rateio)">sem pedido</span>
        : <LinkPedido pedido={c.pedido} />),
    },
    {
      id: "situacao", titulo: "Situação", valor: c => (c.semPedido ? null : statusPedidos?.[c.pedido]?.situacao ?? "não conferido"), filtro: true, agrupavel: true, classe: "text-xs",
      celula: c => (c.semPedido ? "-" : <><SituacaoPedido pedido={c.pedido} status={statusPedidos?.[c.pedido]} /><LiberacaoDoPedido lib={liberacao?.[c.pedido]} /></>),
    },
    { id: "descricao", titulo: "Descrição", valor: c => c.descricao ?? null, classe: "max-w-72 truncate", celula: c => <span title={c.descricao}>{c.descricao ?? "-"}</span> },
    {
      id: "fornecedor", titulo: "Fornecedor", valor: c => c.fornecedor ?? (c.fornecedorCodigo ? `Fornecedor ${c.fornecedorCodigo}` : null), filtro: true, agrupavel: true, classe: "max-w-52 truncate text-xs",
      celula: c => (
        <span title={[c.fornecedor, c.fornecedorCodigo && `código ${c.fornecedorCodigo}`].filter(Boolean).join(" · ")}>
          {c.fornecedor ?? (c.fornecedorCodigo ? `Fornecedor ${c.fornecedorCodigo}` : "-")}
        </span>
      ),
    },
    // a pasta do projeto só existe em alguns projetos; sem ela a coluna não aparece
    ...(p.pasta ? [{
      id: "arquivos", titulo: "Arquivos", valor: () => null,
      celula: (c: Compra) => (c.semPedido ? null : arquivos ? <ArquivosPedido p={p} pedido={c.pedido} fornecedor={c.fornecedor} arquivos={arquivos} /> : <span className="text-xs text-muted-foreground">...</span>),
    }] : []),
    dinheiro("valorRcUsd", "Valor da RC (US$)", c => c.valorRcUsd, c => c.valorRcBrl, "text-xs text-muted-foreground whitespace-nowrap"),
    dinheiro("realUsd", "Realizado (US$)", c => c.realUsd, c => c.realBrl, "whitespace-nowrap"),
    dinheiro("compromissoUsd", "Compromissado (US$)", c => c.compromissoUsd, c => c.compromissoBrl, "font-semibold whitespace-nowrap"),
  ]
}

/** Compras do projeto na tabela padrão; o total vem do rodapé e a ordem de antes (maior compromisso) é a inicial. */
function TabelaCompras({ compras, cambio, p, arquivos }: { compras: Compra[]; cambio?: number; p: Projeto; arquivos: api.ArquivoProjeto[] | null }) {
  // situação na ME23N: o SAP já tira do compromisso o não entregue do pedido encerrado com saldo
  const statusPedidos = useCentral(s => s.snaps.sap?.statusPedidos)
  const liberacao = useCentral(s => s.snaps.sap?.liberacaoPedidos)
  const cols = useMemo(() => colunasCompras(cambio, p, arquivos, statusPedidos, liberacao), [cambio, p, arquivos, statusPedidos, liberacao])
  return (
    <Tabela id="compras-projeto" nome="Compras do projeto" linhas={compras} colunas={cols} chave={c => c.pedido}
      ordemPadrao={{ col: "compromissoUsd", desc: true }} rodape extras={<VerificarTodosPedidos />} vazio="Nenhum pedido neste PEP ainda." />
  )
}

type LinhaPep = Financeiro["peps"][number]

/** Por elemento PEP: o Disponível é a coluna da S_ALR (orçamento menos disposto) de cada elemento. */
function TabelaPeps({ peps, moeda, cambio }: { peps: LinhaPep[]; moeda: string; cambio?: number }) {
  const cols = useMemo<ColunaTabela<LinhaPep>[]>(() => {
    const v = (n?: number) => (n === undefined ? "-" : <ValorUsd valor={n} moeda={moeda} usdBrl={cambio} />)
    const usd = (n?: number) => (n === undefined ? null : emUsd(n, moeda, cambio) ?? n)
    const soma = (l: LinhaPep[], campo: (x: LinhaPep) => number | undefined) => <ValorUsd valor={somaUsd(l.map(x => ({ valor: campo(x) ?? 0, moeda })), cambio).usd} moeda="USD" usdBrl={cambio} />
    const disp = (x: LinhaPep) => x.disponivel ?? x.saldo
    const dinheiro = (id: string, titulo: string, campo: (x: LinhaPep) => number | undefined, classe?: (x: LinhaPep) => string | undefined): ColunaTabela<LinhaPep> => ({
      id, titulo, valor: x => usd(campo(x)), direita: true, descPrimeiro: true, total: l => soma(l, campo),
      celula: x => <span className={classe?.(x)}>{v(campo(x))}</span>,
    })
    return [
      { id: "pep", titulo: "PEP", valor: x => x.pep, classe: "py-1 font-mono text-xs" },
      { id: "descricao", titulo: "Descrição", valor: x => x.descricao ?? null },
      dinheiro("orcamento", "Orçamento", x => x.budget),
      dinheiro("realizado", "Realizado", x => x.real),
      dinheiro("compromissado", "Compromissado", x => x.compromisso),
      dinheiro("disponivel", "Disponível", disp, x => (disp(x) !== undefined && disp(x)! < 0 ? "font-semibold text-destructive" : undefined)),
    ]
  }, [moeda, cambio])
  return <Tabela id="peps-projeto" nome="Por elemento PEP" linhas={peps} colunas={cols} chave={x => x.pep} />
}

/** Texto do mouse na curva: US$ com o R$ da PTAX do ponto; curva em R$ (sem câmbio) avisa. */
function rotuloCurva(v: number, emUsd: boolean, taxa?: number) {
  if (!emUsd) return `${formatBRL(v)} (sem câmbio)`
  return taxa ? `${formatUSD(v)} (${formatBRL(v * taxa)})` : formatUSD(v)
}
