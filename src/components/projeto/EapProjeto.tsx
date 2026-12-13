// EAP do projeto no Resumo (04/12/2026): os pacotes do cronograma ligado, com o que falta em cada um.
// Desde 13/12/2026 na tabela padrão (busca, filtro por situação, agrupar, Excel).

import { useMemo } from "react"
import { ROTULO_PACOTE, situacaoDoPacote, type PacoteEap } from "@/lib/eap"
import { data } from "@/lib/format"
import type { ColunaTabela } from "@/lib/tabela"
import { cn } from "@/lib/utils"
import { Secao } from "../comum"
import { Tabela } from "../tabela/Tabela"

const COR = { concluido: "text-[var(--marca-verde-escuro)]", atrasado: "font-bold text-[var(--selo-perigo-texto)]", andamento: "text-[var(--selo-aviso-texto)]", "a-iniciar": "text-muted-foreground" } as const

export function EapProjeto({ pacotes, hoje }: { pacotes: PacoteEap[]; hoje: string }) {
  // a EAP não tem código: o nome pode repetir em pacotes diferentes, então a chave é a posição no cronograma
  const posicao = useMemo(() => new Map(pacotes.map((p, i) => [p, i])), [pacotes])
  const cols = useMemo<ColunaTabela<PacoteEap>[]>(() => {
    const situacao = (p: PacoteEap) => ROTULO_PACOTE[situacaoDoPacote(p, hoje)]
    return [
      {
        id: "pacote", titulo: "Pacote", valor: p => p.nome,
        celula: p => <span className={cn("block", p.nivel === 1 ? "font-bold" : "pl-5")}>{p.nome}</span>,
      },
      {
        id: "situacao", titulo: "Situação", valor: situacao, filtro: true, agrupavel: true, classe: "whitespace-nowrap text-xs",
        celula: p => <span className={COR[situacaoDoPacote(p, hoje)]}>{situacao(p)}</span>,
      },
      { id: "concluido", titulo: "Concluído", valor: p => Math.round(p.realizado), direita: true, descPrimeiro: true, celula: p => `${Math.round(p.realizado)}%` },
      { id: "baseline", titulo: "Término previsto", valor: p => p.baseline ?? null, direita: true, descPrimeiro: true, classe: "whitespace-nowrap", celula: p => (p.baseline ? data(p.baseline) : "-") },
      { id: "termino", titulo: "Término atual", valor: p => p.termino ?? null, direita: true, descPrimeiro: true, classe: "whitespace-nowrap", celula: p => (p.termino ? data(p.termino) : "-") },
    ]
  }, [hoje])
  if (!pacotes.length) return null
  return (
    <div id="eap">
      <Secao titulo="EAP (pacotes do cronograma)">
        {/* sem ordemPadrao: a lista vem na ordem do cronograma (pacote e subpacotes juntos) */}
        <Tabela id="eap-projeto" nome="EAP do projeto" linhas={pacotes} colunas={cols} chave={p => String(posicao.get(p))} />
      </Secao>
    </div>
  )
}
