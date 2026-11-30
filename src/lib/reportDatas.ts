// Report mensal sem efeito colateral (29/11/2026): abrir a tela não grava mais início e fim do projeto pela
// linha de base do cronograma; mostra a diferença e o usuário confirma. E o mês escolhido não fica velho:
// escolhido num mês anterior ao atual, volta para o mês anterior ao de hoje.

import type { Projeto } from "./tipos"
import { mesAnterior } from "./reportMensal"

type Dif = { atual?: string; cronograma: string }

/** O que o cronograma diz e o projeto não tem (ou tem diferente); null se nada a propor. */
export function datasDivergentes(p: Pick<Projeto, "inicio" | "fim">, d: { inicio?: string; fim?: string }): { inicio?: Dif; fim?: Dif } | null {
  const out: { inicio?: Dif; fim?: Dif } = {}
  if (d.inicio && d.inicio !== p.inicio) out.inicio = { atual: p.inicio, cronograma: d.inicio }
  if (d.fim && d.fim !== p.fim) out.fim = { atual: p.fim, cronograma: d.fim }
  return out.inicio || out.fim ? out : null
}

/** Mês do report: o escolhido, se foi escolhido neste mês; senão (ou formato antigo, só a string) o mês anterior ao de hoje. */
export function mesDoReport(lembrado: { mes: string; em: string } | string | undefined, hoje: string): string {
  if (!lembrado || typeof lembrado === "string") return mesAnterior(hoje)
  return lembrado.em.slice(0, 7) === hoje.slice(0, 7) ? lembrado.mes : mesAnterior(hoje)
}
