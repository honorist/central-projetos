// Liga cada projeto da Central aos dados das integrações (SAP, Zeev,
// GreenDocs, Alocados, EngV10). Funções puras, sem rede.

import type {
  AlocadoProjeto, Compromisso, EmailImportante, Fast, GdItem, Projeto, SapPedido, SapPep, SapRc, Snapshots, Tarefa, TermoProjeto, ZeevItem,
} from "./tipos"
import { memoUltima } from "./memo"
import type { ColunaTabela } from "./tabela"
import { projetoAtivo } from "./projetoAtivo"
import { DIAS_DOC_PARADO, docParado, etapaEncerrada } from "../regras/documentos.ts"

/** "504-E.99.9.00001" -> "504E99900001" (mesmo formato do filtro da ME5A). */
export function normalizarPep(pep: string | undefined): string {
  return (pep ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "")
}

export function pepsDoProjeto(p: Projeto): string[] {
  return [p.pep, ...(p.pepsFilhos ?? [])].map(normalizarPep).filter(Boolean)
}

/** Um PEP do SAP pertence ao projeto se começa por algum PEP cadastrado nele. */
export function pepPertence(pepSap: string | undefined, p: Projeto): boolean {
  const alvo = normalizarPep(pepSap)
  if (!alvo) return false
  return pepsDoProjeto(p).some(raiz => alvo.startsWith(raiz))
}

/**
 * Raízes do projeto: o PEP pai e os filhos que NÃO estão debaixo de outro PEP cadastrado.
 * Na S_ALR a linha do pai já é o total dos filhos: um filho listado debaixo do pai entra pelo pai
 * (somar os dois contaria em dobro). Os coletores usam a mesma regra para não ler o mesmo PEP duas vezes.
 */
export function raizesDoProjeto(p: Projeto): string[] {
  const todos = pepsDoProjeto(p)
  return todos.filter(r => !todos.some(o => o !== r && r.startsWith(o)))
}

/**
 * O texto (nome do projeto no GreenDocs, título) contém algum PEP do projeto? Mesma normalização de
 * `pepPertence`, para GreenDocs, termos e mapa mental seguirem uma regra só. PEP curto (menos de 8
 * caracteres) não vale: casaria com qualquer coisa.
 */
export function textoTemPep(texto: string | undefined, p: Projeto): boolean {
  const t = normalizarPep(texto)
  if (!t) return false
  return pepsDoProjeto(p).filter(r => r.length >= 8).some(r => t.includes(r))
}

export interface Financeiro {
  budget: number
  real: number
  compromisso: number
  saldo: number
  consumoPct: number
  /** Moeda da carteira; vazio quando o SAP não mostrou. */
  moeda?: string
  pedidos: SapPedido[]
  peps: SapPep[]
  rcs: SapRc[]
  rcsAbertas: SapRc[]
  temDados: boolean
  /** compromisso como a S_ALR mostra (compromisso = este + foraDoSap) */
  compromissoSap: number
  /** pedidos memorizados (ME23N): o SAP tirou o compromisso da RC e ainda não lançou o do pedido */
  foraDoSap: { pedido: string; rcs: string[]; valor: number }[]
}

/**
 * Pedidos das RCs que estão memorizados (salvos incompletos pelo comprador): quando a RC vira pedido o SAP
 * tira o compromisso dela, mas o do pedido só entra quando o pedido é gravado de vez. Nesse meio tempo o
 * projeto parecia sem nada comprometido (09/11/2026, pedido 4599990001). Valor da RC na moeda
 * da carteira; o pedido que já tem partida na S_ALR não entra (o SAP já conta).
 */
