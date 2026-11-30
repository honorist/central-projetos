import { useEffect, useMemo, useState } from "react"
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import * as api from "@/lib/api"
import { data, formatValor } from "@/lib/format"
import { useLembrado } from "@/lib/lembrar"
import { alternar, ordenarPor, type Ordem } from "@/lib/ordenar"
import { curvaDoProjeto, previsaoEstouro } from "@/lib/sap-serie"
import type { Projeto, SapPedido, SapRc } from "@/lib/tipos"
import { useSerieSap } from "@/lib/useSerieSap"
import { cn } from "@/lib/utils"
import { financeiroDoProjeto, valorUsdDaRc, type Financeiro } from "@/lib/vinculos"
import { useCentral } from "@/store/useCentral"
import { ArquivosPedido } from "../ArquivosPedido"
import { BotaoAtualizar } from "../Atualizar"
import { Barra, Kpi, Secao, ThOrdenavel, Vazio } from "../comum"
import { LinkPedido, ListaLinks } from "../Links"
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
  const compras = useMemo(() => montarCompras(fin.pedidos, fin.rcs, cambio), [fin.pedidos, fin.rcs, cambio])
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
  const fmt = emReal ? "brl" : "usd"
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
        <Kpi rotulo="Orçamento" valor={fin.budget} formato={fmt} detalhe={p.budget !== undefined ? "cadastrado na Central" : "do PEP no SAP"} />
        <Kpi rotulo="Realizado" valor={fin.real} formato={fmt} />
        <Kpi rotulo="Compromisso" valor={fin.compromisso} formato={fmt}
          detalhe={fin.foraDoSap.length ? `inclui ${formatValor(fin.compromisso - fin.compromissoSap, fin.moeda ?? "USD")} do pedido ${fin.foraDoSap.map(x => x.pedido).join(", ")} · memorizado, ainda fora do SAP` : undefined} />
        <Kpi rotulo="Saldo" valor={fin.saldo} formato={fmt} tom={fin.saldo < 0 ? "perigo" : "ok"} detalhe={`SAP de ${data(snaps.sap.data)}`} />
      </div>
      <Secao titulo="Consumo do orçamento" acao={<span className="flex items-center gap-2 text-xs text-muted-foreground">{Math.round(fin.consumoPct * 100)}% do orçamento <SeloColeta fonte="sap" /></span>}>
        <Barra altura="h-4" total={Math.max(fin.budget, fin.real + fin.compromisso)} fatias={[
          { valor: fin.real, cor: "var(--marca-verde-escuro)", rotulo: `Realizado ${formatValor(fin.real, fin.moeda)}` },
          { valor: fin.compromisso, cor: "var(--marca-lima)", rotulo: `Compromisso ${formatValor(fin.compromisso, fin.moeda)}` },
        ]} />
        <div className="mt-2 flex gap-4 text-xs text-muted-foreground">
          <span><i className="mr-1 inline-block size-2.5 rounded-full bg-[var(--marca-verde-escuro)]" />Realizado</span>
          <span><i className="mr-1 inline-block size-2.5 rounded-full bg-[var(--marca-lima)]" />Compromisso</span>
          <span><i className="mr-1 inline-block size-2.5 rounded-full bg-[var(--neutral-200)]" />Saldo</span>
        </div>
      </Secao>
      {erroSerie && <p className="text-xs text-muted-foreground">Evolução no tempo indisponível: {erroSerie}</p>}
      {serie.length > 1 && (
        <Secao titulo="Evolução no tempo" acao={<span className="text-xs text-muted-foreground">{serie.length} coletas do SAP · linha tracejada = orçamento</span>}>
          {previsao && (
            <p className={cn("mb-3 rounded-lg px-3 py-2 text-sm", previsao.jaEstourou ? "bg-[var(--selo-perigo-fundo)] text-[var(--selo-perigo-texto)]" : previsao.data ? "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto-forte)]" : "bg-muted text-muted-foreground")}>
              {previsao.jaEstourou ? <><b>O saldo já está negativo.</b> </>
                : previsao.data ? <>No ritmo dos últimos 60 dias ({formatValor(previsao.porDia * 30, fin.moeda)} por mês), <b>o saldo zera por volta de {data(previsao.data)}</b>{previsao.emDias !== undefined && ` (em ${previsao.emDias} dias)`}.</>
                  : <>Sem consumo novo nos últimos 60 dias: sem previsão de estouro.</>}
            </p>
          )}
          <div className="h-60">
            <ResponsiveContainer>
              <ComposedChart data={serie} margin={{ left: 10, right: 10 }}>
                <CartesianGrid stroke="var(--neutral-200)" vertical={false} />
                <XAxis dataKey="data" tickFormatter={d => data(d).slice(0, 5)} stroke="var(--neutral-500)" fontSize={11} />
                <YAxis tickFormatter={v => `${(v / 1000).toLocaleString("pt-BR")} mil`} stroke="var(--neutral-500)" fontSize={11} width={70} />
                <Tooltip formatter={v => formatValor(Number(v), fin.moeda)} labelFormatter={d => data(String(d))} />
                <Area type="monotone" dataKey="real" name="Realizado" stackId="1" stroke="var(--chart-3)" fill="var(--chart-3)" fillOpacity={0.5} animationDuration={900} />
                <Area type="monotone" dataKey="compromisso" name="Compromisso" stackId="1" stroke="var(--chart-2)" fill="var(--chart-2)" fillOpacity={0.5} animationDuration={900} />
                <Line type="stepAfter" dataKey="budget" name="Orçamento" stroke="var(--selo-perigo-texto)" strokeDasharray="6 4" dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          {serie.at(-1)?.cambio && <p className="mt-1 text-xs text-muted-foreground">Câmbio do dia da última coleta: R$ {serie.at(-1)!.cambio!.toLocaleString("pt-BR", { minimumFractionDigits: 4 })} por US$ (PTAX do Banco Central).</p>}
        </Secao>
      )}
      <Secao titulo={`Compras do projeto (${compras.length} pedidos)`} acao={<span className="text-xs text-muted-foreground">cada RC aprovada vira pedido; aqui aparece uma vez só</span>}>
        <TabelaCompras compras={compras} moeda={fin.moeda ?? "USD"} cambio={cambio} p={p} arquivos={arquivos} />
      </Secao>
      <Secao titulo={`RCs aguardando pedido (${aguardando.length})`} acao={
        <span className="text-xs text-muted-foreground" title="RCs não eliminadas: quantas faltam em cada etapa de liberação, em cotação e já com pedido">
          {resumo.emLiberacao ? `falta liberar ${resumo.emLiberacao}${resumo.porEtapa.length ? ` (${resumo.porEtapa.map(([e, n]) => `${e} ${n}`).join(", ")})` : ""}` : "nenhuma em liberação"}
          {` · em cotação ${resumo.emCotacao} · com pedido ${resumo.comPedido} de ${resumo.total}`}
        </span>
      }>
        {aguardando.length ? <TabelaRcs rcs={aguardando} projeto={p.nome} /> : <Vazio>Nenhuma RC aguardando: todas já viraram pedido.</Vazio>}
      </Secao>
      {eliminadas.length > 0 && (
        <details className="rounded-xl border bg-card p-4">
          <summary className="titulo-secao cursor-pointer text-xs">RCs eliminadas ({eliminadas.length})</summary>
          <div className="mt-3"><TabelaRcs rcs={eliminadas} /></div>
        </details>
      )}
      {fin.peps.length > 0 && (
        <details className="rounded-xl border bg-card p-4">
          <summary className="titulo-secao cursor-pointer text-xs">Por elemento PEP ({fin.peps.length})</summary>
          <div className="overflow-x-auto">
            <table className="mt-3 w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="py-1">PEP</th><th>Descrição</th><th className="text-right">Orçamento</th><th className="text-right">Realizado</th><th className="text-right">Compromisso</th><th className="text-right" title="Coluna Disponível da S_ALR (orçamento menos disposto) de cada elemento">Disponível</th></tr></thead>
              <tbody>{fin.peps.map(x => {
                const v = (n?: number) => (n === undefined ? "-" : formatValor(n, fin.moeda ?? "USD"))
                const disponivel = x.disponivel ?? x.saldo
                return (
                  <tr key={x.pep} className="border-t"><td className="py-1 font-mono text-xs">{x.pep}</td><td>{x.descricao}</td><td className="text-right tabular-nums">{v(x.budget)}</td><td className="text-right tabular-nums">{v(x.real)}</td><td className="text-right tabular-nums">{v(x.compromisso)}</td><td className={cn("text-right tabular-nums", disponivel !== undefined && disponivel < 0 && "font-semibold text-destructive")}>{v(disponivel)}</td></tr>
                )
              })}</tbody>
            </table>
          </div>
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
}

/** Junta pedidos (partidas da S_ALR) e as RCs que viraram pedido: uma linha por pedido. */
function montarCompras(pedidos: SapPedido[], rcs: SapRc[], cambio?: number): Compra[] {
  const m = new Map<string, Compra>()
  for (const pd of pedidos) {
    m.set(pd.pedido, { pedido: pd.pedido, descricao: pd.descricao, fornecedor: pd.fornecedor, fornecedorCodigo: pd.fornecedorCodigo, rcs: [...(pd.rcs ?? [])], realUsd: pd.realUsd, compromissoUsd: pd.compromissoUsd })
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
    if (rc.moeda === "BRL") c.valorRcBrl = (c.valorRcBrl ?? 0) + rc.valor
    m.set(rc.pedido, c)
  }
  return [...m.values()].sort((a, b) => ((b.realUsd ?? 0) + (b.compromissoUsd ?? 0)) - ((a.realUsd ?? 0) + (a.compromissoUsd ?? 0)))
}

type ColunaCompra = "pedido" | "descricao" | "fornecedor" | "valorRcUsd" | "realUsd" | "compromissoUsd"

/** Compras do projeto na moeda da carteira (os valores das partidas vêm em US$; a S_ALR dos PEPs é em USD), com ordenação por coluna. */
function TabelaCompras({ compras, moeda, cambio, p, arquivos }: { compras: Compra[]; moeda: string; cambio?: number; p: Projeto; arquivos: api.ArquivoProjeto[] | null }) {
  const simbolo = moeda === "BRL" ? "R$" : "US$"
  const [ordem, setOrdem] = useLembrado<Ordem<ColunaCompra>>("compras-ordem", { col: "compromissoUsd", desc: true })
  const ordenadas = useMemo(() => ordenarPor(compras, ordem, (c, col) => (col === "pedido" ? c.pedido : col === "descricao" ? c.descricao : col === "fornecedor" ? c.fornecedor : c[col] ?? null)), [compras, ordem])
  // situação na ME23N: o SAP já tira do compromisso o não entregue do pedido encerrado com saldo
  const statusPedidos = useCentral(s => s.snaps.sap?.statusPedidos)
  const liberacao = useCentral(s => s.snaps.sap?.liberacaoPedidos)
  if (!compras.length) return <Vazio>Nenhum pedido neste PEP ainda.</Vazio>
  // zero é zero (não "-"): "-" fica só para o que o SAP não informou
  const v = (n?: number) => (n === undefined ? "-" : formatValor(n, moeda))
  const soma = (k: "valorRcUsd" | "realUsd" | "compromissoUsd") => compras.reduce((s, c) => s + (c[k] ?? 0), 0)
  const th = (col: ColunaCompra, rotulo: string, classe = "", desc = false) => <ThOrdenavel className={classe} ativo={ordem.col === col} desc={ordem.desc} onClick={() => setOrdem(alternar(ordem, col, desc))}>{rotulo}</ThOrdenavel>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs uppercase text-muted-foreground">
          <tr>{th("pedido", "Pedido", "py-1")}<th><span className="inline-flex items-center gap-1">Situação <VerificarTodosPedidos /></span></th>{th("descricao", "Descrição")}{th("fornecedor", "Fornecedor")}<th>RC</th>{p.pasta && <th title="Arquivos da pasta ligados ao pedido">Arquivos</th>}{th("valorRcUsd", `Valor da RC (${simbolo})`, "text-right", true)}{th("realUsd", `Realizado (${simbolo})`, "text-right", true)}{th("compromissoUsd", `Compromisso (${simbolo})`, "text-right", true)}</tr>
        </thead>
        <tbody className="cp-cascata">
          {ordenadas.map(c => (
            <tr key={c.pedido} className="border-t">
              <td className="py-1 font-mono text-xs font-semibold"><LinkPedido pedido={c.pedido} /></td>
              <td className="text-xs"><SituacaoPedido pedido={c.pedido} status={statusPedidos?.[c.pedido]} /><LiberacaoDoPedido lib={liberacao?.[c.pedido]} /></td>
              <td className="max-w-72 truncate" title={c.descricao}>{c.descricao ?? "-"}</td>
              <td className="max-w-52 truncate text-xs" title={[c.fornecedor, c.fornecedorCodigo && `código ${c.fornecedorCodigo}`].filter(Boolean).join(" · ")}>
                {c.fornecedor ?? (c.fornecedorCodigo ? `Fornecedor ${c.fornecedorCodigo}` : "-")}
              </td>
              <td className="font-mono text-xs">{c.rcs.length ? <ListaLinks tipo="rc" numeros={c.rcs} /> : <span className="text-muted-foreground" title="Pedido sem RC (compra direta)">sem RC</span>}</td>
              {p.pasta && <td>{arquivos ? <ArquivosPedido p={p} pedido={c.pedido} fornecedor={c.fornecedor} arquivos={arquivos} /> : <span className="text-xs text-muted-foreground">...</span>}</td>}
              <td className="text-right tabular-nums text-xs text-muted-foreground" title={c.valorRcBrl !== undefined && moeda !== "BRL" ? `RC de ${formatValor(c.valorRcBrl, "BRL")}${cambio ? ` (PTAX R$ ${cambio.toLocaleString("pt-BR", { minimumFractionDigits: 4 })})` : ""}` : undefined}>
                {v(c.valorRcUsd)}{c.valorRcBrl !== undefined && moeda !== "BRL" && <span className="block text-3xs">{formatValor(c.valorRcBrl, "BRL")}</span>}
              </td>
              <td className="text-right tabular-nums">{v(c.realUsd)}</td>
              <td className="text-right tabular-nums font-semibold">{v(c.compromissoUsd)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 font-bold">
            <td className="py-1.5" colSpan={p.pasta ? 6 : 5}>Total</td>
            <td className="text-right tabular-nums text-xs">{v(soma("valorRcUsd"))}</td>
            <td className="text-right tabular-nums">{v(soma("realUsd"))}</td>
            <td className="text-right tabular-nums">{v(soma("compromissoUsd"))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
