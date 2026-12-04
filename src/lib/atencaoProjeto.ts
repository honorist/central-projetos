// O que pede atenção no Resumo do projeto (03/12/2026), pedido do usuário: "coisa para me chamar a atenção".
// Só as contas: alertas em perigo (vermelho) e aviso (amarelo), com os limites que a Central já usa
// (LIMITES_SAUDE e as cores do físico da tela Hoje), e as RCs ainda em aprovação (SAP e Zeev).

import { LIMITES_SAUDE, type PrevisaoSaldo } from "./saudeProjeto"
import { diasEntre, tarefaAtrasada, type Financeiro } from "./vinculos"
import { ehCompra, etapaAtual, primeiraLinha } from "./zeev"
import { alertasDeMateriais } from "./materiais"
import { comQuemEsta, DIAS_DOC_PERIGO } from "./frentesProjeto"
import type { LinhaNorma } from "./normaProjeto"
import type { AvancoFisico, GdItem, Projeto, SapRc, Tarefa, ZeevItem } from "./tipos"

export type AbaDestino = "Resumo" | "Financeiro" | "Documentos" | "Tarefas" | "Arquivos" | "Materiais"
/** acao = o que o botão do alerta diz ("cobrar", "abrir pastas"...). */
export interface Alerta { id: string; nivel: "perigo" | "aviso"; titulo: string; detalhe?: string; irPara: AbaDestino; acao: string }
/** O Resumo mostra no máximo isto em "Onde agir agora". */
export const MAX_ALERTAS = 7
const ACAO: Record<AbaDestino, string> = { Resumo: "ver a curva", Financeiro: "ver", Documentos: "cobrar", Tarefas: "ver tarefas", Arquivos: "abrir pastas", Materiais: "ver" }
export interface RcEmAprovacao {
  numero: string
  origem: "SAP" | "Zeev"
  descricao: string
  valorUsd?: number
  valorBrl?: number
  etapa: string
  comQuem?: string
  dias?: number
}

export { DIAS_DOC_PERIGO }
/** Físico abaixo disto (p.p.) é perigo; entre isto e zero, aviso (as mesmas cores da tela Hoje). */
const DESVIO_PERIGO = -5

const semZeros = (n: string) => n.replace(/^0+/, "")
const emAprovacao = (r: SapRc) => !r.eliminada && !r.pedido && (r.pendentes?.length ?? 0) > 0

/** RCs do SAP ainda em liberação e RC-CAPEX abertas no Zeev que ainda não viraram RC; mais dias primeiro. */
export function rcsEmAprovacao(rcs: SapRc[], zeev: ZeevItem[], hoje: string): RcEmAprovacao[] {
  const doSap: RcEmAprovacao[] = rcs.filter(emAprovacao).map(r => ({
    numero: r.rc,
    origem: "SAP",
    descricao: r.descricao ?? "",
    valorUsd: r.valorUsd,
    valorBrl: r.valor,
    etapa: r.aguardando ?? `Liberação ${r.pendentes![0]}`,
    dias: r.criadaEm ? diasEntre(r.criadaEm, hoje) : undefined,
  }))
  const noSap = new Set(rcs.map(r => semZeros(r.rc)))
  const doZeev: RcEmAprovacao[] = zeev
    .filter(z => ehCompra(z) && z.aberta !== false && !(z.rc && noSap.has(semZeros(z.rc))))
    .map(z => {
      const e = etapaAtual(z)
      const desde = e.desde ?? z.aberturaEm
      return {
        numero: z.id,
        origem: "Zeev",
        descricao: primeiraLinha(z.descritivo || z.titulo),
        etapa: z.etapa ?? e.nome ?? "",
        comQuem: e.comQuem ?? z.comQuem,
        dias: desde ? diasEntre(desde, hoje) : undefined,
      }
    })
  return [...doSap, ...doZeev].sort((a, b) => (b.dias ?? -1) - (a.dias ?? -1))
}

