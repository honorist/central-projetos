// EAP do projeto (04/12/2026): os pacotes vêm do cronograma do MS Project ligado ao projeto (tarefas de nível 1
// e 2, lidas em scripts/cronograma-ler.mjs). Nada é digitado. Só as contas.

export interface PacoteEap { nome: string; nivel: number; /** % concluído */ realizado: number; termino?: string; /** término na linha de base */ baseline?: string }
export type SituacaoPacote = "concluido" | "atrasado" | "andamento" | "a-iniciar"
export const ROTULO_PACOTE: Record<SituacaoPacote, string> = { concluido: "concluído", atrasado: "atrasado", andamento: "em andamento", "a-iniciar": "a iniciar" }

/** Atrasado = não terminou e o término da linha de base (ou o atual, sem linha de base) já passou. */
export function situacaoDoPacote(p: PacoteEap, hoje: string): SituacaoPacote {
  if (p.realizado >= 100) return "concluido"
  const fim = p.baseline ?? p.termino
  if (fim && fim < hoje.slice(0, 10)) return "atrasado"
  return p.realizado > 0 ? "andamento" : "a-iniciar"
}

/** A linha "EAP" do Resumo: conta os pacotes de nível 1. */
export function frenteEap(pacotes: PacoteEap[] | undefined, hoje: string): { tom: "ok" | "aviso" | "perigo" | "vazio"; texto: string } {
  if (!pacotes) return { tom: "vazio", texto: "Ligue o cronograma do projeto para ver a EAP" }
  const n1 = pacotes.filter(p => p.nivel === 1)
  if (!n1.length) return { tom: "vazio", texto: "O cronograma não tem pacotes (tarefas de nível 1)" }
  const de = (s: SituacaoPacote) => n1.filter(p => situacaoDoPacote(p, hoje) === s)
  const atrasados = pacotes.filter(p => situacaoDoPacote(p, hoje) === "atrasado"), feitos = de("concluido").length
  const parte = (n: number, t: string) => n > 0 && `${n} ${t}`
  return {
    tom: atrasados.length ? "perigo" : feitos === n1.length ? "ok" : "aviso",
    texto: [`${feitos} de ${n1.length} pacotes concluídos`, atrasados.length > 0 && `${atrasados.length} atrasado(s): ${atrasados.slice(0, 3).map(p => p.nome).join(", ")}${atrasados.length > 3 ? "..." : ""}`, parte(de("andamento").length, "em andamento"), parte(de("a-iniciar").length, "a iniciar")].filter(Boolean).join(" · "),
  }
}
