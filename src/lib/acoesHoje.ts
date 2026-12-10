// Tela Hoje, parte de baixo (redesenho de 28/11/2026): "O que pede ação" junta RCs, Zeev, GreenDocs e
// To-do numa lista só, do mais parado para o mais recente, e agrupa por pessoa/área ou por sistema.
// Puro, sobre o que a Hoje já calculava (rcsDoHoje, zeevDoHoje, documentosDoUsuario, tarefas).
// Cobrança: um rascunho por pessoa ou área com a tabela dos itens dela (montarCobrancaAcoes).

import type { Descarte, GdItem, Pessoa, Projeto, Snapshots, Tarefa } from "./tipos"
import { rcsDoHoje, zeevDoHoje } from "./hoje"
import { emailsDe } from "./pessoas"
import { linhaRetomando, type CobrancaAnterior } from "./cobranca"
import { data, dinheiroUsd, formatValor, textoUsd } from "./format"
import { compararRcPedido, valorMudou } from "./valorPedido"
import { diasEntre, documentosDoUsuario, parDaRc, tarefaAtrasada } from "./vinculos"
import { rotaDoc, rotaRc, rotaZeev } from "./links"
import { config, regexPrimeiroNome } from "@/lib/configPublica"
import { pedidosAbertos, quandoVisita, type PedidoVisita } from "./orientacoes"

export type TipoAcao = "rc" | "zeev" | "gd" | "todo" | "email" | "visita"
export const NOME_TIPO: Record<TipoAcao, string> = { rc: "RC", zeev: "Zeev", gd: "GreenDocs", todo: "To-do", email: "Email", visita: "Visita" }

/** o usuário, pelo primeiro nome de pessoas.eu (tarefa com ele de responsável continua "com você") */
const eu = () => regexPrimeiroNome(config().pessoas.eu)

export interface Acao {
  chave: string
  tipo: TipoAcao
  codigo: string
  titulo: string
  projeto?: string
  /** etapa ou situação, em poucas palavras */
  situacao: string
  /** quem segura: pessoa(s) ou área; vazio = com você */
  com?: string
  comVoce: boolean
  /** com uma área (Suprimentos, etapa de liberação sem nome) e não com uma pessoa */
  area: boolean
  /** dias parado na situação atual (To-do: dias de atraso) */
  dias?: number
  /** valor da RC: US$ (do SAP ou pela PTAX do dia) e o R$ original; a tela mostra US$ com R$ no mouse (30/11/2026) */
  valor?: { usd?: number; brl?: number }
  /** etapas de liberação da RC: feitas e que faltam */
  etapas?: { feitas: string[]; faltam: string[] }
  prazo?: string
  /** para onde o clique leva (hash) */
  rota?: string
  tarefa?: Tarefa
}

const nomeProprio = (s: string) => s.trim().toLowerCase().replace(/(^|\s)\p{L}/gu, c => c.toUpperCase())

/** "GE com Ana Maria Souza" -> pessoa; "GE" sozinho -> área GE. */
function quemLibera(aguardando?: string, pendentes?: string[]) {
  const m = /^\s*([A-Z0-9]{2})?\s*com\s+(.+)$/i.exec(aguardando ?? "")
  if (m?.[2]) return { com: nomeProprio(m[2]), area: false, etapa: m[1] ?? pendentes?.[0] }
  const etapa = pendentes?.[0] ?? aguardando?.trim()
  return { com: etapa ? `Liberação ${etapa}` : "Liberação", area: true, etapa }
}

/** A ação de uma tarefa (To-do da Hoje e Cobrar dos combinados da aba Notas); "dias" = dias de atraso. */
export function acaoDaTarefa(t: Tarefa, nomeProjeto: Map<string, string>, hoje: string): Acao {
  const atraso = tarefaAtrasada(t, hoje) && t.prazo ? diasEntre(t.prazo, hoje) : undefined
  // delegada (29/11/2026): com quem é o responsável, e ganha Cobrar
  const delegada = t.responsavel && !eu().test(t.responsavel) ? t.responsavel : undefined
  return { chave: `todo:${t.id}`, tipo: "todo", codigo: "", titulo: t.titulo, projeto: t.projetoId ? nomeProjeto.get(t.projetoId) : undefined, situacao: t.prazo ? `prazo ${data(t.prazo)}` : "sem prazo", com: delegada, comVoce: !delegada, area: false, dias: atraso, prazo: t.prazo, tarefa: t }
}