/** Os alertas do projeto: perigo antes de aviso; dentro do nível, na ordem das regras. */
export function alertasDoProjeto(e: {
  p: Projeto; fin: Financeiro; docs: GdItem[]; tarefas: Tarefa[]; zeev: ZeevItem[]
  previsao?: PrevisaoSaldo | null; fisico?: AvancoFisico | null; hoje: string
  /** Pastas da norma já lidas (lib/normaProjeto); sem isto, sem alerta de pasta. */
  norma?: LinhaNorma[] | null
}): Alerta[] {
  const { p, fin, docs, tarefas, zeev, previsao, fisico, hoje, norma } = e
  const lista: Alerta[] = []
  const add = (id: string, nivel: Alerta["nivel"], titulo: string, irPara: AbaDestino, detalhe?: string) => lista.push({ id, nivel, titulo, irPara, acao: id.startsWith("rcs") ? "cobrar" : ACAO[irPara], ...(detalhe ? { detalhe } : {}) })

  if (fin.temDados) {
    if (fin.saldo < 0) add("saldo", "perigo", "Saldo negativo", "Financeiro", "O realizado mais o compromissado passaram do orçamento.")
    else if (previsao?.jaEstourou) add("saldo", "perigo", "Saldo já estourou no ritmo atual", "Financeiro", "No ritmo dos pedidos dos últimos 60 dias.")
    else if (previsao?.emDias !== undefined && previsao.emDias <= LIMITES_SAUDE.diasPrevisao) add("saldo", "aviso", `Saldo acaba em ~${previsao.emDias} dias`, "Financeiro", "No ritmo dos pedidos dos últimos 60 dias.")
  }

  if (fisico && !("erro" in fisico) && fisico.realizado !== undefined) {
    const dv = fisico.desvio ?? (fisico.previsto !== undefined ? fisico.realizado - fisico.previsto : undefined)
    if (dv !== undefined && dv < 0) add("fisico", dv < DESVIO_PERIGO ? "perigo" : "aviso", `Físico ${Math.round(-dv)} p.p. atrás do planejado`, "Resumo", `Planejado ${fisico.previsto ?? "-"}%, real ${fisico.realizado}%.`)
  }

  {
    // sem coleta do SAP, só as RC-CAPEX abertas no Zeev
    const rcs = rcsEmAprovacao(fin.temDados ? fin.rcs : [], zeev, hoje)
    const velhas = rcs.filter(r => (r.dias ?? 0) >= LIMITES_SAUDE.diasRcAberta).length
    if (velhas) add("rcs-velhas", "perigo", `${velhas} RC(s) em aprovação há ${LIMITES_SAUDE.diasRcAberta}+ dias`, "Financeiro")
    if (rcs.length - velhas) add("rcs", "aviso", `${rcs.length - velhas} RC(s) em aprovação`, "Financeiro")
  }

  const parados = docs.filter(d => !d.concluido && (d.diasParado ?? 0) >= DIAS_DOC_PERIGO)
  if (parados.length) {
    const com = comQuemEsta(parados).slice(0, 3).map(([n, q]) => `${n} (${q})`).join(", ")
    add("docs", "perigo", `${parados.length} documento(s) parado(s) há ${DIAS_DOC_PERIGO}+ dias`, "Documentos", com ? `Com ${com}.` : undefined)
  }

  const vazias = (norma ?? []).filter(l => l.situacao === "falta")
  if (vazias.length) add("norma", "perigo", `${vazias.length} pasta(s) da norma vazia(s) em etapa já passada`, "Arquivos", `${vazias.slice(0, 3).map(l => `${l.chave.replace("/", ".")} ${l.rotulo}`).join(", ")}${vazias.length > 3 ? " e outras" : ""}.`)

  for (const a of alertasDeMateriais(p.materiais?.itens ?? [], hoje)) lista.push({ ...a, irPara: "Materiais" })

  const atrasadas = tarefas.filter(t => t.projetoId === p.id && !t.descartada && tarefaAtrasada(t, hoje)).length
  if (atrasadas) add("tarefas", "aviso", `${atrasadas} tarefa(s) atrasada(s)`, "Tarefas")

  if (p.fim && p.fim.slice(0, 10) < hoje && p.status !== "Concluído" && p.status !== "Cancelado") add("prazo", "perigo", "Prazo do projeto vencido", "Resumo", `O fim previsto era ${p.fim.slice(0, 10).split("-").reverse().join("/")}.`)

  return [...lista.filter(a => a.nivel === "perigo"), ...lista.filter(a => a.nivel === "aviso")].slice(0, MAX_ALERTAS)
}
