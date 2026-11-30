// Programação semanal dos alocados da contratada (reunião de segunda): sugestão a partir do
// portal, combinado salvo na Central, ordem (prioridade, depois ID crescente) e o
// email no mesmo formato do de 19/10/2026. Funções puras, sem rede.

import type { AlocadoProjeto, BlocoSemana, ItemSemana, Semana, SnapshotAlocados } from "./tipos"
import { config, escaparRegex, primeiroNomeEu, urlSistema } from "@/lib/configPublica"

/** Portal dos alocados da contratada (sistemas.alocados). */
export const urlPortal = () => `${urlSistema("alocados")}/`

export const BLOCOS: { id: BlocoSemana; titulo: string }[] = [
  { id: "realizado", titulo: "Realizado" },
  { id: "semana", titulo: "Esta semana" },
  { id: "backlog", titulo: "Backlog" },
  { id: "pendencia", titulo: "Pendências e pontos de atenção" },
]

const pad = (n: number) => String(n).padStart(2, "0")
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const somar = (isoDia: string, dias: number) => { const d = new Date(`${isoDia}T12:00:00`); d.setDate(d.getDate() + dias); return iso(d) }
export const ddmm = (isoDia?: string) => (isoDia ? `${isoDia.slice(8, 10)}/${isoDia.slice(5, 7)}` : "")

/** Segunda e sexta da semana de uma data. */
export function semanaDe(d: Date | string = new Date()): { inicio: string; fim: string } {
  const x = typeof d === "string" ? new Date(`${d}T12:00:00`) : new Date(d)
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  const inicio = iso(x)
  return { inicio, fim: somar(inicio, 4) }
}
export const semanaVizinha = (inicio: string, n: number) => semanaDe(somar(inicio, 7 * n))

export const primeiroNome = (s?: string) => (s ?? "").trim().split(/\s+/)[0] ?? ""
const titulo = (s?: string) => (s ?? "").toLowerCase().replace(/(^|\s)\p{L}/gu, c => c.toUpperCase())
export const projetistaDe = (a?: AlocadoProjeto) => (a?.projetista ? titulo(a.projetista) : "A definir")

/**
 * Status do portal que corresponde ao bloco (sugerido ao mover; o usuário confirma ou troca).
 * Realizado parcial não muda o status (a OS continua andando).
 */
export function statusSugerido(bloco: BlocoSemana, parcial?: boolean): string | undefined {
  if (bloco === "realizado") return parcial ? undefined : "Concluído"
  return { semana: "Em Execução", backlog: "Em Avaliação", pendencia: "Aguardando" }[bloco]
}

/** Sempre pelo número da OS, crescente. */
export function ordenar<T extends { os: string }>(itens: T[]): T[] {
  return [...itens].sort((a, b) => Number(a.os) - Number(b.os) || a.os.localeCompare(b.os))
}

/**
 * Sugestão de uma semana a partir do portal (o usuário ajusta na tela):
 * concluída na semana anterior (segunda a domingo) = realizado; Atrasado/Aguardando = pendência;
 * o que estava combinado na semana anterior e não concluiu = realizado parcial e repete
 * nesta semana; em execução com previsão até sexta = esta semana; o resto = backlog.
 */
export function sugerir(snap: SnapshotAlocados | null, inicio: string, anterior?: Semana): ItemSemana[] {
  if (!snap) return []
  const fim = somar(inicio, 6)
  const out: ItemSemana[] = []
  const concluidos = (snap.concluidos ?? []).filter(a => naSemanaAnterior(quando(a), inicio))
  for (const a of concluidos) {
    out.push({ os: a.id, bloco: "realizado", prioridade: !!a.prioridadeValidada, situacao: `Concluído ${ddmm(quando(a))}` })
  }
  const combinadosAntes = new Map((anterior?.itens ?? []).filter(i => i.bloco === "semana").map(i => [i.os, i]))
  const prioritariasAntes = new Set((anterior?.itens ?? []).filter(i => i.prioridade).map(i => i.os))
  for (const a of snap.projetos) {
    const base = { os: a.id, prioridade: !!a.prioridadeValidada || prioritariasAntes.has(a.id) }
    if (/atrasad|aguard/i.test(a.status ?? "")) {
      out.push({ ...base, bloco: "pendencia", situacao: a.observacao ?? a.status })
      continue
    }
    // combinada antes e não concluída: repete só em "esta semana" (não entra no realizado),
    // levando a meta e a data que foram combinadas
    const antes = combinadosAntes.get(a.id)
    if (antes) {
      out.push({ ...base, bloco: "semana", meta: antes.meta || "Finalizar", data: antes.data ?? a.previsao, ...(antes.dataManual ? { dataManual: true } : {}) })
      continue
    }
    const emExecucao = /execu|processo/i.test(a.status ?? "") || new RegExp(`eng\\.? ${escaparRegex(config().contratada.nome)}`, "i").test(a.status ?? "")
    if (emExecucao && (!a.previsao || a.previsao <= fim)) out.push({ ...base, bloco: "semana", meta: "Finalizar", data: a.previsao })
    else out.push({ ...base, bloco: "backlog" })
  }
  return out
}