export function acoesDoHoje({ projetos, snaps, tarefas, hoje, descartes = [], visitas = [] }: { projetos: Projeto[]; snaps: Snapshots; tarefas: Tarefa[]; hoje: string; descartes?: Pick<Descarte, "tipo" | "chave">[]; visitas?: PedidoVisita[] }): Acao[] {
  const out: Acao[] = []
  const nomeProjeto = new Map(projetos.map(p => [p.id, p.nome]))

  // RCs dos projetos ativos que ainda não viraram pedido
  const rcs = rcsDoHoje(projetos, snaps.sap, hoje)
  for (const r of rcs.esperando) {
    const q = quemLibera(r.aguardando, r.pendentes)
    out.push({
      chave: `rc:${r.rc}:${r.item ?? ""}`, tipo: "rc", codigo: `RC ${r.rc}`, titulo: r.descricao || "sem descrição", projeto: r.projeto.nome,
      situacao: `esperando liberação${q.etapa ? ` ${q.etapa}` : ""}`, com: q.com, comVoce: false, area: q.area, dias: r.dias,
      valor: r.valor !== undefined ? parDaRc(r, snaps.sap?.cambio?.usdBrl) : undefined, etapas: { feitas: r.liberadas ?? [], faltam: r.pendentes ?? [] }, rota: rotaRc(r.rc),
    })
  }
  for (const r of rcs.semPedido) {
    out.push({
      chave: `rc:${r.rc}:${r.item ?? ""}`, tipo: "rc", codigo: `RC ${r.rc}`, titulo: r.descricao || "sem descrição", projeto: r.projeto.nome,
      situacao: `${r.emCotacao ? "em cotação" : "liberada"}, sem pedido`, com: "Suprimentos", comVoce: false, area: true, dias: r.dias,
      valor: r.valor !== undefined ? parDaRc(r, snaps.sap?.cambio?.usdBrl) : undefined, etapas: { feitas: r.liberadas ?? [], faltam: [] }, rota: rotaRc(r.rc),
    })
  }

  // pedido de RC ainda não liberado no SAP (09/12/2026): fica até a liberação final
  for (const p of rcs.pedidoEmAprovacao) {
    const l = p.liberacao
    const q = quemLibera(l.aguardando, l.pendentes)
    const r0 = p.rcs[0]
    // valor que vale é o do pedido (10/12/2026): diferente da RC, a situação diz quanto mudou
    const cmp = compararRcPedido(p.rcs, snaps.sap?.statusPedidos?.[p.pedido])
    const mudou = valorMudou(cmp) ? `; valor do pedido ${formatValor(cmp!.pedido.valor, cmp!.pedido.moeda)}, a RC era ${formatValor(cmp!.rc.valor, cmp!.rc.moeda)}` : ""
    const valorPed = cmp ? { valor: cmp.pedido.valor, moeda: cmp.pedido.moeda } : { valor: p.valor, moeda: p.moeda }
    out.push({
      chave: `pedido:${p.pedido}`, tipo: "rc", codigo: `RC ${p.rcs.map(r => r.rc).join(", ")}`, titulo: r0.descricao || "sem descrição", projeto: p.projeto.nome,
      situacao: l.memorizado ? `virou pedido ${p.pedido}, memorizado (salvo incompleto)` : `virou pedido ${p.pedido}, em aprovação${q.etapa ? ` ${q.etapa}` : ""}${mudou}`,
      com: l.memorizado ? "Suprimentos" : q.com, comVoce: false, area: l.memorizado ? true : q.area, dias: r0.dias,
      valor: valorPed.valor !== undefined ? parDaRc({ ...r0, valor: valorPed.valor, moeda: valorPed.moeda }, snaps.sap?.cambio?.usdBrl) : undefined,
      etapas: { feitas: l.liberadas ?? [], faltam: l.pendentes ?? [] }, rota: rotaRc(r0.rc),
    })
  }

  // Zeev: na minha caixa (com você) e minhas solicitações andando com outros
  const z = zeevDoHoje(snaps.zeev, hoje)
  const numero = (processo: string | undefined, id: string) => `${/ordem de servi|\bOS\b/i.test(processo ?? "") ? "OS" : "Zeev"} #${id}`
  for (const l of z.comigo) out.push({ chave: `zeev:${l.z.id}`, tipo: "zeev", codigo: numero(l.z.processo, l.z.id), titulo: l.descricao, situacao: l.etapa || "na sua caixa", comVoce: true, area: false, dias: l.dias, prazo: l.prazo, rota: rotaZeev(l.z.id) })
  for (const g of z.comigoRotina) {
    const i = g.itens[0]
    out.push({ chave: `zeev-rotina:${g.rotulo}`, tipo: "zeev", codigo: `${g.itens.length}×`, titulo: g.rotulo.replace(/^Processo observações de práticas ambientais - /i, ""), situacao: "rotina na sua caixa", comVoce: true, area: false, dias: i.dias, rota: rotaZeev(i.z.id) })
  }
  for (const l of z.andando) {
    const com = l.comQuem ? l.comQuem.split(",").map(nomeProprio).join(", ") : l.empresa ? nomeProprio(l.empresa) : undefined
    // sem responsável identificado: não é "com você" (é solicitação sua andando com outros) e não há a quem cobrar (29/11/2026)
    const situacao = `${l.etapa || "em andamento"}${com ? "" : ", sem responsável identificado"}`
    out.push({ chave: `zeev:${l.z.id}`, tipo: "zeev", codigo: numero(l.z.processo, l.z.id), titulo: l.descricao, situacao, com, comVoce: false, area: !l.comQuem && !!l.empresa, dias: l.dias, prazo: l.prazo, rota: rotaZeev(l.z.id) })
  }

  // GreenDocs: comigo (A) e termos que criei (B)
  const { meusDocs } = documentosDoUsuario(projetos, snaps.greendocs)
  for (const d of meusDocs as GdItem[]) {
    const comigo = d.bloco === "A"
    out.push({
      chave: `gd:${d.docId ?? d.item}:${d.rev ?? ""}`, tipo: "gd", codigo: `${d.item}${d.rev ? ` rev ${d.rev}` : ""}`, titulo: d.titulo || d.item,
      projeto: d.projeto && d.projeto !== "Multi Projetos" ? d.projeto : undefined,
      situacao: (d.etapa ?? "").replace(/^\[(DE|DOC)\]\s*/, "").replace(/^Aprovação Adicional /, "aprovação de ") + (d.tipo ? ` (${d.tipo})` : ""),
      com: comigo ? undefined : d.comQuem, comVoce: comigo || !d.comQuem, area: false, dias: d.diasParado, rota: d.docId !== undefined ? rotaDoc(d.docId) : undefined,
    })
  }

  // To-do: as abertas; "dias" = dias de atraso
  for (const t of tarefas.filter(x => !x.descartada && x.status !== "Feito")) {
    out.push(acaoDaTarefa(t, nomeProjeto, hoje))
  }

  // pedidos de visita do formulário público (07/12/2026): com você até preparar no Zeev; preparado segue aqui aguardando liberação (08/12/2026); "dias" = desde o pedido
  for (const v of pedidosAbertos(visitas, hoje)) {
    const aguardando = v.estado === "preparado"
    out.push({
      chave: `visita:${v.id}`, tipo: "visita", codigo: "Visita", titulo: `${v.empresa}: ${v.visitantes.length} visitante${v.visitantes.length === 1 ? "" : "s"}`,
      situacao: `${quandoVisita(v)}, ${aguardando ? "aguardando liberação no Zeev" : "preparar no Zeev"}`, com: aguardando ? "Zeev" : undefined, comVoce: !aguardando, area: aguardando, dias: diasEntre(v.criadoEm.slice(0, 10), hoje), prazo: v.dataInicio, rota: "/orientacoes/pedidos",
    })
  }

  // e-mails saíram desta lista (pedido do usuário, 02/12/2026); continuam na Agenda/emails
  // o que o usuário tirou da lista (botão em cada linha) não volta: descarte "acao-hoje" com a chave da ação
  const tiradas = chavesTiradas(descartes)
  return out.filter(a => !tiradas.has(a.chave)).sort((a, b) => (b.dias ?? -1) - (a.dias ?? -1) || a.titulo.localeCompare(b.titulo, "pt-BR"))
}

