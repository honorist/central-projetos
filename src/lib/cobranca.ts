// Email de cobrança dos documentos parados no GreenDocs: texto formal, cordial,
// com a tabela dos itens. Montado na tela, sem o Claude; vira rascunho ou é copiado.

import type { GdItem, Pessoa, RainbowPendencia } from "./tipos"
import { emailsDe } from "./pessoas"
import { data, formatBRL, formatValor } from "./format"
import { config, daEmpresa } from "@/lib/configPublica"

export const escaparHtml = (s?: string | number) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const esc = escaparHtml

/** Cobrança anterior já enviada do mesmo item (src/lib/cobrados.ts historicoDoItem). */
export interface CobrancaAnterior { em: string; assunto: string }
/** Primeira linha da recobrança (29/11/2026): cita a anterior, o tom continua o mesmo. */
export function linhaRetomando(a: CobrancaAnterior): string {
  const d = new Date(a.em)
  return `Retomando o e-mail de ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} sobre ${a.assunto}.`
}
const primeiroNome = (n: string) => n.trim().split(/\s+/)[0]

/** "Ana de Souza, Bruno Quintanilha" -> ["Ana de Souza", "Bruno Quintanilha"] */
export const pessoasDe = (comQuem?: string) =>
  (comQuem ?? "").split(/[,;]\s*/).map(s => s.trim()).filter(s => s && s !== "?")

const nomeProprio = (s: string) => s.toLowerCase().replace(/(^|\s)\p{L}/gu, c => c.toUpperCase())

/**
 * Mensagem de WhatsApp para quem está segurando a liberação de uma RC.
 * "aguardando" vem da coleta do SAP, ex.: "GE com Ana Maria Souza".
 */
export function mensagemWhatsRc(rc: { rc: string; descricao?: string; valor?: number; valorUsd?: number; aguardando?: string; pendentes?: string[] },
  projeto?: string, agora = new Date()): { para: string; texto: string } {
  const m = /^\s*([A-Z]{2})?\s*com\s+(.+)$/i.exec(rc.aguardando ?? "")
  const etapa = m?.[1] ?? rc.pendentes?.[0]
  const nome = m?.[2] ? nomeProprio(m[2].trim()) : ""
  const h = agora.getHours()
  const cumprimento = h < 12 ? "bom dia" : h < 18 ? "boa tarde" : "boa noite"
  const usd = rc.valorUsd !== undefined ? formatValor(rc.valorUsd, "USD") : ""
  const brl = rc.valor !== undefined ? formatBRL(rc.valor) : ""
  const valor = usd && brl ? `${usd} (${brl})` : usd || brl || "-"
  const linhas = [
    `${nome ? `Prezado ${nome.split(" ")[0]}` : "Prezado(a)"}, ${cumprimento}.`,
    `Peço, por gentileza, que verifique no SAP a RC ${rc.rc}${etapa ? `, que está aguardando a liberação ${etapa}` : ""}.`,
    `Descritivo: ${rc.descricao ?? "-"}`,
    `Valor: ${valor}`,
    ...(projeto ? [`Projeto: ${projeto}`] : []),
    "",
    "Obrigado.",
  ]
  return { para: nome, texto: linhas.join("\n") }
}

/**
 * E-mail de cobrança de uma RC parada na liberação (29/11/2026): o mesmo texto formal do WhatsApp,
 * para quem está com a etapa (e-mail pelo cadastro; sem ele, o nome, que o Outlook tenta resolver).
 */
