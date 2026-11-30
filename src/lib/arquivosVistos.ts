// Última visita à aba Arquivos de cada projeto (guardada no navegador): o que mudou depois dela é "novo".
// A marca é gravada ao SAIR da aba, para os "novos" continuarem marcados enquanto a aba está aberta.

import { useEffect, useState } from "react"
import { novidadesProjeto } from "@/lib/api"

const CHAVE = (projetoId: string) => `central:arquivos-visto:${projetoId}`

export function ultimaVisita(projetoId: string): string | null {
  try { return localStorage.getItem(CHAVE(projetoId)) } catch { return null }
}

export function marcarVisita(projetoId: string, quando = new Date().toISOString()) {
  try { localStorage.setItem(CHAVE(projetoId), quando) } catch { /* navegador sem armazenamento: só não marca */ }
}

/**
 * Quantos arquivos do projeto mudaram desde a última visita à aba Arquivos (para o número no nome da aba).
 * Relido quando a aba muda: ao sair da aba Arquivos a visita é marcada e o número zera. Sem visita ainda: 0.
 */
export function useNovidadesArquivos(projetoId: string, pasta: string | undefined, aba: string): number {
  const [r, setR] = useState<{ chave: string; novos: number } | null>(null)
  const chave = `${projetoId}|${pasta ?? ""}|${aba}`
  useEffect(() => {
    const visto = ultimaVisita(projetoId)
    if (!pasta || !visto || aba === "Arquivos") return
    let vivo = true
    novidadesProjeto(projetoId, visto).then(x => { if (vivo) setR({ chave, novos: x.novos }) }).catch(() => {})
    return () => { vivo = false }
  }, [projetoId, pasta, aba, chave])
  return r?.chave === chave ? r.novos : 0
}
