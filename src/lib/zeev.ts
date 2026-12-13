// Aba Zeev: memória de todos os processos e, nas compras, a cadeia
// Zeev -> RC -> pedido, cruzando a RC da solicitação com o snapshot do SAP.

import type { SapPedido, SapRc, SnapshotSap, ZeevItem } from "./tipos"
import { urlSistema } from "@/lib/configPublica"
import { processoDeCompra, processoIgnorado } from "../regras/zeev.ts"

export interface Cadeia {
  rc?: string
  /** itens da RC no SAP (uma RC pode ter vários) */
  itensRc: SapRc[]
  situacaoRc?: string
  pedidos: SapPedido[]
  /** pedido citado na RC mas sem valor no PEP (não está nas partidas) */
  pedidosSoNumero: string[]
  /** descritivo da RC no SAP (texto breve) */
  descricaoSap?: string
  /** fornecedor do pedido (ou o da RC) no SAP */
  empresa?: string
}

/** Descritivo da compra: o do formulário do Zeev; se não houver, o texto breve da RC no SAP. */
// justificativa que começa com "Solicitante: ... Projeto: ..." é cabeçalho, não diz o que é a compra: aí valem os itens
const soCabecalho = (s?: string) => !s || /^\s*solicitante\s*:/i.test(s)
export const descritivoDaCompra = (z: ZeevItem, c?: Cadeia) =>
  (soCabecalho(z.descritivo) ? z.itens || c?.descricaoSap || z.descritivo : z.descritivo) || c?.descricaoSap || ""

/** Processos que não interessam (pedido do usuário): emails para visitantes, acesso visitantes e OPA (observações de práticas ambientais). */
export const ignorado = (z: ZeevItem) => processoIgnorado(z.processo)

export const ehOs = (z: ZeevItem) => /ordem de servi[cç]o|\bOS\b/i.test(z.processo ?? "")

export const ehCompra = (z: ZeevItem) => processoDeCompra(z.processo)

/** Situação da RC para a linha da cadeia. */
export function situacaoRc(itens: SapRc[]): string | undefined {
  if (!itens.length) return undefined
  if (itens.every(i => i.eliminada)) return "eliminada"
  if (itens.some(i => i.pedido)) return "com pedido"
  const pend = itens.find(i => (i.pendentes?.length ?? 0) > 0)
  if (pend) return pend.aguardando ? `aguardando ${pend.aguardando}` : `aguardando liberação ${pend.pendentes?.join(", ")}`
  return "liberada"
}

export function cadeia(z: ZeevItem, sap: SnapshotSap | null): Cadeia {
  const rc = z.rc || undefined
  if (!rc || !sap) return { rc, itensRc: [], pedidos: [], pedidosSoNumero: [] }
  const itensRc = sap.rcs.filter(r => r.rc === rc)
  const numeros = new Set(itensRc.map(i => i.pedido).filter(Boolean) as string[])
  const pedidos = (sap.pedidos ?? []).filter(p => p.rcs?.includes(rc) || numeros.has(p.pedido))
  const comValor = new Set(pedidos.map(p => p.pedido))
  const empresa = pedidos.find(p => p.fornecedor)?.fornecedor ?? itensRc.find(i => i.fornecedor)?.fornecedor
  return {
    rc, itensRc, situacaoRc: situacaoRc(itensRc), pedidos, pedidosSoNumero: [...numeros].filter(n => !comValor.has(n)),
    descricaoSap: itensRc[0]?.descricao, empresa,
  }
}

/**
 * Datas da tarefa sempre em dia/mês. Coletas antigas gravaram mês/dia (o MCP invertia):
 * "2024-31-10" e prazo "11/01/2024" (= 1º de novembro). Mês > 12 denuncia a troca, e o
 * prazo, que veio no mesmo formato, troca junto. Dias recalculados quando faltam.
 */
export function datasDaTarefa(t: ZeevItem, hoje: string) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t.desde ?? "")
  const trocada = !!iso && Number(iso[2]) > 12
  const desde = iso && trocada ? `${iso[1]}-${iso[3]}-${iso[2]}` : t.desde
  const p = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t.prazo ?? "")
  const prazo = p && (trocada || Number(p[2]) > 12) ? `${p[2]}/${p[1]}/${p[3]}` : t.prazo
  const dias = t.dias ?? (desde && /^\d{4}-\d{2}-\d{2}$/.test(desde) ? Math.round((Date.parse(hoje) - Date.parse(desde)) / 86400000) : undefined)
  return { desde, prazo, dias }
}