export function montarCobrancaRc(rc: Parameters<typeof mensagemWhatsRc>[0], { projeto, cadastro, anterior }: { projeto?: string; cadastro?: Pessoa[]; anterior?: CobrancaAnterior }): Cobranca {
  const m = /^\s*([A-Z]{2})?\s*com\s+(.+)$/i.exec(rc.aguardando ?? "")
  const etapa = m?.[1] ?? rc.pendentes?.[0]
  const nome = m?.[2] ? nomeProprio(m[2].trim()) : ""
  const usd = rc.valorUsd !== undefined ? formatValor(rc.valorUsd, "USD") : ""
  const brl = rc.valor !== undefined ? formatBRL(rc.valor) : ""
  const valor = usd && brl ? `${usd} (${brl})` : usd || brl || "-"
  const linhas = [
    nome ? `Prezado ${primeiroNome(nome)},` : "Prezado(a),",
    "",
    ...(anterior ? [linhaRetomando(anterior)] : []),
    `Peço, por gentileza, que verifique no SAP a RC ${rc.rc}${etapa ? `, que está aguardando a liberação ${etapa}` : ""}.`,
    `Descritivo: ${rc.descricao ?? "-"}`,
    `Valor: ${valor}`,
    ...(projeto ? [`Projeto: ${projeto}`] : []),
    "",
    "Fico à disposição.",
    "",
    "Atenciosamente,",
    config().pessoas.eu,
  ]
  const html = `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${linhas.map(l => (l ? `<p style="margin:0 0 8px">${esc(l)}</p>` : "")).join("")}</div>`
  const assunto = `RC ${rc.rc} aguardando liberação${etapa ? ` ${etapa}` : ""}`
  const base = { assunto, html, texto: linhas.join("\n") }
  if (!nome) return { ...base, para: "", aviso: "Não se sabe com quem está a liberação: complete o Para." }
  if (cadastro?.length) {
    const { emails, sem } = emailsDe([nome], cadastro)
    return { ...base, para: [...emails, ...sem].join("; "), ...(sem.length ? { aviso: `Sem e-mail no cadastro: ${sem.join(", ")} (o Outlook tenta resolver pelo nome).` } : {}) }
  }
  return { ...base, para: nome, aviso: `Sem e-mail no cadastro: ${nome} (o Outlook tenta resolver pelo nome).` }
}

/** E-mail de cobrança de uma solicitação do Zeev parada numa etapa (29/11/2026; antes ia direto para rascunho, sem escapar o título). */
export function montarCobrancaZeev(z: { id: string; processo?: string; etapa?: string; desde?: string; prazo?: string; titulo?: string; link: string; para?: string; anterior?: CobrancaAnterior }): Cobranca {
  const linhas = [
    "Bom dia,",
    "",
    ...(z.anterior ? [linhaRetomando(z.anterior)] : []),
    `Peço, por gentileza, um retorno sobre a solicitação #${z.id} no Zeev (${z.processo ?? ""}), que está na etapa ${z.etapa ?? ""}${z.desde ? ` desde ${data(z.desde)}` : ""}${z.prazo ? `, com prazo em ${data(z.prazo.slice(0, 10))}` : ""}.`,
    ...(z.titulo ? [z.titulo] : []),
    `Link: ${z.link}`,
    "",
    "Atenciosamente,",
    config().pessoas.eu,
  ]
  const html = `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${linhas.map(l => {
    if (!l) return ""
    if (l.startsWith("Link: ")) return `<p style="margin:0 0 8px">Link: <a href="${esc(z.link)}">${esc(z.link)}</a></p>`
    return `<p style="margin:0 0 8px">${esc(l)}</p>`
  }).join("")}</div>`
  return {
    para: z.para ?? "", assunto: `Zeev #${z.id}: ${z.etapa ?? "andamento"}`, html, texto: linhas.join("\n"),
    ...(z.para ? {} : { aviso: "O e-mail de quem está na etapa chega na próxima leitura do formulário: complete o Para." }),
  }
}

export interface Cobranca {
  para: string
  /** já preenchido (ex.: o Cc do cliente no report mensal) */
  cc?: string
  assunto: string
  html: string
  texto: string
  /** o que a janela deve avisar (ex.: quem ficou sem e-mail no cadastro) */
  aviso?: string
}

/** Cobrança de um projeto inteiro (botão no "Idade por projeto"): todos que seguram documento dele,
 *  empresa e fornecedores juntos, num email só com a coluna "Com quem". */
