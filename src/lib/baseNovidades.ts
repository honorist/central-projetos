// Base do sino de novidades: para cada sistema, o snapshot que serve de comparação. Fora do componente para teste.
import * as api from "./api"
import type { Snapshots } from "./tipos"

export const FONTES_NOVIDADES = ["zeev", "sap", "greendocs", "engv10"] as const
export type FonteNovidade = (typeof FONTES_NOVIDADES)[number]
export type Vistas = Partial<Record<FonteNovidade, string>>

/** Espera que termina antes quando a tela cancela a busca. */
const esperar = (ms: number, signal?: AbortSignal) => new Promise<void>(ok => {
  if (!ms || signal?.aborted) return ok()
  const t = setTimeout(ok, ms)
  signal?.addEventListener("abort", () => { clearTimeout(t); ok() }, { once: true })
})

/**
 * O snapshot da data já vista; sem nenhuma vista, a coleta anterior. O `signal` (do queryFn) cancela as
 * buscas quando a pessoa sai: cancelada, para no meio e não busca o resto.
 */
export async function lerBaseNovidades(snaps: Snapshots, vistas: Vistas, signal?: AbortSignal, espera = 3000): Promise<Partial<Snapshots>> {
  // espera a Central assentar: a base sai do disco e não pode atrasar a primeira tela
  await esperar(espera, signal)
  const out: Partial<Snapshots> = {}
  for (const f of FONTES_NOVIDADES) {
    signal?.throwIfAborted()
    const atual = snaps[f]?.data
    if (!atual) continue
    if (vistas[f] === atual) { (out as Record<FonteNovidade, unknown>)[f] = snaps[f]; continue }
    const d = vistas[f] ?? (await api.historico(f, signal).catch(() => [])).filter(x => x < atual).at(-1)
    signal?.throwIfAborted()
    if (d) (out as Record<FonteNovidade, unknown>)[f] = await api.snapshot(f, d, signal).catch(() => null)
  }
  signal?.throwIfAborted()
  return out
}