/** Relatório "minhas solicitações" do Zeev (sistemas.zeev). */
export const urlZeev = () => `${urlSistema("zeev")}/report/my`
/** Link da própria solicitação quando a coleta já leu o relatório; senão a lista do Zeev. */
export const linkZeev = (z: ZeevItem) => (/\/2\.0\/audit/.test(z.url ?? "") ? z.url! : urlZeev())

export type FiltroSituacao = "todas" | "andamento" | "finalizadas"

/** Cada tipo de processo tem a sua aba: OS, requisição de compra e o resto. */
export type GrupoZeev = "os" | "rc" | "outros"
export const grupoDe = (z: ZeevItem): GrupoZeev => (ehOs(z) ? "os" : ehCompra(z) ? "rc" : "outros")
/** Os grupos da lista do Zeev, na ordem da tela: a tela geral e a aba do projeto usam a mesma lista (04/12/2026). */
export const GRUPOS_ZEEV: { id: GrupoZeev; rotulo: string }[] = [
  { id: "os", rotulo: "Ordens de Serviço" },
  { id: "rc", rotulo: "Requisições de Compra" },
  { id: "outros", rotulo: "Outros processos" },
]
/** Filtro de processo lembrado só vale se o processo existir na lista (senão a lista some sem botão para limpar). */
export const processoValido = (processo: string, processos: string[]) => (processos.includes(processo) ? processo : "")
/** Grupos que têm solicitação na lista dada (dentro do projeto só aparecem esses), com quantas em andamento e no total. */
export function gruposComItens(lista: ZeevItem[]) {
  return GRUPOS_ZEEV.map(g => {
    const itens = lista.filter(z => grupoDe(z) === g.id)
    return { ...g, total: itens.length, emAndamento: itens.filter(z => z.aberta !== false).length }
  }).filter(g => g.total > 0)
}

/**
 * Fechada no Zeev de verdade: aberta=false sem a marca de situação desconhecida (08/12/2026). A sem resposta do
 * Zeev há mais de 7 dias também tem aberta=false (sai do andamento), mas não é "finalizada" nem "concluída".
 */
export const finalizada = (z: ZeevItem) => z.aberta === false && !z.situacaoDesconhecidaDesde

/**
 * Selo da situação (aba Zeev): em andamento, cancelada/reprovada (perigo), fechada (ok) ou, desde 08/12/2026,
 * sem resposta do Zeev (aviso, com o dia em que foi vista pela última vez no título).
 */
export function seloSituacao(z: ZeevItem): { texto: string; tom: "andamento" | "perigo" | "ok" | "aviso"; titulo?: string } {
  if (z.aberta !== false) return { texto: "Em andamento", tom: "andamento" }
  if (z.situacaoDesconhecidaDesde) return { texto: z.situacao || "Situação desconhecida", tom: "aviso", titulo: `Não foi mais vista no Zeev desde ${z.situacaoDesconhecidaDesde.slice(5, 10).split("-").reverse().join("/")}; saiu do andamento até a coleta conseguir conferir` }
  return { texto: z.situacao || "Finalizada", tom: /cancel|reprov|falta/i.test(z.situacao ?? "") ? "perigo" : "ok" }
}

/** Tudo o que a busca da aba Zeev procura numa solicitação (a tabela padrão usa o mesmo texto na coluna Nº). */
export const textoDaBusca = (z: ZeevItem) => [z.id, z.processo, z.titulo, z.etapa, z.comQuem, z.rc, z.pep, z.descritivo, z.empresa, ...Object.values(z.dados ?? {}),
  ...(z.formulario ?? []).flatMap(b => b.campos.map(c => c.valor))].map(x => String(x ?? "")).join(" ")

export function filtrar(lista: ZeevItem[], { texto = "", processo = "", situacao = "todas" as FiltroSituacao, soCompras = false, grupo = undefined as GrupoZeev | undefined } = {}) {
  const t = texto.trim().toLowerCase()
  return lista
    .filter(z => !processo || z.processo === processo)
    .filter(z => !grupo || grupoDe(z) === grupo)
    .filter(z => situacao === "todas" || (situacao === "andamento" ? z.aberta !== false : finalizada(z)))
    .filter(z => !soCompras || ehCompra(z))
    .filter(z => !t || textoDaBusca(z).toLowerCase().includes(t))
    .sort((a, b) => Number(b.id) - Number(a.id))
}

/** Valor do primeiro campo do formulário (qualquer bloco) cujo rótulo casa. */
export const campo = (z: ZeevItem, re: RegExp) =>
  (z.formulario ?? []).flatMap(b => b.campos).find(c => re.test(c.rotulo) && c.valor)?.valor ?? ""