export function montarCobrancaProjeto({ projeto, docs, comEmpresa, cadastro, anterior }: {
  projeto: string; docs: GdItem[]
  /** quais documentos estão com a empresa (o nome de quem segura entra direto no Para) */
  comEmpresa: (d: GdItem) => boolean
  cadastro?: Pessoa[]
  anterior?: CobrancaAnterior
}): Cobranca {
  const pessoas = [...new Set(docs.flatMap(d => pessoasDe(d.comQuem)))]
  const internas = new Set(docs.filter(comEmpresa).flatMap(d => pessoasDe(d.comQuem)))
  const base = montarCobranca({ projeto, empresa: "", pessoas, docs, cadastro, comColunaQuem: true, anterior })
  if (cadastro?.length) {
    const { emails, sem } = emailsDe(pessoas, cadastro)
    const para = [...emails, ...sem.filter(n => internas.has(n))].join("; ")
    const semFora = sem.filter(n => !internas.has(n))
    return { ...base, para, ...(sem.length ? { aviso: `Sem e-mail no cadastro: ${sem.join(", ")}.${semFora.length ? ` Complete o Para (${semFora.join(", ")}) ou o cadastro em Projetos → Pessoas.` : ""}` } : {}) }
  }
  return { ...base, para: [...internas].join("; ") }
}

export function montarCobranca({ projeto, empresa, pessoas, docs, cadastro, comColunaQuem, anterior }: {
  projeto: string; empresa: string; pessoas: string[]; docs: GdItem[]
  /** cadastro de pessoas: o "Para" sai com o e-mail de cada pessoa cobrada */
  cadastro?: Pessoa[]
  /** mostra "Com quem" mesmo sendo interno (cobrança do projeto inteiro) */
  comColunaQuem?: boolean
  /** recobrança: a cobrança anterior já enviada */
  anterior?: CobrancaAnterior
}): Cobranca {
  const interno = daEmpresa(empresa)
  const saudacao = pessoas.length === 1 ? `Prezado(a) ${primeiroNome(pessoas[0])},` : "Prezados,"
  const deQuem = comColunaQuem ? "andamento" : interno ? "a sua avaliação" : `a ação da ${empresa}`
  const mostraQuem = comColunaQuem || !interno
  const ordem = [...docs].sort((a, b) => (b.diasParado ?? 0) - (a.diasParado ?? 0))
  const maisAntigo = ordem[0]?.diasParado ?? 0
  // um documento só: o código no assunto (revisão 29/11: assuntos iguais confundiam qual item foi cobrado)
  const assunto = docs.length === 1
    ? `Documento ${docs[0].item}${docs[0].rev ? ` rev ${docs[0].rev}` : ""} pendente no GreenDocs: ${projeto}`
    : `Documentos pendentes no GreenDocs: ${projeto} (${docs.length} itens)`

  const abertura = [
    saudacao,
    "",
    ...(anterior ? [linhaRetomando(anterior)] : []),
    `Segue a relação dos documentos do projeto ${projeto} que estão aguardando ${deQuem} no GreenDocs` +
      (maisAntigo >= 7 ? `, alguns parados há ${maisAntigo} dias.` : "."),
    "Peço, por gentileza, que verifiquem e deem andamento, para não impactar o cronograma do projeto.",
  ]
  const fechamento = [
    "Caso algum item já tenha sido tratado ou exista algum impedimento, peço que me sinalizem para alinharmos o encaminhamento.",
    "",
    "Fico à disposição.",
    "",
    "Atenciosamente,",
    config().pessoas.eu,
  ]

  const th = 'style="border:1px solid #BFC5BF;padding:4px 8px;background:#E8F0EA;text-align:left"'
  const td = 'style="border:1px solid #BFC5BF;padding:4px 8px;vertical-align:top"'
  const linhas = ordem.map(d => `<tr><td ${td}><b>${esc(d.item)}</b></td><td ${td}>${esc(d.rev ?? "")}</td><td ${td}>${esc(d.titulo)}</td>` +
    `<td ${td}>${esc((d.etapa ?? "").replace(/^\[(DE|DOC)\]\s*/, ""))}</td>${mostraQuem ? `<td ${td}>${esc(d.comQuem)}</td>` : ""}` +
    `<td ${td}>${esc(data(d.desde))}</td><td ${td} align="center">${esc(d.diasParado ?? "")}</td></tr>`).join("")
  const tabela = `<table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:10pt">` +
    `<tr><th ${th}>Documento</th><th ${th}>Rev</th><th ${th}>Título</th><th ${th}>Etapa</th>${mostraQuem ? `<th ${th}>Com quem</th>` : ""}` +
    `<th ${th}>Desde</th><th ${th}>Dias parado</th></tr>${linhas}</table>`
  const par = (l: string) => (l ? `<p style="margin:0 0 8px">${esc(l)}</p>` : "")
  const html = `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${abertura.map(par).join("")}${tabela}<br>${fechamento.map(par).join("")}</div>`

  const tabelaTexto = ordem.map(d =>
    `- ${d.item}${d.rev ? ` rev ${d.rev}` : ""} | ${d.titulo ?? ""} | ${(d.etapa ?? "").replace(/^\[(DE|DOC)\]\s*/, "")}${mostraQuem && d.comQuem ? ` | com ${d.comQuem}` : ""} | desde ${data(d.desde)} (${d.diasParado ?? "?"} dias)`)
  const texto = [...abertura, "", ...tabelaTexto, "", ...fechamento].join("\n")

  // com o cadastro: o e-mail de cada pessoa; quem não tem e-mail fica pelo nome (interno: o
  // Outlook resolve) ou de fora (fornecedor: nome do GreenDocs raramente resolve), com aviso
  if (cadastro?.length) {
    const { emails, sem } = emailsDe(pessoas, cadastro)
    const para = [...emails, ...(interno ? sem : [])].join("; ")
    return { para, assunto, html, texto, ...(sem.length ? { aviso: `Sem e-mail no cadastro: ${sem.join(", ")}. Complete em Projetos → Pessoas.` } : {}) }
  }
  // fornecedor: nomes do GreenDocs raramente resolvem no Outlook; o usuário completa o Para
  return { para: interno ? pessoas.join("; ") : "", assunto, html, texto }
}

