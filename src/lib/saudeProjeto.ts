// Semáforo do projeto (cabeçalho da página e bolinha na lista): prazo, custo, documentos, RCs e tarefas,
// cada um com a cor e o motivo em uma frase. Puro, sobre o que já é calculado em outros lugares:
// custo pelo mesmo farol do report (faroisAutomaticos), documentos parados pelo DIAS_DOC_PARADO.

import type { GdItem, Projeto, Tarefa } from "./tipos"
import { faroisAutomaticos } from "./reportMensal"
import { DIAS_DOC_PARADO, diasEntre, hojeISO, tarefaAtrasada, type Financeiro } from "./vinculos"

export type CorSaude = "verde" | "amarelo" | "vermelho" | "cinza"
export interface ItemSaude { cor: CorSaude; motivo: string }
export interface SaudeProjeto { prazo: ItemSaude; custo: ItemSaude; docs: ItemSaude; rcs: ItemSaude; tarefas: ItemSaude }

export const ROTULOS_SAUDE: Record<keyof SaudeProjeto, string> = { prazo: "Prazo", custo: "Custo", docs: "Documentos", rcs: "RCs", tarefas: "Tarefas" }
/** Fim do projeto a menos disto: amarelo. RC aberta há mais disto: amarelo; o dobro: vermelho. */
export const LIMITES_SAUDE = { diasFimPerto: 30, diasRcAberta: 30, diasPrevisao: 90 }

const PESO: Record<CorSaude, number> = { cinza: 0, verde: 1, amarelo: 2, vermelho: 3 }
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const pct = (x: number) => `${Math.round(x * 100)}%`

/** Previsão de quando o saldo zera no ritmo atual (sap-serie.previsaoEstouro), só o que o semáforo usa. */
export interface PrevisaoSaldo { data: string | null; jaEstourou: boolean; emDias?: number }

export function saudeProjeto(p: Projeto, { fin, docs, tarefas, previsao, hoje = hojeISO() }: { fin: Financeiro; docs: GdItem[]; tarefas: Tarefa[]; previsao?: PrevisaoSaldo | null; hoje?: string }): SaudeProjeto {
  const encerrado = p.status === "Concluído" || p.status === "Cancelado"

  let prazo: ItemSaude
  if (encerrado) prazo = { cor: "verde", motivo: `Projeto ${p.status?.toLowerCase()}` }
  else if (!p.fim) prazo = { cor: "cinza", motivo: "Sem data de fim (ligue o cronograma ou preencha o Fim)" }
  else {
    const falta = diasEntre(hoje, p.fim)
    prazo = falta < 0 ? { cor: "vermelho", motivo: `O fim (${ddmm(p.fim)}) passou há ${-falta} dia(s)` }
      : falta <= LIMITES_SAUDE.diasFimPerto ? { cor: "amarelo", motivo: `Faltam ${falta} dia(s) para o fim (${ddmm(p.fim)})` }
        : { cor: "verde", motivo: `Fim em ${ddmm(p.fim)} (${falta} dias)` }
  }

  let custo: ItemSaude
  if (!fin.temDados || !(fin.budget > 0)) custo = { cor: "cinza", motivo: p.pep ? "Sem orçamento ou sem coleta do SAP para o PEP" : "Sem PEP cadastrado" }
  else {
    // o mesmo farol do report: o gasto já feito ou contratado (real + compromisso) contra o orçamento
    const consumo = (fin.real + fin.compromisso) / fin.budget
    const f = faroisAutomaticos({ budget: fin.budget, cfe: fin.real + fin.compromisso }).custo ?? "verde"
    custo = { cor: f, motivo: `${pct(consumo)} do orçamento já gasto ou comprometido${f === "verde" ? "" : f === "amarelo" ? " (passou do orçamento)" : " (mais de 10% acima)"}` }
    // antes de estourar: no ritmo dos últimos 60 dias, o saldo acaba antes do fim do projeto (ou em até 90 dias)
    if (f === "verde" && !encerrado && previsao?.data && !previsao.jaEstourou) {
      const antesDoFim = p.fim ? previsao.data < p.fim : (previsao.emDias ?? Infinity) <= LIMITES_SAUDE.diasPrevisao
      if (antesDoFim) custo = { cor: "amarelo", motivo: `${pct(consumo)} do orçamento usado; no ritmo atual o saldo acaba por volta de ${ddmm(previsao.data)}${p.fim ? `, antes do fim (${ddmm(p.fim)})` : ""}` }
    }
  }

  const abertosDocs = docs.filter(d => !d.concluido)
  const parados = abertosDocs.filter(d => (d.diasParado ?? 0) >= DIAS_DOC_PARADO)
  const muitoParado = parados.some(d => (d.diasParado ?? 0) >= 2 * DIAS_DOC_PARADO)
  const docsSaude: ItemSaude = !abertosDocs.length ? { cor: "verde", motivo: "Nenhum documento pendente" }
    : !parados.length ? { cor: "verde", motivo: `${abertosDocs.length} pendente(s), nenhum parado ${DIAS_DOC_PARADO}+ dias` }
      : { cor: parados.length >= 3 || muitoParado ? "vermelho" : "amarelo", motivo: `${parados.length} documento(s) parado(s) ${DIAS_DOC_PARADO}+ dias${muitoParado ? ` (algum há ${2 * DIAS_DOC_PARADO}+)` : ""}` }

  const idade = fin.rcsAbertas.map(r => (r.criadaEm ? diasEntre(r.criadaEm.slice(0, 10), hoje) : 0))
  const velhas = idade.filter(d => d > LIMITES_SAUDE.diasRcAberta).length
  const muitoVelhas = idade.filter(d => d > 2 * LIMITES_SAUDE.diasRcAberta).length
  const rcs: ItemSaude = !fin.rcsAbertas.length ? { cor: "verde", motivo: "Nenhuma RC aberta" }
    : muitoVelhas ? { cor: "vermelho", motivo: `${muitoVelhas} RC(s) aberta(s) há mais de ${2 * LIMITES_SAUDE.diasRcAberta} dias` }
      : velhas ? { cor: "amarelo", motivo: `${velhas} RC(s) aberta(s) há mais de ${LIMITES_SAUDE.diasRcAberta} dias` }
        : { cor: "verde", motivo: `${fin.rcsAbertas.length} RC(s) aberta(s), todas recentes` }

  const atrasadas = tarefas.filter(t => t.projetoId === p.id && !t.descartada && tarefaAtrasada(t, hoje)).length
  const tarefasSaude: ItemSaude = !atrasadas ? { cor: "verde", motivo: "Nenhuma tarefa atrasada" }
    : { cor: atrasadas >= 3 ? "vermelho" : "amarelo", motivo: `${atrasadas} tarefa(s) atrasada(s)` }

  return { prazo, custo, docs: docsSaude, rcs, tarefas: tarefasSaude }
}

/** A pior cor do semáforo (a bolinha da lista de Projetos); cinza só se tudo for cinza. */
export function piorCor(s: SaudeProjeto): CorSaude {
  return (Object.values(s) as ItemSaude[]).reduce<CorSaude>((pior, i) => (PESO[i.cor] > PESO[pior] ? i.cor : pior), "cinza")
}
