// Leitura do cronograma (.mpp) ligado a um projeto, pelo servidor (que só abre o arquivo ligado).

import * as api from "./api"
import type { ResumoCronograma } from "./tipos"

const espera = (ms: number) => new Promise(r => setTimeout(r, ms))

/**
 * Resumo do cronograma ligado ao projeto. Logo depois de escolher, a gravação do projeto pode ainda
 * não ter chegado ao servidor (ele responde "sem cronograma" ou o arquivo antigo): tenta de novo.
 */
export async function lerCronogramaLigado(id: string, arquivo: string, vivo: () => boolean = () => true): Promise<ResumoCronograma> {
  for (let tentativa = 1; ; tentativa++) {
    try {
      const r = await api.cronogramaDoProjeto(id)
      if (r.arquivo === arquivo || tentativa >= 5 || !vivo()) return r
    } catch (e) {
      if (!/sem cronograma ligado/i.test((e as Error).message) || tentativa >= 5 || !vivo()) throw e
    }
    await espera(1500)
  }
}
