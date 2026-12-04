// Notas de versão no navegador (04/12/2026): a lista de versoes.json e quais a pessoa ainda não abriu.
import { useLembrado } from "@/lib/lembrar"
import { notasNaoVistas, type NotaVersao } from "@/lib/notasVersao"
import listaBruta from "../../versoes.json"

export const NOTAS = listaBruta as NotaVersao[]
/** Versão desta compilação por inteiro ("0.1.0"); nos testes o vite não define nada e vale a nota mais nova. */
const ATUAL = typeof __VERSAO__ === "string" ? __VERSAO__ : NOTAS[0]?.versao ?? ""

/**
 * Versões com nota que a pessoa ainda não abriu neste navegador, e como marcar todas como vistas.
 * Um estado só, de quem chama (o menu): o ponto some na hora em que a janela fecha.
 */
export function useNotasDeVersao(): { novas: string[]; marcarVistas: () => void } {
  const [vista, setVista] = useLembrado<string>("versao-vista", "")
  return {
    novas: notasNaoVistas(NOTAS, vista || undefined).map(n => n.versao),
    marcarVistas: () => { if (ATUAL && vista !== ATUAL) setVista(ATUAL) },
  }
}
