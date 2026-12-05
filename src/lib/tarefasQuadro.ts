// Lista e quadro de tarefas (05/12/2026): as regras de agrupar, filtrar e avançar a situação, sem React.
// O desenho segue o app de tarefas que o usuário já usava: grupos por prazo que recolhem, quadro com
// "próximo passo" no cartão e subtarefas. Aqui o grupo que lá era categoria é o projeto.

import type { StatusTarefa, Subtarefa, Tarefa } from "./tipos"

export type ModoGrupo = "prazo" | "projeto"
export interface GrupoTarefas { id: string; rotulo: string; tarefas: Tarefa[] }
export interface FiltroTarefas { busca?: string; projetoId?: string; prioridade?: string; responsavel?: string; verFeitas?: boolean }

const ORDEM_PRIORIDADE: Record<string, number> = { Alta: 0, Média: 1, Baixa: 2 }
const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
const dias = (de: string, ate: string) => Math.round((Date.parse(ate.slice(0, 10) + "T00:00:00Z") - Date.parse(de.slice(0, 10) + "T00:00:00Z")) / 86400000)

/** Feitas por último; depois prazo mais próximo, prioridade mais alta e título. */
export function ordenarTarefas(a: Tarefa, b: Tarefa): number {
  if ((a.status === "Feito") !== (b.status === "Feito")) return a.status === "Feito" ? 1 : -1
  const pa = a.prazo ?? "9999", pb = b.prazo ?? "9999"
  if (pa !== pb) return pa < pb ? -1 : 1
  const d = (ORDEM_PRIORIDADE[a.prioridade ?? ""] ?? 3) - (ORDEM_PRIORIDADE[b.prioridade ?? ""] ?? 3)
  return d || a.titulo.localeCompare(b.titulo, "pt-BR")
}

const FAIXAS = [
  ["atrasadas", "Atrasadas"], ["hoje", "Hoje"], ["3dias", "Próximos 3 dias"], ["7dias", "Até 7 dias"],
  ["depois", "Depois"], ["sem", "Sem prazo"], ["feitas", "Feitas"],
] as const
export type FaixaPrazo = (typeof FAIXAS)[number][0]

export function faixaDoPrazo(t: Tarefa, hoje: string): FaixaPrazo {
  if (t.status === "Feito") return "feitas"
  if (!t.prazo) return "sem"
  const d = dias(hoje, t.prazo)
  return d < 0 ? "atrasadas" : d === 0 ? "hoje" : d <= 3 ? "3dias" : d <= 7 ? "7dias" : "depois"
}

/** Grupos na ordem de leitura, só os que têm tarefa. Por projeto: ordem alfabética, "Sem projeto" no fim. */
export function agruparTarefas(tarefas: Tarefa[], modo: ModoGrupo, hoje: string, nomeProjeto: (id: string) => string | undefined): GrupoTarefas[] {
  const mapa = new Map<string, Tarefa[]>()
  const por = (id: string, t: Tarefa) => { const l = mapa.get(id); if (l) l.push(t); else mapa.set(id, [t]) }
  if (modo === "prazo") {
    for (const t of tarefas) por(faixaDoPrazo(t, hoje), t)
    return FAIXAS.filter(([id]) => mapa.has(id)).map(([id, rotulo]) => ({ id, rotulo, tarefas: mapa.get(id)!.sort(ordenarTarefas) }))
  }
  for (const t of tarefas) por(t.projetoId && nomeProjeto(t.projetoId) ? t.projetoId : "_sem", t)
  return [...mapa.entries()]
    .map(([id, lista]) => ({ id, rotulo: id === "_sem" ? "Sem projeto" : nomeProjeto(id)!, tarefas: lista.sort(ordenarTarefas) }))
    .sort((a, b) => (a.id === "_sem" ? 1 : b.id === "_sem" ? -1 : a.rotulo.localeCompare(b.rotulo, "pt-BR")))
}

/** Busca no título, nas notas e nas subtarefas, sem ligar para acento. Responsável "_eu" = sem responsável. */
export function filtrarTarefas(tarefas: Tarefa[], f: FiltroTarefas): Tarefa[] {
  const busca = semAcento(f.busca?.trim() ?? "")
  return tarefas.filter(t => {
    if (t.descartada) return false
    if (!f.verFeitas && t.status === "Feito") return false
    if (f.projetoId && (f.projetoId === "_sem" ? !!t.projetoId : t.projetoId !== f.projetoId)) return false
    if (f.prioridade && t.prioridade !== f.prioridade) return false
    if (f.responsavel && (f.responsavel === "_eu" ? !!t.responsavel : t.responsavel !== f.responsavel)) return false
    if (!busca) return true
    return [t.titulo, t.notas ?? "", ...(t.subtarefas ?? []).map(s => s.titulo)].some(x => semAcento(x).includes(busca))
  })
}

/** O passo seguinte de uma tarefa no quadro, com o verbo do botão. */
export function proximoPasso(status: StatusTarefa): { status: StatusTarefa; verbo: string } {
  if (status === "A fazer") return { status: "Fazendo", verbo: "Começar" }
  if (status === "Fazendo") return { status: "Feito", verbo: "Concluir" }
  if (status === "Aguardando") return { status: "Fazendo", verbo: "Retomar" }
  return { status: "A fazer", verbo: "Reabrir" }
}

/** A tarefa com a situação nova; a data de conclusão entra ao concluir e sai ao reabrir. */
export function comStatus(t: Tarefa, status: StatusTarefa, hoje: string): Tarefa {
  return { ...t, status, concluidaEm: status === "Feito" ? (t.status === "Feito" ? t.concluidaEm ?? hoje : hoje) : undefined }
}

export function progressoSubtarefas(subs: Subtarefa[] | undefined): { feitas: number; total: number } | null {
  if (!subs?.length) return null
  return { feitas: subs.filter(s => s.feito).length, total: subs.length }
}

/** Iniciais para a bolinha do responsável ("Maria da Silva" vira "MS"). */
export function iniciais(nome: string): string {
  const p = nome.trim().split(/\s+/).filter(x => x.length > 2 || /^[A-ZÀ-Ú]/.test(x))
  if (!p.length) return "?"
  return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase()
}
