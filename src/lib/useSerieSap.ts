// A série do SAP (um ponto por coleta) é a mesma para toda a Central: uma leitura por coleta, compartilhada
// entre a página do projeto, a aba Contratos e a Hoje (antes cada visita fazia GET /api/series/sap de novo).

import { useEffect, useState } from "react"
import * as api from "./api"
import type { DiaSap } from "./tipos"

let serieCache: { chave: string; dados: DiaSap[] } | null = null
/** a mesma lista vazia sempre: um array novo a cada render derrubava os useMemo de quem usa a série (revisão 29/11) */
const VAZIO: DiaSap[] = []

/** chave: o coletadoEm do SAP (muda quando há coleta nova e a série é relida). */
export function useSerieSap(chave: string): { dados: DiaSap[]; erro?: string } {
  const [estado, setEstado] = useState<{ chave: string; dados: DiaSap[]; erro?: string }>({ chave: "", dados: VAZIO })
  useEffect(() => {
    if (!chave || serieCache?.chave === chave) return
    let vivo = true
    api.serieSap()
      .then(s => { serieCache = { chave, dados: s }; if (vivo) setEstado({ chave, dados: s }) })
      .catch(e => { if (vivo) setEstado({ chave, dados: [], erro: (e as Error).message }) })
    return () => { vivo = false }
  }, [chave])
  if (serieCache?.chave === chave) return { dados: serieCache.dados }
  return estado.chave === chave ? estado : { dados: VAZIO }
}
