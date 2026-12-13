// Pedidos abertos (aba Financeiro e bloco do projeto, 10/12/2026): o que ainda não chegou por inteiro ou não foi
// faturado. "Faturado" = fatura lançada no SAP; o pagamento em si fica na FBL1N (sem acesso por enquanto).
// Desde 13/12/2026 é a primeira tela na tabela padrão: busca, filtro por coluna, agrupar com total, Excel e lote.

import { useMemo, useState } from "react"
import { useLembrado } from "@/lib/lembrar"
import { useCentral } from "@/store/useCentral"
import { useShallow } from "zustand/react/shallow"
import { chavePedidoAberto, pedidosAbertos, totalUsd, usdParaExportar, type ColunaAberto, type PedidoAberto, type SituacaoAberto } from "@/lib/pedidosAbertos"
import { hojeISO } from "@/lib/vinculos"
import { data } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { ColunaTabela } from "@/lib/tabela"
import { Kpi, Secao, ValorUsd } from "../comum"
import { LinkPedido, LinkProjeto, LinkRc } from "../Links"
import { Tabela } from "../tabela/Tabela"

const COR: Record<SituacaoAberto, string> = {
  "em aprovação": "bg-[var(--selo-info-fundo)] text-[var(--selo-info-texto)]",
  "não chegou nada": "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]",
  "chegou parte": "bg-[var(--selo-aviso-fundo)] text-[var(--selo-aviso-texto)]",
  "chegou tudo, falta faturar": "bg-muted text-foreground",
  aberto: "bg-muted text-foreground",
}

function colunas(usdBrl: number | undefined, comProjeto: boolean): ColunaTabela<PedidoAberto>[] {
  const v = (col: ColunaAberto) => (p: PedidoAberto) => chavePedidoAberto(p, col, usdBrl)
  const dinheiro = (id: ColunaAberto, titulo: string, campo: (p: PedidoAberto) => number | undefined, forte = false): ColunaTabela<PedidoAberto> => ({
    id, titulo, valor: v(id), direita: true, descPrimeiro: true, classe: forte ? "font-semibold" : undefined,
    exportar: p => usdParaExportar(p, campo, usdBrl),
    celula: p => <ValorUsd valor={campo(p)} moeda={p.moeda} usdBrl={usdBrl} />,
    total: l => <ValorUsd valor={totalUsd(l, campo, usdBrl)} moeda="USD" usdBrl={usdBrl} />,
  })
  return [
    {
      id: "pedido", titulo: "Pedido", valor: v("pedido"), busca: p => [p.pedido, ...p.rcs].join(" "), classe: "font-mono text-xs font-semibold whitespace-nowrap",
      celula: p => <><LinkPedido pedido={p.pedido} />
        {p.rcs.length > 0 && <span className="block font-normal text-muted-foreground">RC {p.rcs.map((rc, i) => <span key={rc}>{i > 0 && ", "}<LinkRc rc={rc} /></span>)}</span>}</>,
    },
    ...(comProjeto ? [{
      id: "projeto", titulo: "Projeto", valor: v("projeto"), filtro: true, agrupavel: true, classe: "max-w-44 truncate text-xs font-semibold",
      celula: (p: PedidoAberto) => p.projeto
        ? <span title={p.projeto.nome}><LinkProjeto id={p.projeto.id} sub="financeiro">{p.projeto.nome}</LinkProjeto></span>
        : (p.contrato ? `Contrato ${p.contrato}` : "-"),
    }] : []),
    {
      id: "fornecedor", titulo: "Fornecedor / descrição", valor: v("fornecedor"), filtro: true, agrupavel: true, classe: "max-w-72 text-xs",
      exportar: p => [p.fornecedor, p.descricao].filter(Boolean).join(" / "),
      busca: p => [p.fornecedor, p.descricao].filter(Boolean).join(" "),
      celula: p => <>{p.fornecedor ?? "-"}{p.descricao && <span className="block truncate text-muted-foreground" title={p.descricao}>{p.descricao}</span>}</>,
    },
    dinheiro("valor", "Valor", p => p.valor),
    dinheiro("recebido", "Chegou", p => p.recebido),
    {
      ...dinheiro("faturado", "Faturado", p => p.faturado),
      celula: p => p.faturado === undefined
        ? <span className="text-xs text-muted-foreground" title="a próxima coleta do SAP lê">não lido</span>
        : <ValorUsd valor={p.faturado} moeda={p.moeda} usdBrl={usdBrl} />,
    },
    dinheiro("aReceber", "Falta chegar", p => p.aReceber, true),
    {
      id: "situacao", titulo: "Situação", valor: v("situacao"), filtro: true, agrupavel: true, classe: "text-xs",
      celula: p => <span className={cn("rounded px-1.5 py-0.5 font-semibold whitespace-nowrap", COR[p.situacao])}>{p.situacao}</span>,
    },
    {
      id: "dias", titulo: "Dias", valor: v("dias"), direita: true, descPrimeiro: true,
      celula: p => <span title={p.data ? `pedido de ${data(p.data)}` : undefined}>{p.dias ?? "-"}</span>,
    },
  ]
}

