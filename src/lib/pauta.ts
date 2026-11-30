// Compromisso da agenda vira ata (29/11/2026): o projeto que o assunto cita (a mesma regra de
// compromissosDoProjeto) e a pauta já com as pendências dele (RC, Zeev, GreenDocs) e as tarefas abertas.

import type { Acao } from "./acoesHoje"
import type { Compromisso, Projeto, Tarefa } from "./tipos"
import { data } from "./format"
import { projetoAtivo } from "./projetoAtivo"
import { textoCitaProjeto } from "./vinculos"

/** O projeto ativo que o assunto cita; nenhum ou mais de um: null (a tela pede para escolher). */
export function projetoDoCompromisso(c: Pick<Compromisso, "assunto">, projetos: Projeto[]): Projeto | null {
  const achados = projetos.filter(projetoAtivo).filter(p => textoCitaProjeto(c.assunto, p))
  return achados.length === 1 ? achados[0] : null
}

/** Pauta em lista simples: pendências do projeto (mais paradas primeiro) e tarefas abertas dele (prazo mais cedo primeiro). */
export function pautaDoProjeto(p: Projeto, acoes: Acao[], tarefas: Tarefa[]): string {
  const pend = acoes.filter(a => a.projeto === p.nome && a.tipo !== "todo").sort((a, b) => (b.dias ?? -1) - (a.dias ?? -1))
    .map(a => `- ${[a.codigo, a.titulo].filter(Boolean).join(" ")}: ${a.situacao}${a.com ? `, com ${a.com}` : ""}${a.dias !== undefined ? `, há ${a.dias} ${a.dias === 1 ? "dia" : "dias"}` : ""}`)
  const tars = tarefas.filter(t => t.projetoId === p.id && t.status !== "Feito" && !t.descartada)
    .sort((a, b) => (a.prazo ?? "9999").localeCompare(b.prazo ?? "9999"))
    .map(t => `- Tarefa: ${t.titulo}${t.prazo ? ` (prazo ${data(t.prazo)})` : ""}`)
  const linhas = [...pend, ...tars]
  return linhas.length ? linhas.join("\n") : "Sem pendências registradas na Central."
}