const nf = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/**
 * Número decimal como o Zeev às vezes guarda, em pt-BR: "6992097.1899999995" -> "6.992.097,19".
 * O que já vem formatado ("76.000,00") e inteiro (contrato, código, RC) fica como está.
 */
export function numeroBR(s?: string): string {
  const t = String(s ?? "").trim()
  return /^-?\d+\.\d+$/.test(t) && !/^\d{1,3}(\.\d{3})+$/.test(t) ? nf.format(Number(t)) : t
}
/** Valor em reais para a tela ("R$ 76.000,00"); inteiro vira valor; vazio fica vazio. */
export function reais(s?: string) {
  const t = String(s ?? "").replace(/^R\$\s*/, "").trim()
  const n = /^-?\d+$/.test(t) ? nf.format(Number(t)) : numeroBR(t)
  return n && /^-?[\d.,]+$/.test(n) ? `R$ ${n}` : n
}

export const primeiraLinha = (s?: string) => String(s ?? "").split("\n").map(l => l.trim()).find(Boolean) ?? ""

/** "T03 - Elaborar proposta" -> { codigo: "T03", nome: "Elaborar proposta" }. */
export function partesEtapa(etapa?: string) {
  const m = /^\s*((?:TS|SP|T)\s*\d+)\s*-?\s*(.*)$/i.exec(etapa ?? "")
  return m ? { codigo: m[1].replace(/\s+/g, "").toUpperCase(), nome: m[2] || etapa || "" } : { codigo: "", nome: etapa ?? "" }
}

/** Etapa em que o processo está: a aberta do relatório (com prazo e atraso) ou a do cartão. */
export function etapaAtual(z: ZeevItem) {
  const aberta = [...(z.etapasZeev ?? [])].reverse().find(e => e.aberta)
  const nome = aberta?.etapa ?? z.etapa ?? ""
  return { ...partesEtapa(nome), comQuem: aberta?.quem ?? z.comQuem, desde: aberta?.inicio?.slice(0, 10), prazo: aberta?.prazo?.slice(0, 10), atrasada: !!aberta?.atrasada }
}

/** O que a aba de OS mostra de cada uma. */
export function resumoOs(z: ZeevItem) {
  return {
    servico: campo(z, /^Descri[cç][aã]o do servi[cç]o/i) || z.descritivo || z.titulo || "",
    projeto: campo(z, /^Descri[cç][aã]o simplificada do projeto/i) || (z.descritivo ? z.justificativa : "") || "",
    area: campo(z, /^[ÁA]rea de execu/i),
    cc: campo(z, /^Centro de Custo$/i),
    contratada: z.empresa || campo(z, /^Nome da empresa/i).replace(/^\d+\s*-\s*/, ""),
    estimativa: reais(campo(z, /^Estimativa de Custo/i) || z.estimativa),
    proposta: reais(campo(z, /^Valor total da proposta/i)),
    contrato: campo(z, /^N[uú]mero de contrato/i),
    rc: z.rc || campo(z, /^N[uú]mero da RC/i).replace(/\D/g, ""),
    pedido: campo(z, /^N[uú]mero do pedido/i),
  }
}

// --- Tempo das etapas (SLA) ---------------------------------------------------

const diasEntreDatas = (de?: string, ate?: string) => (de && ate ? Math.max(0, Math.round((Date.parse(ate.slice(0, 10)) - Date.parse(de.slice(0, 10))) / 86400000)) : undefined)

/**
 * Quanto cada etapa (por tipo e código T) costuma levar: mediana das etapas já concluídas
 * no histórico. Etapa com menos de 3 ocorrências fica de fora (média de 1 caso não diz nada).
 */
export function tempoTipicoEtapas(historico: ZeevItem[]) {
  const m = new Map<string, number[]>()
  for (const z of historico) for (const e of z.etapasZeev ?? []) {
    const { codigo } = partesEtapa(e.etapa)
    const d = diasEntreDatas(e.inicio, e.fim)
    if (!codigo || e.aberta || d === undefined) continue
    const k = `${grupoDe(z)}|${codigo}`
    m.set(k, [...(m.get(k) ?? []), d])
  }
  const out = new Map<string, { mediana: number; casos: number }>()
  for (const [k, ds] of m) {
    if (ds.length < 3) continue
    const s = [...ds].sort((a, b) => a - b)
    out.set(k, { mediana: s[Math.floor(s.length / 2)], casos: s.length })
  }
  return out
}

