// Situação por frente no Resumo do projeto (04/12/2026): uma linha por frente, com a cor e o que dizer dela.
// Só as contas; a tela está em components/projeto/FrentesProjeto. As frentes sem dados ficam cinza, à vista,
// para o usuário saber que a Central ainda não olha aquilo.

import type { RcEmAprovacao } from "./atencaoProjeto"
import { resumoDocumentos, type EtapaNorma, type LinhaNorma } from "./normaProjeto"
import { LIMITES_SAUDE, type PrevisaoSaldo } from "./saudeProjeto"
import { docParado, docPendente, type Financeiro } from "./vinculos"
import { frenteEap, type PacoteEap } from "./eap"
import { frenteChegadas, type Chegada } from "./chegadas"
import { frenteMateriais, type ItemMaterial } from "./materiais"
import type { GdItem } from "./tipos"

export type TomFrente = "ok" | "aviso" | "perigo" | "vazio"
export type IdFrente = "documentos" | "desenhos" | "tags" | "compras" | "chegadas" | "eap" | "comissionamento" | "encerramento" | "financeiro"
export interface Frente { id: IdFrente; rotulo: string; tom: TomFrente; texto: string }
export interface NormaLida { etapa: EtapaNorma; linhas: LinhaNorma[]; cortado?: boolean }

const DIAS_DOC_AVISO = 7
/** Documento parado há tantos dias vira perigo. */
export const DIAS_DOC_PERIGO = 15
const SEM_DADOS = "Ainda não acompanhado pela Central"

/** Quantos documentos estão com cada pessoa, mais primeiro. O "com quem" do GreenDocs pode trazer várias pessoas separadas por vírgula. */
export function comQuemEsta(docs: GdItem[]): [string, number][] {
  const conta = new Map<string, number>()
  for (const d of docs) for (const n of (d.comQuem ?? "").split(",").map(x => x.trim()).filter(Boolean)) conta.set(n, (conta.get(n) ?? 0) + 1)
  return [...conta].sort((a, b) => b[1] - a[1])
}

