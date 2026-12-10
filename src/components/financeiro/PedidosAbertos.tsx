// Pedidos abertos (aba Financeiro e bloco do projeto, 10/12/2026): o que ainda não chegou por inteiro ou não foi
// faturado. "Faturado" = fatura lançada no SAP; o pagamento em si fica na FBL1N (sem acesso por enquanto).

import { useMemo, useState } from "react"
import { useLembrado } from "@/lib/lembrar"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { pedidosAbertos, type PedidoAberto, type SituacaoAberto } from "@/lib/pedidosAbertos"
import { hojeISO } from "@/lib/vinculos"
import { data, somaUsd } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Kpi, Secao, ValorUsd, Vazio } from "../comum"
import { LinkPedido, LinkRc } from "../Links"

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
  const usdBrl = sap?.cambio?.usdBrl
  const todos = useMemo(() => pedidosAbertos(projetos, sap, hojeISO()), [projetos, sap])
  const doTipo = (p: PedidoAberto) => projetoId ? p.projeto?.id === projetoId
    : tipo === "projetos" ? !!p.projeto && (!filtro || p.projeto.id === filtro)
      : tipo === "contratos" ? !p.projeto : true
  const lista = todos.filter(doTipo)
  if (!sap) return null
  const soma = (campo: (p: PedidoAberto) => number | undefined) => somaUsd(lista.map(p => ({ valor: campo(p) ?? 0, moeda: p.moeda ?? "BRL" })), usdBrl).usd
  const semFaturado = lista.filter(p => p.faturado === undefined).length
  const nomes = [...new Map(todos.filter(p => p.projeto).map(p => [p.projeto!.id, p.projeto!.nome])).entries()]
  return (
    <div className="space-y-4">
      {!projetoId && (
        <div className="cp-cascata grid gap-3 sm:grid-cols-3">
          <Kpi rotulo="Pedidos abertos" valor={lista.length} formato="numero" />
          <Kpi rotulo="Falta chegar" valor={soma(p => p.aReceber)} formato="usd" />
          <Kpi rotulo="Falta faturar" valor={soma(p => p.aFaturar)} formato="usd" detalhe={semFaturado ? `${semFaturado} pedido(s) sem o faturado lido ainda` : undefined} />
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
            <table className="w-full text-xs">
              <thead className="text-left text-muted-foreground">
                <tr><th className="py-1">Pedido</th>{!projetoId && <th>Projeto</th>}<th>Fornecedor / descrição</th><th className="text-right">Valor</th><th className="text-right">Chegou</th><th className="text-right">Faturado</th><th className="text-right">Falta chegar</th><th>Situação</th><th className="text-right">Dias</th></tr>
              </thead>
              <tbody>
                {lista.map(p => (
                  <tr key={p.pedido} className="border-t align-top">
                    <td className="py-1 font-mono font-semibold"><LinkPedido pedido={p.pedido} />
                      {p.rcs.length > 0 && <span className="block font-normal text-muted-foreground">RC {p.rcs.map((rc, i) => <span key={rc}>{i > 0 && ", "}<LinkRc rc={rc} /></span>)}</span>}
                    </td>
                    {!projetoId && <td>{p.projeto?.nome ?? (p.contrato ? `Contrato ${p.contrato}` : "-")}</td>}
                    <td>{p.fornecedor ?? "-"}{p.descricao && <span className="block text-muted-foreground">{p.descricao}</span>}</td>
                    <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd valor={p.valor} moeda={p.moeda} usdBrl={usdBrl} /></td>
                    <td className="text-right tabular-nums whitespace-nowrap"><ValorUsd valor={p.recebido} moeda={p.moeda} usdBrl={usdBrl} /></td>
                    <td className="text-right tabular-nums whitespace-nowrap">{p.faturado === undefined ? <span className="text-muted-foreground" title="a próxima coleta do SAP lê">não lido</span> : <ValorUsd valor={p.faturado} moeda={p.moeda} usdBrl={usdBrl} />}</td>
                    <td className="text-right tabular-nums whitespace-nowrap font-semibold"><ValorUsd valor={p.aReceber} moeda={p.moeda} usdBrl={usdBrl} /></td>
                    <td><span className={cn("rounded px-1.5 py-0.5 font-semibold whitespace-nowrap", COR[p.situacao])}>{p.situacao}</span></td>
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