/** Pedido de contrato com saldo a medir, como a aba Contratos mostra. */
export interface PedidoMedicao { pedido: string; rc?: string; descricao: string; data: string; valor: number; realizado: number; compromissado: number }

/**
 * Email ao fornecedor perguntando se o saldo ainda em aberto dos pedidos marcados (compromissado)
 * será medido por completo; se não, qual valor ainda será medido, para encerrar o saldo do pedido.
 */
export function montarCobrancaMedicao({ fornecedor, contrato, pedidos }: { fornecedor: string; contrato: string; pedidos: PedidoMedicao[] }): Cobranca {
  const total = pedidos.reduce((s, p) => s + p.compromissado, 0)
  const um = pedidos.length === 1
  const assunto = `Contrato ${contrato}: saldo a medir ${um ? `do pedido ${pedidos[0].pedido}` : `de ${pedidos.length} pedidos`} (${formatBRL(total)})`
  const abertura = [
    "Prezados,",
    "",
    `${um ? "O pedido abaixo" : "Os pedidos abaixo"}, do contrato ${contrato} com a ${fornecedor}, ${um ? "ainda tem" : "ainda têm"} saldo em aberto a ser medido no SAP.`,
    "Peço, por gentileza, que nos informem para cada um se o serviço será medido por completo ou não. Caso não seja, qual o valor que ainda será medido, para encerrarmos o saldo restante do pedido.",
  ]
  const fechamento = ["Fico à disposição.", "", "Atenciosamente,", config().pessoas.eu]

  const th = 'style="border:1px solid #BFC5BF;padding:4px 8px;background:#E8F0EA;text-align:left"'
  const td = 'style="border:1px solid #BFC5BF;padding:4px 8px;vertical-align:top"'
  const tdN = 'style="border:1px solid #BFC5BF;padding:4px 8px;vertical-align:top;text-align:right;white-space:nowrap"'
  const linhas = pedidos.map(p => `<tr><td ${td}><b>${esc(p.pedido)}</b></td><td ${td}>${esc(p.data)}</td><td ${td}>${esc(p.descricao).replace(/\n/g, "<br>")}</td>` +
    `<td ${tdN}>${esc(formatBRL(p.valor))}</td><td ${tdN}>${esc(formatBRL(p.realizado))}</td><td ${tdN}><b>${esc(formatBRL(p.compromissado))}</b></td></tr>`).join("")
  const tabela = `<table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:10pt">` +
    `<tr><th ${th}>Pedido</th><th ${th}>Data</th><th ${th}>Descritivo</th><th ${th}>Valor do pedido</th><th ${th}>Já medido</th><th ${th}>Saldo a medir</th></tr>${linhas}` +
    `<tr><td ${td} colspan="5" align="right"><b>Total a medir</b></td><td ${tdN}><b>${esc(formatBRL(total))}</b></td></tr></table>`
  const par = (l: string) => (l ? `<p style="margin:0 0 8px">${esc(l)}</p>` : "")
  const html = `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${abertura.map(par).join("")}${tabela}<br>${fechamento.map(par).join("")}</div>`
  const texto = [...abertura, "",
    ...pedidos.map(p => `- Pedido ${p.pedido} (${p.data}) | ${p.descricao.replace(/\n/g, " · ")} | valor ${formatBRL(p.valor)} | medido ${formatBRL(p.realizado)} | a medir ${formatBRL(p.compromissado)}`),
    `Total a medir: ${formatBRL(total)}`, "", ...fechamento].join("\n")
  return { para: "", assunto, html, texto }
}

