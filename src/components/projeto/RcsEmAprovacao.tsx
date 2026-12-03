// RCs em aprovação no Resumo (03/12/2026): RCs do SAP ainda em liberação e RC-CAPEX abertas no Zeev,
// com a etapa, com quem está e há quantos dias (vermelho a partir de 30).

import type { RcEmAprovacao } from "@/lib/atencaoProjeto"
import { LIMITES_SAUDE } from "@/lib/saudeProjeto"
import { cn } from "@/lib/utils"
import { ir } from "@/lib/rota"
import { ListaLinks } from "../Links"
import { Secao, ValorUsd, Vazio } from "../comum"

export function RcsEmAprovacao({ rcs, usdBrl }: { rcs: RcEmAprovacao[]; usdBrl?: number }) {
  return (
    <Secao titulo={`RCs em aprovação (${rcs.length})`}>
      {!rcs.length ? <Vazio>Nenhuma RC em aprovação.</Vazio> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted-foreground">
              <tr><th className="py-1">Número</th><th>Descrição</th><th className="text-right">Valor</th><th>Etapa</th><th className="text-right">Dias</th></tr>
            </thead>
            <tbody className="cp-cascata">
              {rcs.map(r => (
                <tr key={`${r.origem}-${r.numero}`} className="border-t align-top">
                  <td className="whitespace-nowrap py-1.5 pr-2 font-mono text-xs">
                    {r.origem === "SAP" ? <ListaLinks tipo="rc" numeros={[r.numero]} />
                      : <button type="button" className="hover:text-primary hover:underline" onClick={() => ir(`/zeev/${r.numero}`)}>#{r.numero}</button>}
                    <span className="ml-1 rounded bg-muted px-1 font-sans text-2xs text-muted-foreground">{r.origem}</span>
                  </td>
                  <td className="max-w-56 truncate pr-2" title={r.descricao}>{r.descricao || "-"}</td>
                  <td className="whitespace-nowrap pr-2 text-right tabular-nums">{r.valorUsd !== undefined || r.valorBrl !== undefined ? <ValorUsd usd={r.valorUsd} brl={r.valorBrl} usdBrl={usdBrl} /> : "-"}</td>
                  <td className="pr-2 text-xs">{r.etapa || "-"}{r.comQuem && <span className="text-muted-foreground"> · {r.comQuem}</span>}</td>
                  <td className={cn("text-right tabular-nums", (r.dias ?? 0) >= LIMITES_SAUDE.diasRcAberta && "font-bold text-[var(--selo-perigo-texto)]")}>{r.dias ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Secao>
  )
}