/** projetoId: só os pedidos daquele projeto (bloco Financeiro do projeto). */
export function PedidosAbertos({ projetoId }: { projetoId?: string }) {
  const { projetos, sap } = useCentral(useShallow(s => ({ projetos: s.projetos, sap: s.snaps.sap })))
  // Projetos (padrão, o mais usado), Contratos ou Todos (10/12/2026); o projeto agora se escolhe no filtro da coluna
  const [tipo, setTipo] = useLembrado<"projetos" | "contratos" | "todos">("pedidos-abertos-tipo", "projetos")
  const usdBrl = sap?.cambio?.usdBrl
  const todos = useMemo(() => pedidosAbertos(projetos, sap, hojeISO()), [projetos, sap])
  const lista = useMemo(() => todos.filter(p => projetoId ? p.projeto?.id === projetoId
    : tipo === "projetos" ? !!p.projeto : tipo === "contratos" ? !p.projeto : true), [todos, projetoId, tipo])
  const cols = useMemo(() => colunas(usdBrl, !projetoId), [usdBrl, projetoId])
  // os números de cima somam o que a busca e os filtros da tabela deixam na tela
  const [naTela, setNaTela] = useState<PedidoAberto[] | null>(null)
  if (!sap) return null
  const kpis = naTela ?? lista
  const soma = (campo: (p: PedidoAberto) => number | undefined) => totalUsd(kpis, campo, usdBrl)
  const semFaturado = kpis.filter(p => p.faturado === undefined).length
  const alternarTipo = !projetoId && (
    <span className="inline-flex overflow-hidden rounded border text-xs" role="group" aria-label="Projetos ou contratos">
      {(["projetos", "contratos", "todos"] as const).map(t => (
        <button key={t} type="button" onClick={() => setTipo(t)} aria-pressed={tipo === t}
          className={cn("px-2 py-0.5 capitalize", tipo === t ? "bg-[var(--marca-verde-escuro)] font-semibold text-white" : "bg-background text-foreground")}>{t}</button>
      ))}
    </span>
  )
  return (
    <div className="space-y-4">
      {!projetoId && (
        <div className="cp-cascata grid gap-3 sm:grid-cols-3">
          <Kpi rotulo="Pedidos abertos" valor={kpis.length} formato="numero" />
          <Kpi rotulo="Falta chegar" valor={soma(p => p.aReceber)} formato="usd" detalhe="valor dos pedidos menos o que já entrou (MIGO)" />
          {semFaturado === kpis.length
            // sem nenhum faturado lido, "US$ 0" parecia tudo faturado: até a leitura mostra o que já chegou
            ? <Kpi rotulo="Já chegou" valor={soma(p => p.recebido)} formato="usd" detalhe="o falta faturar aparece depois da próxima leitura do SAP" />
            : <Kpi rotulo="Falta faturar" valor={soma(p => p.aFaturar)} formato="usd"
                detalhe={`valor dos pedidos menos as faturas lançadas${semFaturado ? `; ${semFaturado} pedido(s) sem o faturado lido ainda` : ""}`} />}
        </div>
      )}
      <Secao titulo={`Pedidos abertos (${kpis.length})`} acao={
        <span className="text-xs text-muted-foreground">faturado = fatura lançada no SAP (o pagamento fica na FBL1N, sem acesso)</span>
      }>
        <Tabela id={projetoId ? "pedidos-abertos-projeto" : "pedidos-abertos"} nome="Pedidos abertos" linhas={lista} colunas={cols}
          chave={p => p.pedido} ordemPadrao={projetoId ? undefined : { col: "projeto", desc: false }}
          extras={alternarTipo || undefined} vazio="Nenhum pedido aberto." aoFiltrar={setNaTela} />
      </Secao>
    </div>
  )
}