/**
 * Rascunho pedindo aditivo do contrato (saldo ou validade acabando): o resumo dos números e os motivos.
 * Vai sem destinatário (quem trata o aditivo em Suprimentos), só como rascunho: nada é enviado.
 */
export function montarPedidoAditivo({ fornecedor, contrato, valor, totalPedidos, aMedir, validadeFim, motivos }: {
  fornecedor: string; contrato: string; valor?: number; totalPedidos: number; aMedir: number; validadeFim?: string; motivos: string[]
}): Cobranca {
  const medido = totalPedidos - aMedir
  const saldo = valor !== undefined ? valor - totalPedidos : undefined
  const assunto = `Aditivo do contrato ${contrato} (${fornecedor})`
  const abertura = [
    "Prezados,",
    "",
    `Precisamos avaliar um aditivo para o contrato ${contrato} com a ${fornecedor}:`,
  ]
  const numeros: [string, string][] = [
    ...(valor !== undefined ? [["Valor do contrato", formatBRL(valor)] as [string, string]] : []),
    ["Pedidos emitidos", formatBRL(totalPedidos)], ["Já medido", formatBRL(medido)], ["Falta medir", formatBRL(aMedir)],
    ...(saldo !== undefined ? [["Saldo do contrato", formatBRL(saldo)] as [string, string]] : []),
    ...(validadeFim ? [["Validade", `até ${validadeFim}`] as [string, string]] : []),
  ]
  const fechamento = ["Podem, por gentileza, verificar o aditivo de valor e/ou prazo?", "", "Fico à disposição.", "", "Atenciosamente,", config().pessoas.eu]
  const td = 'style="border:1px solid #BFC5BF;padding:4px 8px"'
  const tdN = 'style="border:1px solid #BFC5BF;padding:4px 8px;text-align:right;white-space:nowrap"'
  const par = (l: string) => (l ? `<p style="margin:0 0 8px">${esc(l)}</p>` : "")
  const html = `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${abertura.map(par).join("")}` +
    `<ul style="margin:0 0 8px">${motivos.map(m => `<li>${esc(m)}</li>`).join("")}</ul>` +
    `<table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:10pt">${numeros.map(([r, v]) => `<tr><td ${td}>${esc(r)}</td><td ${tdN}><b>${esc(v)}</b></td></tr>`).join("")}</table><br>` +
    `${fechamento.map(par).join("")}</div>`
  const texto = [...abertura, ...motivos.map(m => `- ${m}`), "", ...numeros.map(([r, v]) => `${r}: ${v}`), "", ...fechamento].join("\n")
  return { para: "", assunto, html, texto }
}

/** Empresa do contrato com os documentos pendentes dela, como a aba Contratos mostra. */
export interface EmpresaSeguranca { nome: string; papel: "principal" | "subcontratada"; pendencias: RainbowPendencia[] }

/**
 * Email à contratada principal cobrando os documentos de segurança do Rainbow faltando, vencidos
 * ou a vencer de todo o contrato: os dela e os das subcontratadas, um bloco por empresa (a
 * contratada responde pelas subcontratadas). O Para fica em branco: o Rainbow não tem o e-mail das empresas.
 */