/** Chaves das ações que o usuário tirou da lista "O que pede ação" (02/12/2026). */
export const chavesTiradas = (descartes: Pick<Descarte, "tipo" | "chave">[]) => new Set(descartes.filter(d => d.tipo === "acao-hoje").map(d => d.chave))

/** As tiradas da lista que ainda existem na origem (para "ver as tiradas" e pôr de volta). */
export function acoesTiradas(args: Parameters<typeof acoesDoHoje>[0]): Acao[] {
  const tiradas = chavesTiradas(args.descartes ?? [])
  if (!tiradas.size) return []
  return acoesDoHoje({ ...args, descartes: [] }).filter(a => tiradas.has(a.chave))
}

export interface Grupo { chave: string; titulo: string; comVoce: boolean; area: boolean; acoes: Acao[]; maisAntigo?: number }

/** Por pessoa: "Com você" primeiro; os outros por quem tem o item mais antigo. */
export function agruparPorPessoa(acoes: Acao[]): Grupo[] {
  const m = new Map<string, Grupo>()
  for (const a of acoes) {
    const k = a.comVoce ? "__voce" : a.com ?? "?"
    const g = m.get(k) ?? { chave: k, titulo: a.comVoce ? "Com você" : a.com ?? "?", comVoce: a.comVoce, area: a.area, acoes: [] }
    g.acoes.push(a)
    m.set(k, g)
  }
  const gs = [...m.values()].map(g => ({ ...g, maisAntigo: Math.max(...g.acoes.map(a => a.dias ?? 0)) }))
  return gs.sort((a, b) => Number(b.comVoce) - Number(a.comVoce) || (b.maisAntigo ?? 0) - (a.maisAntigo ?? 0))
}