export function compromissoForaDoSap(rcs: SapRc[], sap: Snapshots["sap"], moeda?: string): Financeiro["foraDoSap"] {
  const lib = sap?.liberacaoPedidos ?? {}
  const comPartida = new Set((sap?.pedidos ?? []).filter(x => (x.compromissoUsd ?? 0) > 0 || (x.realUsd ?? 0) > 0).map(x => x.pedido))
  const m = new Map<string, { pedido: string; rcs: string[]; valor: number }>()
  for (const rc of rcs) {
    if (rc.eliminada || !rc.pedido || !lib[rc.pedido]?.memorizado || comPartida.has(rc.pedido)) continue
    const valor = moeda === "BRL" ? (rc.moeda === "BRL" ? rc.valor : undefined) : valorUsdDaRc(rc, sap?.cambio?.usdBrl)
    if (valor === undefined) continue
    const c = m.get(rc.pedido) ?? { pedido: rc.pedido, rcs: [], valor: 0 }
    if (!c.rcs.includes(rc.rc)) { c.rcs.push(rc.rc); c.valor = Math.round((c.valor + valor) * 100) / 100 }
    m.set(rc.pedido, c)
  }
  return [...m.values()]
}

export function financeiroDoProjeto(p: Projeto, sap: Snapshots["sap"]): Financeiro {
  const peps = (sap?.peps ?? []).filter(x => pepPertence(x.pep, p))
  const rcs = (sap?.rcs ?? []).filter(x => pepPertence(x.pep, p))
  // Na S_ALR a linha do PEP cadastrado já é o total dos filhos: se ela veio,
  // soma só ela; senão soma o que houver (para não contar em dobro).
  const raizes = raizesDoProjeto(p)
  const topo = peps.filter(x => raizes.includes(normalizarPep(x.pep)))
  const base = topo.length ? topo : peps
  // O budget fica no PEP pai; se o SAP não trouxer, vale o cadastrado na Central.
  const budgetSap = base.reduce((s, x) => s + (x.budget ?? 0), 0)
  const budget = p.budget ?? budgetSap
  const real = base.reduce((s, x) => s + x.real, 0)
  const compromissoSap = base.reduce((s, x) => s + x.compromisso, 0)
  const moeda = base.find(x => x.moeda)?.moeda
  const foraDoSap = compromissoForaDoSap(rcs, sap, moeda ?? "USD")
  const compromisso = compromissoSap + foraDoSap.reduce((s, x) => s + x.valor, 0)
  const saldo = budget - real - compromisso
  return {
    budget, real, compromisso, saldo, compromissoSap, foraDoSap,
    consumoPct: budget > 0 ? (real + compromisso) / budget : 0,
    moeda,
    pedidos: (sap?.pedidos ?? []).filter(x => pepPertence(x.pep, p)),
    peps, rcs,
    rcsAbertas: rcs.filter(rcAberta),
    temDados: peps.length > 0 || rcs.length > 0,
  }
}

/**
 * Realizado do PEP (US$) que nenhum pedido explica: lançamento direto no PEP, sem pedido de compra, ou que
 * a S_ALR não abre em partidas. As compras do projeto mostram esse valor numa linha própria, para todo
 * desembolso aparecer na lista (Termopares, 04/12/2026: US$ 392 realizados e nenhuma linha). Menos de
 * US$ 1 é arredondamento da carteira; carteira em R$ não compara com o real em US$ dos pedidos.
 */
export function realSemPedido(fin: Pick<Financeiro, "real" | "moeda" | "pedidos">): number {
  if ((fin.moeda ?? "USD") !== "USD") return 0
  const dif = Math.round((fin.real - fin.pedidos.reduce((s, p) => s + (p.realUsd ?? 0), 0)) * 100) / 100
  return dif >= 1 ? dif : 0
}

/** Aberta = ainda falta alguma etapa de liberação ou ainda não virou pedido (status B na ME5A = pedido criado). */
/** Reais por dólar aceitáveis entre o valor da RC em R$ e o US$ guardado (fora disso o US$ está errado). */
export const FAIXA_CAMBIO = { min: 3.5, max: 7 }