/**
 * Itens que a tela mostra: o combinado salvo (ou a sugestão) e, se o combinado já
 * existe, as OS novas do portal que ainda não estão nele, no backlog e marcadas.
 */
export function itensDaSemana(snap: SnapshotAlocados | null, inicio: string, salva?: Semana, anterior?: Semana): (ItemSemana & { nova?: boolean })[] {
  if (!salva) return sugerir(snap, inicio, anterior)
  // realizado é só a semana anterior: concluída fora dela (com data conhecida) sai, mesmo já salva
  const concluidoEm = new Map((snap?.concluidos ?? []).map(a => [a.id, quando(a)]))
  // e o que está para fazer na semana não aparece também como realizado parcial
  const naSemana = new Set(salva.itens.filter(i => i.bloco === "semana").map(i => i.os))
  const itens = salva.itens
    .filter(i => i.bloco !== "realizado" || i.parcial || !concluidoEm.get(i.os) || naSemanaAnterior(concluidoEm.get(i.os)!, inicio))
    .filter(i => !(i.bloco === "realizado" && i.parcial && naSemana.has(i.os)))
  const ja = new Set(salva.itens.map(i => i.os))
  const novas = (snap?.projetos ?? []).filter(a => !ja.has(a.id)).map(a => ({ os: a.id, bloco: "backlog" as const, prioridade: !!a.prioridadeValidada, nova: true }))
  return [...itens, ...novas]
}

const quando = (a: AlocadoProjeto) => a.concluidoEm ?? a.entrega ?? ""

/** A data cai entre a segunda e o domingo da semana antes de `inicio`. */
export function naSemanaAnterior(dia: string, inicio: string): boolean {
  return !!dia && dia >= somar(inicio, -7) && dia <= somar(inicio, -1)
}

export function contagem(itens: ItemSemana[]) {
  const realizado = itens.filter(i => i.bloco === "realizado")
  return {
    concluidos: realizado.filter(i => !i.parcial).length,
    parciais: realizado.filter(i => i.parcial).length,
    semana: itens.filter(i => i.bloco === "semana").length,
    backlog: itens.filter(i => i.bloco === "backlog").length,
    pendencias: itens.filter(i => i.bloco === "pendencia").length,
  }
}

/** Linhas prontas para tela, slide e email (dados do portal + combinado). */
export interface LinhaSemana extends ItemSemana {
  nome: string
  consultor: string
  solicitante: string
  projetista: string
  status?: string
  avanco?: number
  nova?: boolean
}

export function linhas(itens: (ItemSemana & { nova?: boolean })[], snap: SnapshotAlocados | null): LinhaSemana[] {
  const porId = new Map([...(snap?.concluidos ?? []), ...(snap?.projetos ?? [])].map(a => [a.id, a]))
  return ordenar(itens).map(i => {
    const a = porId.get(i.os)
    return {
      ...i,
      // a data acompanha a previsão do portal (mudada lá ou pela Central), salvo se foi ajustada à mão aqui
      ...(i.bloco === "semana" && !i.dataManual && a?.previsao ? { data: a.previsao } : {}),
      nome: a?.nome ?? `OS ${i.os}`, solicitante: a?.responsavelEmpresa ?? "", consultor: primeiroNome(a?.responsavelEmpresa),
      projetista: projetistaDe(a), status: a?.status, avanco: a?.avanco,
    }
  })
}

export const porBloco = (ls: LinhaSemana[], b: BlocoSemana) => ls.filter(l => l.bloco === b)

// --- OS abertas (sub-aba com tudo o que está aberto no portal) ------------------------------

/** Ordem dos grupos de status: o que precisa de atenção primeiro. */
export const ORDEM_STATUS = ["Atrasado", "Aguardando", "Em Execução", "Em Avaliação"]
const posStatus = (s?: string) => { const i = ORDEM_STATUS.findIndex(x => x.toLowerCase() === (s ?? "").toLowerCase()); return i < 0 ? ORDEM_STATUS.length : i }

/** Dias que a previsão já passou (0 = no prazo ou sem previsão). */
export function diasVencida(previsao: string | undefined, hoje: string): number {
  if (!previsao || previsao >= hoje) return 0
  return Math.round((Date.parse(`${hoje}T12:00:00`) - Date.parse(`${previsao}T12:00:00`)) / 86400000)
}