export function montarCobrancaSeguranca({ contrato, contratada, empresas }: { contrato: string; contratada: string; empresas: EmpresaSeguranca[] }): Cobranca {
  const comPendencia = empresas.filter(e => e.pendencias.length)
    .sort((a, b) => Number(b.papel === "principal") - Number(a.papel === "principal") || a.nome.localeCompare(b.nome))
  const todas = comPendencia.flatMap(e => e.pendencias)
  const vencidos = todas.filter(p => p.nivel !== "avencer").length
  const subs = comPendencia.some(e => e.papel === "subcontratada")
  const assunto = `[CT ${contrato}] Documentação de segurança pendente: ${contratada} (${todas.length} ${todas.length > 1 ? "itens" : "item"})`
  const abertura = [
    "Prezados,",
    "",
    `No Rainbow, o contrato ${contrato} tem documentos de segurança ${vencidos ? "faltando ou vencidos" : "a vencer"}${vencidos && vencidos < todas.length ? " e outros a vencer" : ""}` +
      `${subs ? `, da ${contratada} e das subcontratadas,` : ""} conforme a relação abaixo.`,
    `Peço, por gentileza, que providenciem a atualização no Rainbow o quanto antes${subs ? ", inclusive junto às subcontratadas," : ""} para não haver bloqueio de acesso dos colaboradores.`,
  ]
  const fechamento = ["Caso algum documento já tenha sido enviado, peço que me sinalizem.", "", "Fico à disposição.", "", "Atenciosamente,", config().pessoas.eu]

  const th = 'style="border:1px solid #BFC5BF;padding:4px 8px;background:#E8F0EA;text-align:left"'
  const td = 'style="border:1px solid #BFC5BF;padding:4px 8px;vertical-align:top"'
  const cor = (p: RainbowPendencia) => `style="border:1px solid #BFC5BF;padding:4px 8px;vertical-align:top;font-weight:bold;color:${p.nivel === "avencer" ? "#8A6100" : "#9B1C21"}"`
  const prazo = (p: RainbowPendencia) => (p.dias === undefined ? "-" : p.dias < 0 ? `vencido há ${-p.dias} dias` : `${p.dias} dias`)
  // documentos da empresa primeiro, depois por colaborador; dentro, o mais urgente antes
  const ordenar = (ps: RainbowPendencia[]) => [...ps].sort((a, b) => Number(a.tipo === "Prestador") - Number(b.tipo === "Prestador") ||
    (a.prestador ?? "").localeCompare(b.prestador ?? "") || (a.dias ?? -99999) - (b.dias ?? -99999))
  const quem = (p: RainbowPendencia) => (p.tipo === "Empresa" ? "Documento da empresa" : p.prestador ?? "")
  const rotulo = (e: EmpresaSeguranca) => `${e.nome} (${e.papel === "principal" ? "contratada" : "subcontratada"})`
  const tabela = (e: EmpresaSeguranca) =>
    `<p style="margin:12px 0 4px"><b>${esc(rotulo(e))}</b></p><table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:10pt">` +
    `<tr><th ${th}>Colaborador</th><th ${th}>Documento</th><th ${th}>Situação</th><th ${th}>Validade</th><th ${th}>Prazo</th></tr>` +
    ordenar(e.pendencias).map(p => `<tr><td ${td}>${p.tipo === "Empresa" ? "<i>Documento da empresa</i>" : `<b>${esc(p.prestador)}</b>`}</td>` +
      `<td ${td}>${esc(p.documento)}</td><td ${cor(p)}>${esc(p.situacao)}</td><td ${td}>${esc(p.validade ?? "-")}</td><td ${td}>${esc(prazo(p))}</td></tr>`).join("") + "</table>"
  const par = (l: string) => (l ? `<p style="margin:0 0 8px">${esc(l)}</p>` : "")
  const html = `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">${abertura.map(par).join("")}${comPendencia.map(tabela).join("")}<br>${fechamento.map(par).join("")}</div>`
  const texto = [...abertura, "",
    ...comPendencia.flatMap(e => [`${rotulo(e)}:`, ...ordenar(e.pendencias).map(p => `- ${quem(p)} | ${p.documento} | ${p.situacao} | validade ${p.validade ?? "-"} | ${prazo(p)}`), ""]),
    ...fechamento].join("\n")
  return { para: "", assunto, html, texto }
}