/**
 * Valor da RC em US$: o do SAP quando bate com o valor em R$ (entre 3,5 e 7 reais por dólar);
 * senão o R$ pela PTAX do dia. Uma RC antiga veio com US$ errado (R$ 632 mil "valendo" US$ 521 mil)
 * e fazia as compras passarem do orçamento do projeto. undefined = sem como converter.
 */
/** A RC para a tela em US$ com R$ no mouse (30/11/2026): US$ (SAP ou PTAX) e o R$ original da ME5A. */
export function parDaRc(rc: Pick<SapRc, "valor" | "moeda" | "valorUsd">, cambio?: number): { usd?: number; brl?: number } {
  const usd = valorUsdDaRc(rc, cambio)
  return { ...(usd !== undefined ? { usd } : {}), ...(rc.moeda !== "USD" ? { brl: rc.valor } : {}) }
}

export function valorUsdDaRc(rc: Pick<SapRc, "valor" | "moeda" | "valorUsd">, cambio?: number): number | undefined {
  if (rc.moeda === "USD") return rc.valor
  const razao = rc.valorUsd ? rc.valor / rc.valorUsd : NaN
  if (rc.valorUsd !== undefined && (rc.moeda !== "BRL" || (razao >= FAIXA_CAMBIO.min && razao <= FAIXA_CAMBIO.max))) return rc.valorUsd
  return rc.moeda === "BRL" && cambio ? Math.round((rc.valor / cambio) * 100) / 100 : undefined
}

/**
 * Colunas das RCs que vão só para o Excel: o valor na moeda em que o SAP mostrou (com a moeda; vazia quando a tela
 * não mostrou) e o detalhe da liberação que a tela resume em selos. Só campos que a coleta já traz.
 */
export function colunasExcelRc<R extends SapRc>(): ColunaTabela<R>[] {
  const lista = (l?: string[]) => (l?.length ? l.join(", ") : null)
  return [
    { id: "xValorOriginal", titulo: "Valor (moeda original)", valor: r => r.valor, soExcel: true },
    { id: "xMoeda", titulo: "Moeda", valor: r => r.moeda || null, soExcel: true },
    { id: "xLiberadas", titulo: "Liberações feitas", valor: r => lista(r.liberadas), soExcel: true },
    { id: "xPendentes", titulo: "Liberações pendentes", valor: r => lista(r.pendentes), soExcel: true },
    { id: "xAguardando", titulo: "Aguardando", valor: r => r.aguardando || null, soExcel: true },
    { id: "xLiberadaHoje", titulo: "Liberada hoje", valor: r => (r.liberadaDesdeOntem ? "sim" : null), soExcel: true },
  ]
}

export function rcAberta(rc: SapRc): boolean {
  if (rc.eliminada) return false
  return (rc.pendentes?.length ?? 0) > 0 || (!rc.pedido && rc.statusMe5a !== "B")
}

function texto(...partes: (string | undefined)[]) {
  return partes.filter(Boolean).join(" ").toLowerCase()
}

export function docsDoProjeto(p: Projeto, gd: Snapshots["greendocs"]): GdItem[] {
  const chaves = (p.greendocsChaves ?? []).map(c => c.trim().toLowerCase()).filter(Boolean)
  // o GreenDocs põe o PEP no nome do projeto: projeto novo entra sem cadastrar chave
  const porPep = pepsDoProjeto(p).some(r => r.length >= 8)
  // projeto do GreenDocs sem PEP no nome, ligado pelo usuário (29/11/2026)
  const ligados = new Set((p.greendocsProjetos ?? []).map(n => n.toLowerCase().replace(/\s+/g, " ").trim()))
  if (!chaves.length && !porPep && !ligados.size) return []
  return (gd?.itens ?? [])
    .filter(i => {
      const t = texto(i.projeto, i.agrupamento, i.item, i.titulo)
      if (chaves.some(c => t.includes(c))) return true
      if (i.bloco === "C" && ligados.has(String(i.projeto ?? "").toLowerCase().replace(/\s+/g, " ").trim())) return true
      return i.bloco === "C" && porPep && textoTemPep(i.projeto, p)
    })
    .sort((a, b) => (b.diasParado ?? 0) - (a.diasParado ?? 0))
}