export function frentesDoProjeto(e: {
  norma: NormaLida | null; semPastas?: string; docs: GdItem[]; rcs: RcEmAprovacao[]; fin: Financeiro; previsao?: PrevisaoSaldo | null
  materiais?: ItemMaterial[]; hoje?: string
  /** Pedidos do projeto com a situação de entrega (lib/chegadas); sem coleta do SAP, a frente fica cinza. */
  chegadas?: Chegada[]
  /** Pacotes da EAP, do cronograma ligado; sem cronograma, não vem. */
  pacotes?: PacoteEap[]
}): Frente[] {
  const { norma, docs: docsTodos, rcs, fin, previsao } = e
  const frentes: Frente[] = []
  const add = (id: IdFrente, rotulo: string, tom: TomFrente, partes: (string | false | undefined)[]) => frentes.push({ id, rotulo, tom, texto: partes.filter(Boolean).join(" · ") })

  if (!norma) add("documentos", "Documentos da norma", "vazio", [e.semPastas ?? SEM_DADOS])
  else {
    const r = resumoDocumentos(norma.linhas, norma.etapa)
    add("documentos", "Documentos da norma", r.faltam && !norma.cortado ? "perigo" : r.faltam || r.pendentes ? "aviso" : "ok", [
      `${r.comArquivo} de ${r.esperadas} pastas até ${norma.etapa}`,
      r.faltam > 0 && `${r.faltam} ${r.faltam === 1 ? "vazia" : "vazias"} de etapa já passada`,
      r.pendentes > 0 && `${r.pendentes} da etapa atual ainda ${r.pendentes === 1 ? "vazia" : "vazias"}`,
      norma.cortado && "pasta grande demais, a conta pode estar incompleta",
    ])
  }

  {
    const docs = docsTodos.filter(docPendente) // concluído e liberado não são pendência (07/12/2026)
    const p7 = docs.filter(d => docParado(d, DIAS_DOC_AVISO)).length
    const p15 = docs.filter(d => docParado(d, DIAS_DOC_PERIGO)).length
    const [topo] = comQuemEsta(docs)
    const quem = topo && `${topo[0]} (${topo[1]})`
    if (!docs.length) add("desenhos", "Desenhos e documentos", "ok", ["Nenhum documento pendente no GreenDocs"])
    else add("desenhos", "Desenhos e documentos", p15 ? "perigo" : p7 ? "aviso" : "ok", [`${docs.length} pendentes`, p7 > 0 && `${p7} parados há ${DIAS_DOC_AVISO}+ dias`, quem && `mais com ${quem}`])
  }

  {
    const m = frenteMateriais(e.materiais ?? [], e.hoje ?? new Date().toISOString())
    add("tags", "Tags e materiais", m.tom, [m.texto])
  }

  if (!fin.temDados && !rcs.length) add("compras", "Compras", "vazio", ["Sem coleta do SAP para este projeto"])
  else {
    const velhas = rcs.filter(r => (r.dias ?? 0) >= LIMITES_SAUDE.diasRcAberta).length
    add("compras", "Compras", velhas ? "perigo" : rcs.length ? "aviso" : "ok", [
      rcs.length ? `${rcs.length} RC(s) em aprovação${velhas ? `, ${velhas} há ${LIMITES_SAUDE.diasRcAberta}+ dias` : ""}` : "Nenhuma RC em aprovação",
      `${fin.pedidos.length} pedido(s) emitido(s)`,
    ])
  }

  if (!fin.temDados || !e.chegadas) add("chegadas", "Chegadas de material", "vazio", ["Sem coleta do SAP para este projeto"])
  else { const c = frenteChegadas(e.chegadas); add("chegadas", "Chegadas de material", c.tom, [c.texto]) }
  {
    const x = frenteEap(e.pacotes, e.hoje ?? new Date().toISOString())
    add("eap", "EAP", x.tom, [x.texto])
  }
  // comissionamento e encerramento: os documentos que a norma pede na etapa, pelas pastas do projeto
  for (const [id, etapa] of [["comissionamento", "Comissionamento"], ["encerramento", "Encerramento"]] as const) {
    const ls = (norma?.linhas ?? []).filter(l => l.etapa === etapa && l.situacao !== "nsa")
    if (!ls.length) { add(id, etapa, "vazio", [norma ? "Nada previsto nesta etapa" : (e.semPastas ?? SEM_DADOS)]); continue }
    if (ls.every(l => l.situacao === "futuro")) { add(id, etapa, "vazio", [`Começa na etapa ${etapa}`, `${ls.length} documentos previstos`]); continue }
    const faltam = ls.filter(l => l.situacao !== "ok")
    add(id, etapa, ls.some(l => l.situacao === "falta") && !norma?.cortado ? "perigo" : faltam.length ? "aviso" : "ok", [`${ls.length - faltam.length} de ${ls.length} documentos`, faltam.length > 0 && `falta: ${faltam.map(l => l.rotulo).join(", ")}`])
  }

  if (!fin.temDados) add("financeiro", "Financeiro", "vazio", ["Sem coleta do SAP para este projeto"])
  else {
    const curto = !previsao?.jaEstourou && previsao?.emDias !== undefined && previsao.emDias <= LIMITES_SAUDE.diasPrevisao
    add("financeiro", "Financeiro", fin.saldo < 0 || previsao?.jaEstourou ? "perigo" : curto ? "aviso" : "ok", [
      `${fin.budget > 0 ? Math.round(((fin.real + fin.compromisso) / fin.budget) * 100) : 0}% do orçamento comprometido`,
      fin.saldo < 0 ? "saldo negativo" : previsao?.jaEstourou ? "saldo estoura no ritmo atual" : curto && `saldo acaba em ~${previsao!.emDias} dias`,
    ])
  }
  return frentes
}
