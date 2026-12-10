// Pedidos abertos (aba Financeiro e bloco do projeto, 10/12/2026): o que ainda não chegou por inteiro ou não foi
// faturado. "Faturado" = fatura lançada no SAP; o pagamento em si fica na FBL1N (sem acesso por enquanto).

import { useMemo, useState } from "react"
import { useLembrado } from "@/lib/lembrar"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { chavePedidoAberto, pedidosAbertos, type ColunaAberto, type PedidoAberto, type SituacaoAberto } from "@/lib/pedidosAbertos"
import { hojeISO } from "@/lib/vinculos"
import { data, somaUsd } from "@/lib/format"
import { cn } from "@/lib/utils"
import { alternar, ordenarPor, type Ordem } from "@/lib/ordenar"
import { Kpi, Secao, ThOrdenavel, ValorUsd, Vazio } from "../comum"
import { LinkPedido, LinkProjeto, LinkRc } from "../Links"

const COR: Record<SituacaoAberto, string> = {
  "em aprovação": "bg-[var(--selo-info-fundo)] text-[var(--selo-info-texto)]",
  "não chegou nada": "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]",
  "chegou parte": "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]",
  "chegou tudo, falta faturar": "bg-muted text-foreground",
  aberto: "bg-muted text-foreground",
}

