import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { vincularDemanda, vinculosDemandas } from "./api"
import type { VinculosDemandas } from "./demandas"

/** Vínculos demanda do sistema de demandas -> projeto da Central (lidos uma vez; gravar atualiza na hora). */
export function useVinculosDemandas() {
  const [vinculos, setVinculos] = useState<VinculosDemandas>({})
  useEffect(() => { vinculosDemandas().then(setVinculos).catch(() => {}) }, [])
  const vincular = useCallback(async (demandaId: number, projetoId: string) => {
    try { setVinculos(await vincularDemanda(demandaId, projetoId)) } catch (e) { toast.error(`Não gravou o vínculo: ${(e as Error).message}`) }
  }, [])
  return { vinculos, vincular }
}