/** Termos do ciclo do projeto (TAP, TRP/TRD, TEP) achados pelo PEP pai ou pelos filhos. */
export function termosDoProjeto(p: Projeto, gd: Snapshots["greendocs"]): TermoProjeto[] {
  const peloPep = (gd?.termos ?? []).filter(t => pepPertence(t.pep, p))
  // ligados à mão: a situação da coleta (quando ela já leu) vale inteira, sem sobrar nada da guardada na hora de
  // ligar. Sem a coleta (não leu há 7 dias e saiu), a guardada fica sem ninguém: só vale com a pessoa se foi ligado
  // depois da última coleta (08/12/2026: aparecia para sempre com quem já tinha aprovado).
  const daColeta = new Map((gd?.termos ?? []).map(t => [t.docId, t]))
  const coletadoEm = gd?.coletadoEm ?? ""
  const ligados = (p.termosLigados ?? []).filter(l => !peloPep.some(t => t.docId === l.docId))
    .map((l): TermoProjeto => {
      const lido = daColeta.get(l.docId)
      if (lido) return { ...lido, pep: p.pep ?? "", tipo: l.tipo }
      const { ligadoEm, ...guardado } = l
      const recente = !!ligadoEm && ligadoEm > coletadoEm
      return recente
        ? { ...guardado, concluido: !!l.concluido, pep: p.pep ?? "", tipo: l.tipo }
        : { tipo: l.tipo, item: l.item, rev: l.rev, docId: l.docId, etapa: l.etapa, concluido: !!l.concluido, pep: p.pep ?? "" }
    })
  return [...peloPep, ...ligados]
}

/**
 * O que é do usuário no GreenDocs: "comigo e termos que criei" (A/B) e os documentos
 * parados nos projetos ativos (sem repetir o que já está em A/B). Usado na Hoje e em Documentos.
 */
export const documentosDoUsuario = memoUltima(function documentosDoUsuario(projetos: Projeto[], gd: Snapshots["greendocs"]) {
  const meusDocs = (gd?.itens ?? [])
    .filter(d => (d.bloco === "A" || d.bloco === "B") && !d.concluido && !etapaEncerrada(d.etapa))
    .sort((a, b) => (a.bloco === b.bloco ? (b.diasParado ?? 0) - (a.diasParado ?? 0) : a.bloco === "A" ? -1 : 1))
  const jaListados = new Set(meusDocs.map(d => `${d.item}|${d.rev ?? ""}`))
  // todos os em aberto dos projetos ativos, sem mínimo de dias (Documentos, 30/11/2026: "o Toni não apareceu")
  const dosProjetos = projetos.filter(projetoAtivo).flatMap(p => docsDoProjeto(p, gd)
    .filter(d => !etapaEncerrada(d.etapa) && !jaListados.has(`${d.item}|${d.rev ?? ""}`))
    .map(d => ({ d, p })))
  const docsAbertos = dosProjetos.filter(({ d }) => !d.concluido)
  const docsParados = dosProjetos.filter(({ d }) => docParado(d))
  return { meusDocs, docsParados, docsAbertos }
})

export function alocadosDoProjeto(p: Projeto, al: Snapshots["alocados"]): AlocadoProjeto[] {
  const ids = (p.alocadosIds ?? []).map(x => x.toLowerCase())
  if (!ids.length) return []
  return [...(al?.projetos ?? []), ...(al?.backlog ?? [])].filter(
    a => ids.includes(a.id.toLowerCase()) || (a.codigo && ids.includes(a.codigo.toLowerCase())),
  )
}

