// Andamento das coletas disparadas pelos botões: uma consulta periódica
// compartilhada (rápida enquanto algo roda ou espera na fila) e aviso quando
// cada uma termina.

import { useEffect, useState } from "react"
import { toast } from "sonner"
import * as api from "@/lib/api"
import { useCentral } from "@/store/useCentral"

/** Sistemas na ordem do painel (os mesmos coletores do servidor). */
export const SISTEMAS = ["sap", "zeev", "greendocs", "alocados", "engv10", "outlook", "rainbow", "demandas", "cronogramas"] as const

let ultimo: Record<string, api.Execucao> = {}
const ouvintes = new Set<(e: Record<string, api.Execucao>) => void>()
let timer: ReturnType<typeof setTimeout> | null = null

// "ponte": na nuvem, pedido esperando a Central do PC (ou já rodando lá)
const ativa = (e?: api.Execucao) => e?.estado === "rodando" || e?.estado === "fila" || e?.estado === "ponte"

async function consultar() {
  timer = null
  try {
    const antes = ultimo
    ultimo = await api.execucoes()
    ouvintes.forEach(f => f(ultimo))
    for (const [k, e] of Object.entries(ultimo)) {
      if (ativa(antes[k]) && !ativa(e) && e.estado !== "parado") {
        if (e.estado === "ok") toast.success(`${e.rotulo}: concluída${antes[k]?.estado === "ponte" ? " no PC" : ""}`)
        else if (e.estado === "erro" && antes[k]?.estado === "ponte") toast.error(`${e.rotulo}: ${e.motivo ?? "falhou no PC"}`)
        else if (e.estado === "interrompido") toast.info(`${e.rotulo}: interrompida; ficou o dado anterior`)
        else if (e.estado === "pulado") toast.warning(`${e.rotulo}: pulada neste PC${e.motivo ? ` (${e.motivo.split(":")[0]})` : ""}; ficou o dado anterior`)
        else toast.error(`${e.rotulo}: falhou. Veja o log em Configurar.`)
        useCentral.getState().verificarMudancas()
      }
    }
  } catch {
    /* servidor fora: o cabeçalho já avisa */
  }
  // rodando aqui ou chamando o PC (ele tem 60 s para pegar): a cada 3 s; coletando no PC (leva minutos): a cada 15 s
  const valores = Object.values(ultimo)
  const rapido = valores.some(e => e.estado === "rodando" || e.estado === "fila" || (e.estado === "ponte" && e.ponte?.situacao === "pendente"))
  timer = setTimeout(consultar, rapido ? 3000 : valores.some(ativa) ? 15000 : 30000)
}

export function reconsultar() {
  if (timer) clearTimeout(timer)
  consultar()
}

export function useExecucoes() {
  const [e, setE] = useState(ultimo)
  useEffect(() => {
    ouvintes.add(setE)
    if (!timer) consultar()
    return () => { ouvintes.delete(setE) }
  }, [])
  return e
}

export async function dispararAtualizacao(tarefa: string) {
  try {
    const ex = await api.dispararColeta(tarefa)
    if (tarefa === "tudo") toast.info("Atualizando todos os sistemas ao mesmo tempo; cada um aparece assim que terminar")
    else if (ex.estado === "fila") toast.info(`${ex.rotulo}: na fila (${ex.posicao}º), começa quando a atual terminar`)
    else if (ex.estado === "ponte") toast.info(`${ex.rotulo}: chamando o PC; se ele estiver ligado, começa em segundos`)
    reconsultar()
  } catch (err) {
    toast.error((err as Error).message)
  }
}

/** Para a coleta que está rodando ("tudo" = todas e as filas); o snapshot anterior fica. */
export async function interromperAtualizacao(tarefa: string) {
  try {
    await api.interromperColeta(tarefa)
    reconsultar()
  } catch (err) {
    toast.error((err as Error).message)
  }
}

export async function cancelarFila(tarefa: string) {
  try {
    await api.tirarDaFila(tarefa)
    reconsultar()
  } catch (err) {
    toast.error((err as Error).message)
  }
}
