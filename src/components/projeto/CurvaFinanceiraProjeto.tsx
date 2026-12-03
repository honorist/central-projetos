// Curva financeira do projeto no Resumo (03/12/2026): orçamento x realizado x compromissado a cada coleta do
// SAP, com a previsão de quando o saldo acaba (a mesma curva dos contratos).

import { useMemo } from "react"
import { useCentral } from "@/store/useCentral"
import { useSerieSap } from "@/lib/useSerieSap"
import { curvaDoProjeto } from "@/lib/sap-serie"
import type { Projeto } from "@/lib/tipos"
import { CurvaContrato } from "../financeiro/CurvaContrato"
import { Secao } from "../comum"

export function CurvaFinanceiraProjeto({ p, moeda, usdBrl }: { p: Projeto; moeda?: string; usdBrl?: number }) {
  const { dados: serie, erro } = useSerieSap(useCentral(s => s.snaps.sap?.coletadoEm) ?? "")
  const curva = useMemo(() => curvaDoProjeto(serie, p), [serie, p])
  return (
    <Secao titulo="Curva financeira">
      {!p.pep ? <p className="text-sm text-muted-foreground">Cadastre o PEP para ligar o SAP.</p>
        : erro ? <p className="text-sm text-muted-foreground">Não deu para ler a série do SAP: {erro}</p>
        : <CurvaContrato curva={curva} moeda={moeda} usdBrl={usdBrl} />}
    </Secao>
  )
}