/** Código do centro de custo no texto ("2BR0405532 - Máquinas..." -> "2BR0405532"). */
const codigoCc = (s?: string) => /\b(\d[A-Z]{2}\d{7})\b/i.exec(s ?? "")?.[1]?.toUpperCase() ?? ""

/**
 * OS e requisições do Zeev ligadas ao projeto: pelo PEP, pela RC (que está nos PEPs dele) ou
 * pelo centro de custo cadastrado (o do cartão ou o do formulário). Usa a memória inteira.
 */
export function zeevDoProjeto(p: Projeto, z: Snapshots["zeev"], rcs: SapRc[]): ZeevItem[] {
  const ccs = new Set((p.centrosCusto ?? []).map(c => codigoCc(c) || c.trim().toUpperCase()).filter(Boolean))
  const numerosRc = new Set(rcs.map(r => r.rc))
  const ccDoItem = (i: ZeevItem) => [i.cc, ...(i.formulario ?? []).flatMap(b => b.campos.filter(c => /centro de custo|^cc$/i.test(c.rotulo)).map(c => c.valor)), /\bCC\s*:\s*(\S+)/i.exec(i.justificativa ?? "")?.[1]]
    .map(codigoCc).filter(Boolean)
  const vistos = new Set<string>()
  const aMao = new Set(p.zeevVinculados ?? [])
  return [...(z?.historico ?? z?.solicitacoes ?? []), ...(z?.tarefas ?? [])].filter(i => {
    const liga = aMao.has(i.id) || pepPertence(i.pep, p) || (!!i.rc && numerosRc.has(i.rc)) || ccDoItem(i).some(c => ccs.has(c))
    if (!liga || vistos.has(i.id)) return false
    vistos.add(i.id)
    return true
  })
}

export function fastDoProjeto(p: Projeto, eng: Snapshots["engv10"]): Fast | undefined {
  if (!p.fast) return undefined
  return eng?.fasts.find(f => f.numero === p.fast)
}

/** O objetivo como o EngV10 tem: a seção "Objetivo" do business case do FAST, senão o resumo dele. */
export function objetivoDoFast(f?: Fast): string {
  return (f?.businessCase?.secoes.find(x => /^objetivo/i.test(x.titulo))?.texto ?? f?.descricao ?? "").trim()
}

/**
 * Objetivos do projeto (aba do projeto e report mensal): o que foi escrito no projeto; senão o do
 * FAST no EngV10; senão a descrição do projeto. fonte diz de onde veio, para a tela mostrar.
 */
export function objetivoDoProjeto(p: Projeto, eng: Snapshots["engv10"]): { texto: string; fonte: "projeto" | "engv10" | "descricao" | "" } {
  if (p.objetivos?.trim()) return { texto: p.objetivos.trim(), fonte: "projeto" }
  const doFast = objetivoDoFast(fastDoProjeto(p, eng))
  if (doFast) return { texto: doFast, fonte: "engv10" }
  return p.descricao?.trim() ? { texto: p.descricao.trim(), fonte: "descricao" } : { texto: "", fonte: "" }
}

// --- Outlook (e-mails, agenda) e texto livre -------------------------------------------

/** Textos que identificam o projeto num assunto ou prévia: nome, código, FAST; o PEP entra por textoTemPep. */
function chavesDeTexto(p: Projeto): string[] {
  return [p.nome, p.codigo, p.fast ? `fast ${p.fast}` : "", p.fast ? `#${p.fast}` : ""]
    .map(x => (x ?? "").trim().toLowerCase()).filter(x => x.length >= 4)
}

/** O texto cita o projeto? Nome, código, FAST ou PEP (em qualquer grafia). */
export function textoCitaProjeto(texto: string | undefined, p: Projeto): boolean {
  const t = (texto ?? "").toLowerCase()
  if (!t) return false
  return chavesDeTexto(p).some(c => t.includes(c)) || textoTemPep(texto, p)
}

