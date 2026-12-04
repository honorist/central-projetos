// EAP do projeto no Resumo (04/12/2026): os pacotes do cronograma ligado, com o que falta em cada um.

import { ROTULO_PACOTE, situacaoDoPacote, type PacoteEap } from "@/lib/eap"
import { data } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Secao } from "../comum"

const COR = { concluido: "text-[var(--marca-verde-escuro)]", atrasado: "font-bold text-[var(--selo-perigo-texto)]", andamento: "text-[var(--selo-aviso-texto)]", "a-iniciar": "text-muted-foreground" } as const

export function EapProjeto({ pacotes, hoje }: { pacotes: PacoteEap[]; hoje: string }) {
  if (!pacotes.length) return null
  return (
    <div id="eap">
      <Secao titulo="EAP (pacotes do cronograma)">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="py-1">Pacote</th><th>Situação</th><th className="text-right">Concluído</th><th className="text-right">Término previsto</th><th className="text-right">Término atual</th></tr></thead>
            <tbody>
              {pacotes.map((p, i) => {
                const s = situacaoDoPacote(p, hoje)
                return (
                  <tr key={`${i}-${p.nome}`} className="border-t">
                    <td className={cn("py-1.5 pr-3", p.nivel === 1 ? "font-bold" : "pl-5")}>{p.nome}</td>
                    <td className={cn("whitespace-nowrap pr-3 text-xs", COR[s])}>{ROTULO_PACOTE[s]}</td>
                    <td className="text-right tabular-nums">{Math.round(p.realizado)}%</td>
                    <td className="whitespace-nowrap text-right tabular-nums">{p.baseline ? data(p.baseline) : "-"}</td>
                    <td className="whitespace-nowrap text-right tabular-nums">{p.termino ? data(p.termino) : "-"}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Secao>
    </div>
  )
}
