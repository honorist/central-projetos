// Relatório semanal (o que andou, o que está pendente e o que vence, por projeto) e a pauta da
// reunião de segunda (pendências de cada pessoa da equipe no GreenDocs).

import type { DiaSap, Projeto, Snapshots, StatusPendente, StatusPessoa, Tarefa } from "./tipos"
import { DIAS_DOC_PARADO, diasEntre, docsDoProjeto, financeiroDoProjeto, pepPertence, zeevDoProjeto } from "./vinculos"
import { curvaDoProjeto } from "./sap-serie"
import { dinheiroNaMoeda, textoUsd } from "./format"
import { projetoAtivo } from "./projetoAtivo"

export interface SecaoRelatorio { projeto: Projeto; andou: string[]; pendente: string[]; vence: string[] }

/**
 * Uma seção por projeto ativo com algo a dizer; janela de 7 dias para trás e para a frente.
 * semanaPassada = o SAP de 7 dias atrás (série do SAP): dá o que andou no SAP na semana (RC liberada, RC que
 * virou pedido, Realizado lançado) e a RC liberada esperando pedido há 7 dias ou mais. Sem ele, nada disso entra.
 */
export function relatorioSemanal(projetos: Projeto[], snaps: Snapshots, tarefas: Tarefa[], hoje: string, semanaPassada?: DiaSap): SecaoRelatorio[] {
  const dentro = (d: string | undefined, de: number, ate: number) => !!d && diasEntre(hoje, d.slice(0, 10)) >= de && diasEntre(hoje, d.slice(0, 10)) <= ate
  return projetos.filter(projetoAtivo).map(p => {
    const fin = financeiroDoProjeto(p, snaps.sap)
    const minhas = tarefas.filter(t => t.projetoId === p.id && !t.descartada)
    const zeev = zeevDoProjeto(p, snaps.zeev, fin.rcs)
    const sapDaSemana = semanaPassada ? sapNaSemana(p, fin, semanaPassada, snaps.sap?.cambio?.usdBrl) : { andou: [], pendente: [] }
    const andou = [
      ...minhas.filter(t => t.status === "Feito" && dentro(t.concluidaEm, -7, 0)).map(t => `Tarefa concluída: ${t.titulo}`),
      ...zeev.flatMap(z => (z.etapasZeev ?? []).filter(e => dentro(e.fim, -7, 0)).map(e => `Zeev #${z.id}: ${e.etapa} (${e.resultado ?? "concluída"})`)),
      ...sapDaSemana.andou,
    ]
    const pendente = [
      ...docsDoProjeto(p, snaps.greendocs).filter(d => !d.concluido && (d.diasParado ?? 0) >= DIAS_DOC_PARADO).sort((a, b) => (b.diasParado ?? 0) - (a.diasParado ?? 0)).slice(0, 8)
        .map(d => `${d.item}${d.rev ? ` rev ${d.rev}` : ""} parado há ${d.diasParado} dias em ${d.etapa ?? "?"}${d.comQuem ? ` (com ${d.comQuem})` : ""}`),
      ...fin.rcsAbertas.filter(r => r.pendentes?.length).map(r => `RC ${r.rc} aguardando ${r.aguardando ?? r.pendentes!.join(", ")}`),
      ...sapDaSemana.pendente,
      ...zeev.filter(z => z.aberta !== false && z.etapasZeev?.some(e => e.aberta && e.atrasada)).map(z => `Zeev #${z.id} atrasado em ${z.etapa}${z.comQuem ? ` (com ${z.comQuem})` : ""}`),
      ...(fin.temDados && fin.saldo < 0 ? [`Saldo do PEP negativo`] : []),
    ]
    const vence = [
      ...minhas.filter(t => t.status !== "Feito" && dentro(t.prazo, -365, 7)).map(t => `${t.titulo} (${t.prazo! < hoje ? "atrasada desde" : "prazo"} ${t.prazo!.split("-").reverse().join("/")})`),
      ...(p.fim && dentro(p.fim, 0, 30) ? [`Fim do projeto em ${p.fim.split("-").reverse().join("/")}`] : []),
    ]
    return { projeto: p, andou, pendente, vence }
  }).filter(s => s.andou.length || s.pendente.length || s.vence.length)
}

const SEM_NOVIDADE = "Nenhuma novidade nos projetos ativos nesta semana."