/** Etapa aberta acima do normal: há mais dias que a mediana daquela etapa (e pelo menos 2 dias a mais). */
export function etapaAcimaDoNormal(z: ZeevItem, tipico: ReturnType<typeof tempoTipicoEtapas>, hoje: string) {
  const e = etapaAtual(z)
  const t = e.codigo ? tipico.get(`${grupoDe(z)}|${e.codigo}`) : undefined
  const dias = diasEntreDatas(e.desde, hoje)
  if (!t || dias === undefined) return null
  return { dias, mediana: t.mediana, casos: t.casos, acima: dias > t.mediana && dias - t.mediana >= 2 }
}

// --- Contratos (saldo por contratada) --------------------------------------------

const numero = (s?: string) => {
  const t = String(s ?? "").trim()
  if (!t) return undefined
  const n = /,/.test(t) ? Number(t.replace(/\./g, "").replace(",", ".")) : Number(t)
  return Number.isFinite(n) ? n : undefined
}

export interface ContratoZeev { contrato: string; contratada: string; limite?: number; compromissado?: number; saldo?: number; atualizadoPor: string; os: { id: string; aberta: boolean; desconhecida?: true; servico: string; valor?: number }[] }

/**
 * Contratos das OS: o saldo mais recente (da OS de número maior que tem o campo) e as OS
 * que usam cada contrato. "Novo saldo" já desconta a OS; "Saldo do contrato" é antes dela.
 */
export function contratosDasOs(historico: ZeevItem[]): ContratoZeev[] {
  const m = new Map<string, ContratoZeev>()
  for (const z of [...historico].filter(ehOs).sort((a, b) => Number(a.id) - Number(b.id))) {
    const contrato = campo(z, /^N[uú]mero de contrato/i)
    if (!contrato) continue
    const c = m.get(contrato) ?? { contrato, contratada: "", atualizadoPor: z.id, os: [] }
    const r = resumoOs(z)
    c.contratada = r.contratada || c.contratada
    const limite = numero(campo(z, /^Limite contrato/i))
    const comp = numero(campo(z, /^Novo valor compromissado/i)) ?? numero(campo(z, /^Valor compromissado/i))
    const saldo = numero(campo(z, /^Novo saldo/i)) ?? numero(campo(z, /^Saldo do contrato/i))
    if (limite !== undefined || saldo !== undefined) {
      c.limite = limite ?? c.limite
      c.compromissado = comp ?? c.compromissado
      c.saldo = saldo ?? c.saldo
      c.atualizadoPor = z.id
    }
    c.os.push({ id: z.id, aberta: z.aberta !== false, ...(z.situacaoDesconhecidaDesde ? { desconhecida: true as const } : {}), servico: primeiraLinha(r.servico), valor: numero(campo(z, /^Valor total da proposta/i)) ?? numero(campo(z, /^Estimativa de Custo/i)) })
    m.set(contrato, c)
  }
  // o que tem menos saldo (em proporção do limite) primeiro
  const folga = (c: ContratoZeev) => (c.saldo !== undefined && c.limite ? c.saldo / c.limite : Infinity)
  return [...m.values()].sort((a, b) => folga(a) - folga(b))
}

// --- Itens repetidos na proposta (LPU) -------------------------------------------

/** Índices das linhas repetidas (mesmo texto em todas as colunas) de uma tabela do formulário. */
export function linhasRepetidas(linhas: string[][]): Set<number> {
  const vistos = new Map<string, number>()
  const rep = new Set<number>()
  linhas.forEach((l, i) => {
    const k = l.join("|").toLowerCase()
    if (vistos.has(k)) { rep.add(i); rep.add(vistos.get(k)!) } else vistos.set(k, i)
  })
  return rep
}

/** O que a aba de requisições de compra mostra de cada uma. */
export function resumoRc(z: ZeevItem, c?: Cadeia) {
  const tipo = campo(z, /^Tipo de requisi/i) || z.dados?.["Tipo de requisição"] || z.titulo || ""
  const cc = campo(z, /^(CC|Centro de custo)$/i) || /\bCC\s*:\s*(\S+)/i.exec(z.justificativa || campo(z, /^Justificativa/i))?.[1] || ""
  return {
    tipo, tipoCodigo: /^(Z[A-Z]{3})\b/.exec(tipo)?.[1] ?? "",
    oQue: primeiraLinha(descritivoDaCompra(z, c)),
    total: reais(campo(z, /^Total dos servi[cç]os/i) || campo(z, /^Total materiais/i) || z.estimativa),
    cc,
    comprador: campo(z, /^Grupo de compradores/i),
    periodo: [campo(z, /^Data de in[ií]cio do servi/i), campo(z, /^Data de t[eé]rmino do servi/i)].filter(Boolean).join(" a "),
  }
}
