// RCs em aprovação no Resumo (03/12/2026): RCs do SAP ainda em liberação e RC-CAPEX abertas no Zeev,
// com a etapa, com quem está e há quantos dias (vermelho a partir de 30). Na tabela padrão desde 13/12/2026.

import { useMemo } from "react"
import type { RcEmAprovacao } from "@/lib/atencaoProjeto"
import { LIMITES_SAUDE } from "@/lib/saudeProjeto"
import type { ColunaTabela } from "@/lib/tabela"
import { cn } from "@/lib/utils"
import { ir } from "@/lib/rota"
import { ListaLinks } from "../Links"
import { Secao, ValorUsd } from "../comum"
import { Tabela } from "../tabela/Tabela"

/** Valor em US$ da linha: o do SAP/Zeev em dólar ou o R$ pela PTAX do dia; sem nenhum dos dois, vazio. */
const usdDe = (r: RcEmAprovacao, usdBrl?: number) =>
  r.valorUsd ?? (r.valorBrl !== undefined && usdBrl && usdBrl > 0 ? r.valorBrl / usdBrl : null)

function colunas(usdBrl?: number): ColunaTabela<RcEmAprovacao>[] {
  return [
    {
      id: "numero", titulo: "Número", valor: r => r.numero, busca: r => `${r.numero} ${r.origem}`, classe: "whitespace-nowrap pr-2 font-mono text-xs",
      celula: r => (
        <>
          {r.origem === "SAP" ? <ListaLinks tipo="rc" numeros={[r.numero]} />
            : <button type="button" className="hover:text-primary hover:underline" onClick={() => ir(`/zeev/${r.numero}`)}>#{r.numero}</button>}
          <span className="ml-1 rounded bg-muted px-1 font-sans text-2xs text-muted-foreground">{r.origem}</span>
        </>
      ),
    },
    { id: "descricao", titulo: "Descrição", valor: r => r.descricao || null, classe: "max-w-56 truncate pr-2", celula: r => <span title={r.descricao}>{r.descricao || "-"}</span> },
    {
      id: "valor", titulo: "Valor", valor: r => usdDe(r, usdBrl), direita: true, descPrimeiro: true, classe: "pr-2",
      celula: r => (r.valorUsd !== undefined || r.valorBrl !== undefined ? <ValorUsd usd={r.valorUsd} brl={r.valorBrl} usdBrl={usdBrl} /> : "-"),
      total: l => <ValorUsd usd={l.reduce((s, r) => s + (usdDe(r, usdBrl) ?? 0), 0)} usdBrl={usdBrl} />,
    },
    {
      id: "etapa", titulo: "Etapa", valor: r => r.etapa || null, busca: r => [r.etapa, r.comQuem].filter(Boolean).join(" "), filtro: true, agrupavel: true, classe: "pr-2 text-xs",
      celula: r => <>{r.etapa || "-"}{r.comQuem && <span className="text-muted-foreground"> · {r.comQuem}</span>}</>,
    },
    {
      id: "dias", titulo: "Dias", valor: r => r.dias ?? null, direita: true, descPrimeiro: true,
      celula: r => <span className={cn((r.dias ?? 0) >= LIMITES_SAUDE.diasRcAberta && "font-bold text-[var(--selo-perigo-texto)]")}>{r.dias ?? "-"}</span>,
    },
  ]
}

export function RcsEmAprovacao({ rcs, usdBrl }: { rcs: RcEmAprovacao[]; usdBrl?: number }) {
  const cols = useMemo(() => colunas(usdBrl), [usdBrl])
  return (
    <Secao titulo={`RCs em aprovação (${rcs.length})`}>
      <Tabela id="rcs-em-aprovacao" nome="RCs em aprovação" linhas={rcs} colunas={cols} chave={r => `${r.origem}-${r.numero}`} vazio="Nenhuma RC em aprovação." />
    </Secao>
  )
}