/** O mesmo resumo em texto puro (Copiar da janela de e-mail; 29/11/2026). */
export function relatorioEmTexto(secoes: SecaoRelatorio[], hoje: string): string {
  const cab = `Resumo semanal dos projetos, ${hoje.split("-").reverse().join("/")}.`
  if (!secoes.length) return `${cab}\n\n${SEM_NOVIDADE}`
  const lista = (titulo: string, itens: string[]) => (itens.length ? [`${titulo}:`, ...itens.map(i => `- ${i}`)] : [])
  return [cab, "", ...secoes.flatMap(s => [s.projeto.nome, ...lista("Andou", s.andou), ...lista("Pendente", s.pendente), ...lista("Vence", s.vence), ""])].join("\n").trim()
}

/** HTML para o rascunho de e-mail do Outlook (tabela simples, sem estilo externo). */
export function relatorioEmHtml(secoes: SecaoRelatorio[], hoje: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  const lista = (titulo: string, cor: string, itens: string[]) => itens.length
    ? `<p style="margin:6px 0 2px;font-weight:bold;color:${cor}">${titulo}</p><ul style="margin:0 0 6px 18px;padding:0">${itens.map(i => `<li>${esc(i)}</li>`).join("")}</ul>` : ""
  if (!secoes.length) return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:13px"><p>Resumo semanal dos projetos, ${hoje.split("-").reverse().join("/")}.</p><p>${SEM_NOVIDADE}</p></div>`
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:13px">
<p>Resumo semanal dos projetos, ${hoje.split("-").reverse().join("/")}.</p>
${secoes.map(s => `<h3 style="margin:14px 0 4px;color:#16874A">${esc(s.projeto.nome)}</h3>${lista("Andou", "#16874A", s.andou)}${lista("Pendente", "#9B1C21", s.pendente)}${lista("Vence", "#7A5B00", s.vence)}`).join("\n")}
</div>`
}

export interface PessoaPauta { nome: string; docs: StatusPendente[]; maisAntigo: number }

/** Pauta da reunião de segunda: quem tem documento parado com ele, o mais antigo primeiro.
 *  Vem da varredura do Status Engenharia (a mesma do quadro), que olha o GreenDocs inteiro. */
export function pautaSegunda(pessoas: StatusPessoa[]): PessoaPauta[] {
  return pessoas.filter(p => p.itensPendentes.length).map(p => {
    const docs = [...p.itensPendentes].sort((a, b) => b.dias - a.dias)
    return { nome: p.nome, docs, maisAntigo: docs[0].dias }
  }).sort((a, b) => b.maisAntigo - a.maisAntigo)
}

const comDesc = (d?: string) => (d ? `: ${d}` : "")

/** O que o SAP andou na semana (comparando com o SAP de 7 dias atrás) e as RCs liberadas esperando pedido desde então. */
function sapNaSemana(p: Projeto, fin: ReturnType<typeof financeiroDoProjeto>, antes: DiaSap, usdBrl?: number) {
  const velhas = new Map(antes.rcs.filter(r => pepPertence(r.pep, p)).map(r => [r.rc, r]))
  const andou: string[] = [], pendente: string[] = []
  const desde = `${antes.data.slice(8, 10)}/${antes.data.slice(5, 7)}` // a coleta do SAP usada na comparação (pode ser mais de 7 dias)
  for (const r of fin.rcs) {
    if (r.eliminada) continue
    const v = velhas.get(r.rc)
    if (!v) continue
    const liberadaAgora = !(r.pendentes?.length), liberadaAntes = !(v.pendentes?.length)
    if (r.pedido && !v.pedido) andou.push(`RC ${r.rc} virou o pedido ${r.pedido}${comDesc(r.descricao)}`)
    else if (!r.pedido && liberadaAgora && !liberadaAntes) andou.push(`RC ${r.rc} liberada desde ${desde}${comDesc(r.descricao)}`)
    else if (!r.pedido && liberadaAgora && liberadaAntes && !v.pedido) pendente.push(`RC ${r.rc} liberada há 7 dias ou mais, esperando pedido em Suprimentos${comDesc(r.descricao)}`)
  }
  // Realizado do período só se o SAP de antes tinha os mesmos PEPs do projeto: PEP cadastrado depois (Efluente e NR 10,
  // 27/11) faria o Realizado inteiro parecer lançado no período
  const pepsAgora = new Set(fin.peps.map(x => x.pep)), pepsAntes = new Set(antes.peps.filter(x => pepPertence(x.pep, p)).map(x => x.pep))
  const mesmosPeps = pepsAgora.size > 0 && pepsAgora.size === pepsAntes.size && [...pepsAgora].every(x => pepsAntes.has(x))
  const realAntes = curvaDoProjeto([antes], p)[0]?.real
  if (fin.temDados && mesmosPeps && realAntes !== undefined && fin.real - realAntes > 0) andou.push(`Realizado lançado desde ${desde}: ${textoUsd(dinheiroNaMoeda(fin.real - realAntes, fin.moeda ?? "USD", usdBrl))}`)
  return { andou, pendente }
}