export interface LinhaOs {
  a: AlocadoProjeto
  /** onde a OS está na programação desta semana; undefined = fora da programação */
  naSemana?: BlocoSemana
  vencida: number
  solicitante: string
  projetista: string
  /** marcada no portal ou na programação da semana */
  prioridade: boolean
}

/** Todas as OS abertas do portal, pelo número da OS. */
export function osAbertas(snap: SnapshotAlocados | null, itensSemana: ItemSemana[], hoje: string): LinhaOs[] {
  // a mesma OS pode estar em "realizado" (parcial) e "semana": vale o que vem depois na semana
  const peso: Record<BlocoSemana, number> = { pendencia: 3, semana: 2, realizado: 1, backlog: 0 }
  const bloco = new Map<string, BlocoSemana>()
  for (const i of itensSemana) if (!bloco.has(i.os) || peso[i.bloco] > peso[bloco.get(i.os)!]) bloco.set(i.os, i.bloco)
  const prioritarias = new Set(itensSemana.filter(i => i.prioridade).map(i => i.os))
  return (snap?.projetos ?? []).map(a => ({
    a, naSemana: bloco.get(a.id), vencida: diasVencida(a.previsao, hoje),
    solicitante: a.responsavelEmpresa ?? "", projetista: projetistaDe(a), prioridade: !!a.prioridadeValidada || prioritarias.has(a.id),
  })).sort((x, y) => Number(x.a.id) - Number(y.a.id) || x.a.id.localeCompare(y.a.id))
}

export function contagemOs(ls: LinhaOs[]) {
  const porStatus = new Map<string, number>()
  for (const l of ls) porStatus.set(l.a.status ?? "Sem status", (porStatus.get(l.a.status ?? "Sem status") ?? 0) + 1)
  return {
    total: ls.length,
    porStatus: [...porStatus.entries()].sort((a, b) => posStatus(a[0]) - posStatus(b[0])),
    vencidas: ls.filter(l => l.vencida > 0).length,
    prioridade: ls.filter(l => l.prioridade).length,
    fora: ls.filter(l => !l.naSemana || l.naSemana === "backlog").length,
  }
}

/** Linhas agrupadas por projetista ("A definir" por último); a ordem da OS dentro do grupo se mantém. */
export function porProjetista(ls: LinhaSemana[]): [string, LinhaSemana[]][] {
  const m = new Map<string, LinhaSemana[]>()
  for (const l of ls) m.set(l.projetista, [...(m.get(l.projetista) ?? []), l])
  return [...m.entries()].sort(([a], [b]) => (a === "A definir" ? 1 : b === "A definir" ? -1 : a.localeCompare(b, "pt-BR")))
}
/** Mesma ordem do agrupamento, em lista corrida (para o slide, que tem a coluna Projetista). */
export const emOrdemDeProjetista = (ls: LinhaSemana[]) => porProjetista(ls).flatMap(([, g]) => g)

const esc = (s?: string | number) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
export const situacaoTexto = (l: LinhaSemana) => [l.situacao, l.feito && `Feito: ${l.feito}`, l.falta && `Falta: ${l.falta}`].filter(Boolean).join(". ")