const TITULO_SISTEMA: Record<TipoAcao, string> = { rc: "RCs dos meus projetos", zeev: "Zeev", gd: "GreenDocs: comigo e termos", todo: "To-do", email: "Emails importantes", visita: "Pedidos de visita" }
/** Por sistema: RC, Zeev, GreenDocs e To-do, nessa ordem (o To-do aparece mesmo vazio, para o campo de nova tarefa). */
export function agruparPorSistema(acoes: Acao[]): Grupo[] {
  return (["rc", "zeev", "gd", "todo"] as TipoAcao[]).map(t => ({ chave: t, titulo: TITULO_SISTEMA[t], comVoce: t === "todo", area: false, acoes: acoes.filter(a => a.tipo === t) }))
    .filter(g => g.acoes.length || g.chave === "todo")
}

const esc = (s?: string | number) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

/**
 * Rascunho de cobrança para quem segura (pessoa ou área): tabela com os itens, do mais parado.
 * Pessoa: o e-mail sai do cadastro; área (ex.: Suprimentos): o Para fica em branco para o usuário completar.
 */
export function montarCobrancaAcoes(quem: string, acoes: Acao[], { area, cadastro, anterior }: { area: boolean; cadastro?: Pessoa[]; anterior?: CobrancaAnterior }) {
  const ordem = [...acoes].sort((a, b) => (b.dias ?? 0) - (a.dias ?? 0))
  const primeiro = area ? "" : quem.split(",")[0].trim().split(/\s+/)[0]
  const saudacao = primeiro ? `Prezado(a) ${primeiro},` : "Prezados,"
  const maisAntigo = ordem[0]?.dias ?? 0
  const assunto = ordem.length === 1 ? `Pendência: ${ordem[0].codigo ? `${ordem[0].codigo} · ` : ""}${ordem[0].titulo}` : `Pendências aguardando andamento (${ordem.length} itens)`
  const abertura = [saudacao, "", ...(anterior ? [linhaRetomando(anterior)] : []), `Segue a relação dos itens que estão aguardando andamento${maisAntigo >= 7 ? `, alguns parados há ${maisAntigo} dias` : ""}.`, "Peço, por gentileza, que verifiquem e deem andamento, para não impactar o cronograma dos projetos."]
  const fechamento = ["Caso algum item já tenha sido tratado ou exista algum impedimento, peço que me sinalizem.", "", "Fico à disposição.", "", "Atenciosamente,", config().pessoas.eu]
  const th = 'style="border:1px solid #BFC5BF;padding:4px 8px;background:#E8F0EA;text-align:left"'
  const td = 'style="border:1px solid #BFC5BF;padding:4px 8px;vertical-align:top"'
  const linhas = ordem.map(a => `<tr><td ${td}>${esc(NOME_TIPO[a.tipo])}</td><td ${td}><b>${esc(a.codigo)}</b></td><td ${td}>${esc(a.titulo)}</td><td ${td}>${esc(a.projeto ?? "")}</td>` +
    `<td ${td}>${esc(a.situacao)}</td><td ${td} align="right">${a.valor ? esc(textoUsd(dinheiroUsd(a.valor))) : ""}</td><td ${td} align="center">${esc(a.dias ?? "")}</td></tr>`).join("")
  const tabela = `<table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:10pt"><tr><th ${th}>Sistema</th><th ${th}>Item</th><th ${th}>Descrição</th><th ${th}>Projeto</th><th ${th}>Situação</th><th ${th}>Valor</th><th ${th}>Dias parado</th></tr>${linhas}</table>`
  const par = (l: string) => (l ? `<p style="margin:0 0 8px">${esc(l)}</p>` : "")
  const html = `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${abertura.map(par).join("")}${tabela}<br>${fechamento.map(par).join("")}</div>`
  if (area) return { para: "", assunto, html, aviso: `${quem} é uma área: complete o destinatário no rascunho.` }
  const nomes = quem.split(",").map(s => s.trim()).filter(Boolean)
  const { emails, sem } = cadastro?.length ? emailsDe(nomes, cadastro) : { emails: [] as string[], sem: nomes }
  return { para: [...emails, ...sem].join("; "), assunto, html, ...(sem.length ? { aviso: `Sem e-mail no cadastro: ${sem.join(", ")} (o Outlook tenta resolver pelo nome).` } : {}) }
}