/** projetoId: só os pedidos daquele projeto (bloco Financeiro do projeto). */
export function PedidosAbertos({ projetoId }: { projetoId?: string }) {
  const { projetos, sap } = useCentral(useShallow(s => ({ projetos: s.projetos, sap: s.snaps.sap })))
  // Projetos (padrão, o mais usado), Contratos ou Todos; e dentro de Projetos, um projeto só (10/12/2026)
  const [tipo, setTipo] = useLembrado<"projetos" | "contratos" | "todos">("pedidos-abertos-tipo", "projetos")
  const [filtro, setFiltro] = useState("")
  // ordem por coluna lembrada, como nas outras tabelas; padrão por projeto para não misturar (10/12/2026)
  const [ordem, setOrdem] = useLembrado<Ordem<ColunaAberto>>("pedidos-abertos-ordem", { col: "projeto", desc: false })
  const usdBrl = sap?.cambio?.usdBrl
  const todos = useMemo(() => pedidosAbertos(projetos, sap, hojeISO()), [projetos, sap])
  const doTipo = (p: PedidoAberto) => projetoId ? p.projeto?.id === projetoId
    : tipo === "projetos" ? !!p.projeto && (!filtro || p.projeto.id === filtro)
      : tipo === "contratos" ? !p.projeto : true
  // a lista já vem do mais antigo para o mais novo; a ordenação é estável, então dentro do projeto fica assim
  const lista = ordenarPor(todos.filter(doTipo), ordem, (p, c) => chavePedidoAberto(p, c, usdBrl))
  if (!sap) return null
  const soma = (campo: (p: PedidoAberto) => number | undefined) => somaUsd(lista.map(p => ({ valor: campo(p) ?? 0, moeda: p.moeda ?? "BRL" })), usdBrl).usd
  const semFaturado = lista.filter(p => p.faturado === undefined).length
  const nomes = [...new Map(todos.filter(p => p.projeto).map(p => [p.projeto!.id, p.projeto!.nome])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], "pt-BR"))
  const th = (col: ColunaAberto, rotulo: string, classe = "", desc = false) =>
    <ThOrdenavel className={classe} ativo={ordem.col === col} desc={ordem.desc} onClick={() => setOrdem(alternar(ordem, col, desc))}>{rotulo}</ThOrdenavel>
  return (
    <div className="space-y-4">
      {!projetoId && (
        <div className="cp-cascata grid gap-3 sm:grid-cols-3">
          <Kpi rotulo="Pedidos abertos" valor={lista.length} formato="numero" />
          <Kpi rotulo="Falta chegar" valor={soma(p => p.aReceber)} formato="usd" detalhe="valor dos pedidos menos o que já entrou (MIGO)" />
          {semFaturado === lista.length
            // sem nenhum faturado lido, "US$ 0" parecia tudo faturado: até a leitura mostra o que já chegou
            ? <Kpi rotulo="Já chegou" valor={soma(p => p.recebido)} formato="usd" detalhe="o falta faturar aparece depois da próxima leitura do SAP" />
            : <Kpi rotulo="Falta faturar" valor={soma(p => p.aFaturar)} formato="usd"
                detalhe={`valor dos pedidos menos as faturas lançadas${semFaturado ? `; ${semFaturado} pedido(s) sem o faturado lido ainda` : ""}`} />}
        </div>
      )}
      <Secao titulo={`Pedidos abertos (${lista.length})`} acao={
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          faturado = fatura lançada no SAP (o pagamento fica na FBL1N, sem acesso)
          {!projetoId && (
            <span className="inline-flex overflow-hidden rounded border" role="group" aria-label="Projetos ou contratos">
              {(["projetos", "contratos", "todos"] as const).map(t => (
                <button key={t} type="button" onClick={() => setTipo(t)} aria-pressed={tipo === t}
                  className={cn("px-2 py-0.5 capitalize", tipo === t ? "bg-[var(--marca-verde-escuro)] font-semibold text-white" : "bg-background text-foreground")}>{t}</button>
              ))}
            </span>
          )}
          {!projetoId && tipo === "projetos" && (
            <select className="rounded border bg-background px-1 py-0.5" value={filtro} onChange={e => setFiltro(e.target.value)} aria-label="Filtrar por projeto">
              <option value="">Todos os projetos</option>
              {nomes.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
            </select>
          )}
        </span>
      }>
        {!lista.length ? <Vazio>Nenhum pedido aberto.</Vazio> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground">
                <tr>
                  {th("pedido", "Pedido", "py-1")}{!projetoId && th("projeto", "Projeto")}{th("fornecedor", "Fornecedor / descrição")}
                  {th("valor", "Valor", "text-right", true)}{th("recebido", "Chegou", "text-right", true)}{th("faturado", "Faturado", "text-right", true)}
                  {th("aReceber", "Falta chegar", "text-right", true)}{th("situacao", "Situação")}{th("dias", "Dias", "text-right", true)}
                </tr>
              </thead>
              <tbody className="cp-cascata">
                {lista.map(p => (
                  <tr key={p.pedido} className="border-t align-top">
                    <td className="py-1 font-mono text-xs font-semibold whitespace-nowrap"><LinkPedido pedido={p.pedido} />
                      {p.rcs.length > 0 && <span className="block font-normal text-muted-foreground">RC {p.rcs.map((rc, i) => <span key={rc}>{i > 0 && ", "}<LinkRc rc={rc} /></span>)}</span>}
                    </td>
                    {!projetoId && (
                      <td className="max-w-44 truncate text-xs font-semibold" title={p.projeto?.nome}>
                        {p.projeto ? <LinkProjeto id={p.projeto.id} sub="financeiro">{p.projeto.nome}</LinkProjeto> : (p.contrato ? `Contrato ${p.contrato}` : "-")}
                      </td>
                    )}
                    <td className="max-w-72 text-xs">{p.fornecedor ?? "-"}{p.descricao && <span className="block truncate text-muted-foreground" title={p.descricao}>{p.descricao}</span>}</td>
                    <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd valor={p.valor} moeda={p.moeda} usdBrl={usdBrl} /></td>
                    <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd valor={p.recebido} moeda={p.moeda} usdBrl={usdBrl} /></td>
                    <td className="text-right tabular-nums whitespace-nowrap">{p.faturado === undefined ? <span className="text-xs text-muted-foreground" title="a próxima coleta do SAP lê">não lido</span> : <ValorUsd valor={p.faturado} moeda={p.moeda} usdBrl={usdBrl} />}</td>
                    <td className="text-right tabular-nums whitespace-nowrap font-semibold"><ValorUsd valor={p.aReceber} moeda={p.moeda} usdBrl={usdBrl} /></td>
                    <td className="text-xs"><span className={cn("rounded px-1.5 py-0.5 font-semibold whitespace-nowrap", COR[p.situacao])}>{p.situacao}</span></td>
                    <td className="text-right tabular-nums" title={p.data ? `pedido de ${data(p.data)}` : undefined}>{p.dias ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Secao>
    </div>
  )
}