/** Email da programação, no formato do de 19/10/2026 (sem emoji). Vira rascunho ou é copiado. */
export function montarEmail(ls: LinhaSemana[], inicio: string, fim: string) {
  const periodo = `${ddmm(inicio)} a ${ddmm(fim)}/${inicio.slice(0, 4)}`
  const contratada = config().contratada.nome
  const assunto = `Programação Semanal: Projetos Alocados/${contratada} (${periodo})`
  const c = contagem(ls)
  const envolvidos = [...new Set(ls.map(l => l.solicitante).filter(Boolean))]
  const projetistas = [...new Set(ls.map(l => l.projetista).filter(p => p !== "A definir"))]
  const th = (t: string) => `<th style="border:1px solid #C9D3C5;padding:4px 8px;background:#16874A;color:#FFFFFF;text-align:left">${esc(t)}</th>`
  const td = (t?: string | number, extra = "") => `<td style="border:1px solid #C9D3C5;padding:4px 8px;${extra}">${esc(t)}</td>`
  const prio = (l: LinhaSemana) => (l.prioridade ? "Prioridade" : "")
  const agrupado = (lista: LinhaSemana[], cols: number, linha: (l: LinhaSemana) => string) =>
    porProjetista(lista).map(([proj, g]) => `<tr><td colspan="${cols}" style="border:1px solid #C9D3C5;padding:4px 8px;background:#F3F6F1;color:#16874A;font-weight:bold">${esc(proj.toUpperCase())}</td></tr>` + g.map(linha).join("")).join("")
  const tabela = (cab: string[], corpo: string) => `<table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:10pt;margin:0 0 14px">` +
    `<tr>${cab.map(th).join("")}</tr>${corpo}</table>`
  const h3 = (t: string) => `<p style="margin:18px 0 6px"><b>${esc(t)}</b></p>`
  const p = (t: string) => `<p style="margin:0 0 10px">${t}</p>`

  const real = porBloco(ls, "realizado"), sem = porBloco(ls, "semana"), back = porBloco(ls, "backlog"), pend = porBloco(ls, "pendencia")
  const partes = [
    p(`<b>Envolvidos:</b> ${esc(envolvidos.join(", "))}<br><b>Projetistas:</b> ${esc(projetistas.join(", "))}`),
    p("Prezados,"),
    p(`Segue a programação semanal dos projetos sob a engenharia dos alocados (${esc(contratada)}), consolidando o que foi realizado, o previsto para esta semana, o backlog para as próximas semanas e os pontos pendentes.`),
    ...(real.length ? [h3("Realizado"), tabela(["ID", "Projeto", "Solicitante", "Prioridade", "Situação"],
      agrupado(real, 5, l => `<tr>${td(l.os, "font-weight:bold")}${td(l.nome)}${td(l.consultor)}${td(prio(l))}${td(situacaoTexto(l), `font-weight:bold;color:${l.parcial ? "#B7791F" : "#16874A"}`)}</tr>`))] : []),
    ...(sem.length ? [h3(`Previsto para esta semana (${ddmm(inicio)} a ${ddmm(fim)})`), tabela(["ID", "Projeto", "Solicitante", "Prioridade", "Meta", "Data"],
      agrupado(sem, 6, l => `<tr>${td(l.os, "font-weight:bold")}${td(l.nome)}${td(l.consultor)}${td(prio(l))}${td(l.meta)}${td(l.data ? ddmm(l.data) : "A definir")}</tr>`))] : []),
    ...(back.length ? [h3("Backlog (próximas semanas)"), tabela(["ID", "Projeto", "Solicitante", "Prioridade"],
      agrupado(back, 4, l => `<tr>${td(l.os, "font-weight:bold")}${td(l.nome)}${td(l.consultor)}${td(prio(l))}</tr>`)),
      p("As datas do backlog serão definidas na reunião de planejamento da sprint.")] : []),
    ...(pend.length ? [h3("Pendências e pontos de atenção"), tabela(["ID", "Projeto", "Solicitante", "Situação"],
      agrupado(pend, 4, l => `<tr>${td(l.os, "font-weight:bold")}${td(l.nome)}${td(l.consultor)}${td(situacaoTexto(l))}</tr>`))] : []),
    p(`<b>Resumo:</b> ${c.concluidos} concluídos · ${c.parciais} parciais · ${c.semana} previstos para esta semana · ${c.backlog} no backlog · ${c.pendencias} com pendência.`),
    p("Fico à disposição para os alinhamentos necessários."),
    p(`Atenciosamente,<br>${esc(primeiroNomeEu())}<br>Engenharia / Gestão de Projetos, ${esc(config().empresa.nome)}`),
  ]
  const html = `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt;color:#1A1A1A">${partes.join("")}</div>`
  const linhaTxt = (l: LinhaSemana, extra: string) => `- ${l.os} "${l.nome}" | ${l.consultor} | ${l.projetista}${l.prioridade ? " | Prioridade" : ""}${extra ? ` | ${extra}` : ""}`
  const texto = [
    assunto, "", "Prezados,", "",
    `Segue a programação semanal dos projetos sob a engenharia dos alocados (${contratada}).`, "",
    ...(real.length ? ["REALIZADO", ...real.map(l => linhaTxt(l, situacaoTexto(l))), ""] : []),
    ...(sem.length ? [`ESTA SEMANA (${ddmm(inicio)} a ${ddmm(fim)})`, ...sem.map(l => linhaTxt(l, [l.meta, l.data ? ddmm(l.data) : "A definir"].filter(Boolean).join(", "))), ""] : []),
    ...(back.length ? ["BACKLOG", ...back.map(l => linhaTxt(l, "")), ""] : []),
    ...(pend.length ? ["PENDÊNCIAS", ...pend.map(l => linhaTxt(l, situacaoTexto(l))), ""] : []),
    `Resumo: ${c.concluidos} concluídos, ${c.parciais} parciais, ${c.semana} esta semana, ${c.backlog} no backlog, ${c.pendencias} com pendência.`,
    "", "Atenciosamente,", primeiroNomeEu(),
  ].join("\n")
  return { assunto, html, texto, para: "" }
}