/** Qual projeto ativo um assunto (de reunião, e-mail) cita; o primeiro que casar. */
export function projetoDoAssunto(assunto: string | undefined, projetos: Projeto[]): Projeto | undefined {
  if (!assunto) return undefined
  return projetos.find(p => !p.arquivado && textoCitaProjeto(assunto, p))
}

/** E-mails importantes que citam o projeto no assunto ou na prévia, do mais recente para o mais antigo. */
export function emailsDoProjeto(p: Projeto, ol: Snapshots["outlook"]): EmailImportante[] {
  return (ol?.emails ?? [])
    .filter(e => textoCitaProjeto(e.assunto, p) || textoCitaProjeto(e.previa, p))
    .sort((a, b) => (b.recebido ?? "").localeCompare(a.recebido ?? ""))
}

/** Compromissos da agenda que citam o projeto no assunto, em ordem de início. */
export function compromissosDoProjeto(p: Projeto, ol: Snapshots["outlook"]): Compromisso[] {
  return (ol?.agenda ?? []).filter(c => textoCitaProjeto(c.assunto, p)).sort((a, b) => a.inicio.localeCompare(b.inicio))
}

// --- Datas -----------------------------------------------------------------

export function hojeISO(agora = new Date()): string {
  const d = new Date(agora.getTime() - agora.getTimezoneOffset() * 60000)
  return d.toISOString().slice(0, 10)
}

/** Dias inteiros de `de` até `ate` (datas ISO). */
export function diasEntre(de: string, ate: string): number {
  const a = Date.parse(de.slice(0, 10) + "T00:00:00Z")
  const b = Date.parse(ate.slice(0, 10) + "T00:00:00Z")
  return Math.round((b - a) / 86400000)
}

export function tarefaAtrasada(t: Tarefa, hoje = hojeISO()): boolean {
  return t.status !== "Feito" && !!t.prazo && t.prazo < hoje
}

// --- Tarefas sugeridas pelas pendências -----------------------------------

export interface Sugestao {
  chave: string
  titulo: string
  projetoId: string
  motivo: string
}

// Regra de documento parado/pendente: src/regras/documentos.ts (mesma na tela e no servidor, 07/12/2026).
export { DIAS_DOC_PARADO, docPendente, docParado } from "../regras/documentos.ts"
export const docsParados = (docs: GdItem[]) => docs.filter(d => docParado(d))

export function sugerirTarefas(projetos: Projeto[], snaps: Snapshots, tarefas: Tarefa[]): Sugestao[] {
  const usadas = new Set(tarefas.map(t => t.chaveOrigem).filter(Boolean))
  const out: Sugestao[] = []
  for (const p of projetos) {
    if (p.arquivado) continue
    for (const d of docsDoProjeto(p, snaps.greendocs)) {
      if ((d.diasParado ?? 0) < DIAS_DOC_PARADO || !d.comQuem || etapaEncerrada(d.etapa)) continue
      const chave = `gd:${d.item}:${d.rev ?? ""}:${d.etapa ?? ""}`
      if (usadas.has(chave)) continue
      out.push({
        chave, projetoId: p.id,
        titulo: `Cobrar ${d.comQuem}: ${d.item}${d.titulo ? ` ${d.titulo}` : ""}`,
        motivo: `${d.diasParado} dias parado em ${d.etapa ?? "aprovação"}`,
      })
    }
    for (const rc of financeiroDoProjeto(p, snaps.sap).rcsAbertas) {
      if (!rc.pendentes?.length) continue
      const chave = `sap:${rc.rc}:${rc.pendentes.join("")}`
      if (usadas.has(chave)) continue
      out.push({
        chave, projetoId: p.id,
        titulo: `Acompanhar liberação da RC ${rc.rc} (falta ${rc.pendentes.join(", ")})`,
        motivo: rc.descricao ?? "RC aguardando liberação",
      })
    }
  }
  return out
}
