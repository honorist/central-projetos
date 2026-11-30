// Aba Notas como "Combinados e decisões" (29/11/2026): as decisões e riscos ficam na nota; os combinados viram
// tarefas do projeto (origem "ata", ligadas à nota), e por isso entram no Hoje e no Cobrar.
// Regras do usuário: combinado dele mesmo não tem responsável; sem prazo no texto, fica sem prazo.

import type { Organizacao } from "./api"
import { EU } from "./rede"
import type { Nota, Tarefa } from "./tipos"

const chave = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim()
const ehEu = (quem: string) => /^eu$/i.test(quem.trim()) || EU.test(quem)

type TarefaNova = Omit<Tarefa, "id" | "criadoEm" | "atualizadoEm">

/** As tarefas que o Gravar cria; não repete combinado que já virou tarefa da mesma nota (Organizar de novo). */
export function tarefasNovas(org: Organizacao, { projetoId, notaId, existentes }: { projetoId: string; notaId: string; existentes: Tarefa[] }): TarefaNova[] {
  const ja = new Set(existentes.filter(t => t.notaId === notaId).map(t => chave(t.titulo)))
  const out: TarefaNova[] = []
  for (const c of org.combinados) {
    const titulo = c.texto.trim()
    if (!titulo || ja.has(chave(titulo))) continue
    ja.add(chave(titulo))
    out.push({
      titulo, projetoId, notaId, origem: "ata", status: "A fazer",
      ...(c.quem && !ehEu(c.quem) ? { responsavel: c.quem.trim() } : {}),
      ...(c.prazo ? { prazo: c.prazo } : {}),
    })
  }
  return out
}

/** Decisões das notas do projeto, a mais recente primeiro, com a nota de onde vieram. */
export function decisoesDoProjeto(notas: Nota[], projetoId: string) {
  return notas.filter(n => n.projetoId === projetoId)
    .flatMap(n => (n.decisoes ?? []).map(texto => ({ texto, data: n.data, notaId: n.id, titulo: n.titulo })))
    .sort((a, b) => b.data.localeCompare(a.data))
}

export function riscosDoProjeto(notas: Nota[], projetoId: string) {
  return notas.filter(n => n.projetoId === projetoId)
    .flatMap(n => (n.riscos ?? []).map(texto => ({ texto, data: n.data, notaId: n.id })))
    .sort((a, b) => b.data.localeCompare(a.data))
}

/** Combinados do projeto: abertos com prazo (o mais cedo antes), abertos sem prazo, depois os feitos. */
export function combinadosDoProjeto(tarefas: Tarefa[], projetoId: string): Tarefa[] {
  const grupo = (t: Tarefa) => (t.status === "Feito" ? 2 : t.prazo ? 0 : 1)
  return tarefas.filter(t => t.projetoId === projetoId && t.origem === "ata" && !t.descartada)
    .sort((a, b) => grupo(a) - grupo(b) || (a.prazo ?? "").localeCompare(b.prazo ?? "") || a.titulo.localeCompare(b.titulo, "pt-BR"))
}

/** soma as listas sem repetir (sem diferença de maiúsculas e espaços) */
export function unir(a: string[] = [], b: string[] = []) {
  const k = (s: string) => s.toLowerCase().trim()
  const vistos = new Set(a.map(k))
  const out = [...a]
  for (const x of b) if (!vistos.has(k(x))) { vistos.add(k(x)); out.push(x) }
  return out
}

/**
 * Revisão final (29/11/2026): o Gravar de um registro original parte da versão ATUAL da nota (o usuário pode ter
 * editado enquanto a IA respondia), não da cópia guardada no clique; se a nota sumiu, usa a cópia.
 */
export function mesclarNaNota(notasAtuais: Nota[], guardada: Nota, o: Organizacao, agora: string): Nota {
  const atual = notasAtuais.find(n => n.id === guardada.id) ?? guardada
  return { ...atual, decisoes: unir(atual.decisoes, o.decisoes), riscos: unir(atual.riscos, o.riscos), organizadaEm: agora }
}

/** Um Organizar por vez: com um rodando, nenhum outro começa (o segundo resultado apagava a revisão do primeiro). */
export const podeOrganizar = (organizando: string | null) => organizando === null
