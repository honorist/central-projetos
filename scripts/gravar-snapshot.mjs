// Grava o resultado de uma coleta (feita pelo Claude com os MCPs) como
// snapshot do dia em dados/integracoes/<fonte>/. Normaliza números pt-BR,
// calcula dias parados e compara com o snapshot anterior.
//
// Uso:
//   node scripts/gravar-snapshot.mjs alvos
//       imprime PEPs, chaves GreenDocs, projetos da contratada e CCs cadastrados
//   node scripts/gravar-snapshot.mjs <sap|zeev|greendocs|alocados|engv10|outlook|rainbow|demandas|cronogramas|arquivos> <entrada.json> [--data AAAA-MM-DD]
//   node scripts/gravar-snapshot.mjs <fonte> --erro "mensagem"
//       registra falha sem apagar o último dado bom
//   node scripts/gravar-snapshot.mjs rotina <alertas.json>
//       grava { alertas: [...] } com o que não foi possível verificar

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { criarArmazem, FONTES, gravarAtomico, gravarRotinaPorFonte } from "../server/armazem.mjs"
import { ptax } from "../server/series.mjs"
import { foraDaColeta } from "./zeev-coletar.mjs"
import { DIAS_MANTIDO, prazoDosMantidos } from "./sumidos.mjs"
import { escaparRegex, obterConfig, primeiroNome, semAcento } from "../server/config.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const DADOS = process.env.CENTRAL_DADOS ?? path.resolve(AQUI, "..", "dados")

/** "98.884,58" -> 98884.58; "1.234,00-" -> -1234; números passam direto. */
export function numeroBR(v) {
  if (typeof v === "number") return v
  if (v === null || v === undefined) return 0
  let s = String(v).trim().replace(/\s|R\$/g, "")
  if (!s) return 0
  let negativo = false
  if (s.endsWith("-")) { negativo = true; s = s.slice(0, -1) }
  if (s.startsWith("-")) { negativo = true; s = s.slice(1) }
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".")
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "")
  const n = Number(s)
  if (Number.isNaN(n)) throw new Error(`Número inválido: ${v}`)
  return negativo ? -n : n
}

/** "21/10/2026" ou "2026-10-21T..." -> "2026-10-21". */
export function dataISO(v) {
  if (!v) return undefined
  const s = String(v).trim()
  const br = s.match(/^(\d{2})[/.](\d{2})[/.](\d{4})/)
  // mês > 12: veio mês/dia; melhor sem data do que dias errados em silêncio
  if (br) return Number(br[2]) > 12 ? undefined : `${br[3]}-${br[2]}-${br[1]}`
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return iso[0]
  return undefined
}

function dias(de, ate) {
  return Math.round((Date.parse(ate + "T00:00:00Z") - Date.parse(de + "T00:00:00Z")) / 86400000)
}

function lista(v) {
  if (!v) return []
  if (Array.isArray(v)) return v.map(String).map(x => x.trim()).filter(Boolean)
  return String(v).split(/[,;\s]+/).filter(Boolean)
}

const chaveDoc = d => `${d.item}|${d.rev ?? ""}|${d.etapa ?? ""}`

/** Rainbow: contratos novos no lugar dos de mesmo número; os outros ficam como estavam, na ordem (07/12/2026). */
export function mesclarContratos(anteriores, novos) {
  const n = c => String(c.contrato ?? "").replace(/\D/g, "").replace(/^0+/, "")
  const porNumero = new Map((novos ?? []).map(c => [n(c), c]))
  const fica = (anteriores ?? []).map(c => porNumero.get(n(c)) ?? c)
  const ja = new Set(fica.map(n))
  return [...fica, ...(novos ?? []).filter(c => !ja.has(n(c)))]
}

export function normalizar(fonte, bruto, anterior, hoje) {
  const base = { data: hoje, coletadoEm: new Date().toISOString(), ok: true, erro: null }

  if (fonte === "sap") {
    const pendentesAntes = new Map((anterior?.rcs ?? []).map(r => [`${r.rc}|${r.item ?? ""}`, r.pendentes ?? []]))
    const peps = (bruto.peps ?? []).map(p => ({
      pep: String(p.pep).trim(),
      descricao: p.descricao,
      budget: p.budget === undefined || p.budget === null || p.budget === "" ? undefined : numeroBR(p.budget),
      real: numeroBR(p.real),
      compromisso: numeroBR(p.compromisso),
      moeda: p.moeda || undefined,
      // "Anos precedentes" da S_ALR: o acumulado até 31/12 do ano passado (ponto da curva financeira)
      ...(p.realAnterior !== undefined && p.realAnterior !== null ? { realAnterior: numeroBR(p.realAnterior), compromissoAnterior: numeroBR(p.compromissoAnterior ?? 0) } : {}),
    }))
    const rcs = (bruto.rcs ?? []).map(r => {
      const pendentes = lista(r.pendentes)
      const antes = pendentesAntes.get(`${r.rc}|${r.item ?? ""}`)
      return {
        rc: String(r.rc).trim(),
        item: r.item ? String(r.item) : undefined,
        pep: r.pep,
        descricao: r.descricao,
        valor: numeroBR(r.valor),
        statusMe5a: r.statusMe5a,
        liberadas: lista(r.liberadas),
        pendentes,
        pedido: r.pedido ? String(r.pedido) : undefined,
        fornecedor: r.fornecedor,
        criadaEm: dataISO(r.criadaEm),
        moeda: r.moeda || undefined,
        valorUsd: r.valorUsd === undefined || r.valorUsd === "" ? undefined : numeroBR(r.valorUsd),
        valorUsdObs: r.valorUsdObs || undefined,
        eliminada: !!r.eliminada,
        aguardando: r.aguardando || undefined,
        liberadaDesdeOntem: !!antes && antes.length > 0 && pendentes.length === 0,
        // RC mantida da coleta anterior sem confirmação: desde quando (08/12/2026, sai depois de 7 dias)
        ...(r.mantidoDesde ? { mantidoDesde: r.mantidoDesde } : {}),
        // a ME53N não mostrou todos os itens da RC (sem acesso a parte deles) (08/12/2026)
        ...(r.itensOcultos ? { itensOcultos: true } : {}),
      }
    })
    const num = v => (v === undefined || v === null || v === "" ? undefined : numeroBR(v))
    const pedidos = (bruto.pedidos ?? []).map(pd => ({
      pedido: String(pd.pedido).trim(),
      pep: pd.pep,
      descricao: pd.descricao,
      fornecedor: pd.fornecedor || undefined,
      realUsd: num(pd.realUsd),
      realBrl: num(pd.realBrl),
      compromissoUsd: num(pd.compromissoUsd),
      compromissoBrl: num(pd.compromissoBrl),
      rcs: lista(pd.rcs),
    }))
    // contratos das OS com os pedidos (ME2N); coleta que não trouxe mantém os da anterior
    const contratos = bruto.contratos ?? anterior?.contratos
    // situação de cada pedido (ME23N): memória entre coletas, como os contratos
    const statusPedidos = bruto.statusPedidos ?? anterior?.statusPedidos
    // quando cada PEP foi lido (projeto parado/concluído/cancelado volta ao SAP a cada 30 dias)
    const pepsLidosEm = bruto.pepsLidosEm ?? anterior?.pepsLidosEm
    // consultas que sempre falham (tentadas de novo a cada 5 dias) e quando as partidas de cada PEP foram lidas: memória entre coletas
    const falhasSap = bruto.falhasSap ?? anterior?.falhasSap
    const partidasLidasEm = bruto.partidasLidasEm ?? anterior?.partidasLidasEm
    // liberação de cada pedido das RCs (ME23N: memorizado, etapas feitas e pendentes): memória entre coletas
    const liberacaoPedidos = bruto.liberacaoPedidos ?? anterior?.liberacaoPedidos
    // desde quando a carteira ou a ME5A de cada PEP ficou a da coleta anterior (prazo de 7 dias, 08/12/2026)
    const mantidoDesde = bruto.mantidoDesde ?? anterior?.mantidoDesde
    return { ...base, peps, rcs, pedidos, ...(contratos ? { contratos } : {}), ...(statusPedidos ? { statusPedidos } : {}), ...(liberacaoPedidos ? { liberacaoPedidos } : {}), ...(pepsLidosEm ? { pepsLidosEm } : {}), ...(falhasSap ? { falhasSap } : {}), ...(partidasLidasEm ? { partidasLidasEm } : {}), ...(mantidoDesde ? { mantidoDesde } : {}) }
  }

  if (fonte === "greendocs") {
    const antes = new Map((anterior?.itens ?? []).map(d => [chaveDoc(d), d]))
    // saída sem "itens" (coleta só do Status Engenharia): ficam todos os documentos da anterior.
    // Os documentos dos projetos (C) da anterior só voltam com a marca explícita do coletor "blocoCNaoColetado"
    // (08/12/2026): antes qualquer entrada sem C reinjetava os C velhos para sempre, mesmo quando todos tinham
    // fechado. Voltam com mantidoDesde e, mantidos há 7 dias, saem com alerta.
    const brutos = bruto.itens ?? anterior?.itens ?? []
    const alertasC = []
    let entrada = brutos
    if (bruto.itens && bruto.blocoCNaoColetado === true) {
      // os C que já vieram na entrada (projetos fechados, que ficam de vez) não são trocados nem marcados (revisão 08/12/2026)
      const naEntrada = new Set(brutos.map(chaveDoc))
      const { ficam, vencidos } = prazoDosMantidos((anterior?.itens ?? []).filter(d => d.bloco === "C" && !naEntrada.has(chaveDoc(d))), hoje)
      entrada = [...brutos, ...ficam]
      if (vencidos.length) alertasC.push(`GreenDocs: ${vencidos.length} documento(s) mantido(s) há ${DIAS_MANTIDO} dias ou mais saíram da lista (documentos dos projetos não coletados)`)
    }
    const itens = entrada.map(d => {
      const desde = dataISO(d.desde)
      const prazo = dataISO(d.prazo)
      // dias parado sempre de "desde" (08/12/2026): item reaproveitado da coleta anterior trazia o número velho
      // (desde 01/12 com 326 dias). Sem "desde" (coleta antiga), fica o número que veio.
      const diasParado = desde ? dias(desde, hoje) : d.diasParado !== undefined ? Number(d.diasParado) : undefined
      const item = {
        projeto: d.projeto, agrupamento: d.agrupamento, item: String(d.item).trim(), rev: d.rev !== undefined ? String(d.rev) : undefined,
        titulo: d.titulo, disciplina: d.disciplina, fornecedor: d.fornecedor, tipo: d.tipo, etapa: d.etapa, comQuem: d.comQuem,
        desde, diasParado, prazo, atrasoDias: prazo ? Math.max(0, dias(prazo, hoje)) : undefined, docId: d.docId,
        bloco: d.bloco || blocoProvavel(d), empresa: d.empresa || undefined, criador: d.criador || undefined, concluido: !!d.concluido,
        // quem já mexeu no documento (organograma do projeto, 29/11/2026)
        ...(Array.isArray(d.participantes) && d.participantes.length ? { participantes: d.participantes } : {}),
        // mantido da coleta anterior sem confirmação: desde quando (08/12/2026)
        ...(d.mantidoDesde ? { mantidoDesde: d.mantidoDesde } : {}),
      }
      const velho = antes.get(chaveDoc(item))
      item.novoParado = (diasParado ?? 0) >= 7 && (!velho || (velho.diasParado ?? 0) < 7)
      return item
    })
    // termos de abertura/recebimento/encerramento por projeto (vêm do greendocs-projetos.mjs)
    const termos = bruto.termos ?? anterior?.termos ?? []
    // status da equipe (slide da reunião de segunda): sem status novo, fica o anterior
    const statusEquipe = bruto.statusEquipe ?? anterior?.statusEquipe
    // catálogo dos projetos do GreenDocs (sugestões de ligar) e quem mexeu nos concluídos (lidos aos poucos, então
    // soma com os da coleta anterior); sem os novos, ficam os da anterior (29/11/2026)
    const catalogoGd = bruto.catalogoGd ?? anterior?.catalogoGd
    const participantesConcluidos = { ...(anterior?.participantesConcluidos ?? {}) }
    for (const [gd, lista] of Object.entries(bruto.participantesConcluidos ?? {})) {
      const m = new Map((participantesConcluidos[gd] ?? []).map(p => [p.nome, p]))
      for (const p of lista) if (!m.has(p.nome)) m.set(p.nome, p)
      participantesConcluidos[gd] = [...m.values()]
    }
    const alertas = [...(bruto.alertas ?? []), ...alertasC]
    return {
      ...base, itens, termos, ...(statusEquipe ? { statusEquipe } : {}), ...(alertas.length ? { alertas } : {}),
      ...(catalogoGd ? { catalogoGd } : {}), ...(Object.keys(participantesConcluidos).length ? { participantesConcluidos } : {}),
    }
  }

  if (fonte === "zeev") {
    const item = z => {
      const desde = dataISO(z.desde)
      return { ...z, id: String(z.id), desde, dias: z.dias !== undefined ? Number(z.dias) : desde ? dias(desde, hoje) : undefined }
    }
    const lidas = (bruto.solicitacoes ?? []).map(item)
    // as telas de pendência usam só as abertas; a memória (aba Zeev) guarda todas
    const solicitacoes = lidas.filter(s => s.aberta !== false)
    return { ...base, solicitacoes, tarefas: (bruto.tarefas ?? []).map(item), historico: juntarHistoricoZeev(anterior, lidas, hoje) }
  }

  if (fonte === "alocados") {
    const item = a => {
      const previsao = dataISO(a.previsao)
      const avanco = a.avanco === undefined || a.avanco === null ? undefined : Math.round(numeroBR(a.avanco))
      return {
        ...a, id: String(a.id), previsao, entrega: dataISO(a.entrega), avanco,
        atrasado: a.atrasado ?? (!!previsao && previsao < hoje && (avanco ?? 0) < 100),
      }
    }
    // concluídas recentes ficam à parte: alimentam só o "realizado" da programação semanal
    return { ...base, projetos: (bruto.projetos ?? []).map(item), backlog: (bruto.backlog ?? []).map(item), concluidos: (bruto.concluidos ?? []).map(a => ({ ...item(a), concluidoEm: dataISO(a.concluidoEm), atrasado: false })) }
  }

  if (fonte === "engv10") {
    return {
      ...base,
      fasts: (bruto.fasts ?? []).map(f => ({
        ...f,
        numero: Number(f.numero),
        criadoEm: dataISO(f.criadoEm),
        atualizadoEm: dataISO(f.atualizadoEm),
        nota: f.nota === undefined || f.nota === null ? (f.priorizacao?.nota ?? undefined) : Number(f.nota),
        priorizacao: undefined,
      })),
    }
  }

  if (fonte === "outlook") {
    // emails e agenda já vêm prontos do outlook-coletar.mjs; só garante o formato
    return {
      ...base,
      conta: bruto.conta,
      naoLidos: bruto.naoLidos,
      emails: (bruto.emails ?? []).map(e => ({ ...e, motivos: lista(e.motivos) })),
      agenda: bruto.agenda ?? [],
      // enviados (só assunto, para, cc e data): conferem se a cobrança saiu (29/11/2026)
      enviados: bruto.enviados ?? [],
    }
  }

  if (fonte === "rainbow") {
    // contratos acompanhados com as empresas, prestadores e documentos pendentes (já sem CPF)
    // parcial (um contrato só, 07/12/2026): troca só esse; os outros, os alertas deles e a hora da coleta
    // completa ficam como estavam
    if (bruto.parcial) {
      const novos = bruto.contratos ?? []
      const numeros = novos.map(c => String(c.contrato).replace(/^0+/, ""))
      const doContrato = t => numeros.some(n => String(t).includes(n))
      const alertas = [...(anterior?.alertas ?? []).filter(t => !doContrato(t)), ...(bruto.alertas ?? [])]
      const agora = new Date().toISOString()
      return {
        ...base, ...(anterior?.coletadoEm ? { coletadoEm: anterior.coletadoEm } : {}), dias: anterior?.dias ?? bruto.dias,
        contratos: mesclarContratos(anterior?.contratos, novos),
        atualizadoEm: { ...(anterior?.atualizadoEm ?? {}), ...Object.fromEntries(numeros.map(n => [n, agora])) },
        ...(alertas.length ? { alertas } : {}),
      }
    }
    return { ...base, dias: bruto.dias, contratos: bruto.contratos ?? [], ...(bruto.alertas?.length ? { alertas: bruto.alertas } : {}) }
  }

  if (fonte === "demandas") {
    // demandas e notas do sistema de demandas (já resumidas pelo coletor)
    return { ...base, demandas: bruto.demandas ?? [], tipos: bruto.tipos ?? [], projetos: bruto.projetos ?? [], consultores: bruto.consultores ?? [] }
  }

  if (fonte === "arquivos") {
    // pastas, subpastas e arquivos de "01 - Projetos" com o link do SharePoint de cada pasta (02/12/2026)
    return { ...base, pasta: bruto.pasta ?? "", pastas: bruto.pastas ?? {}, pc: bruto.pc ?? "", ...(bruto.alertas?.length ? { alertas: bruto.alertas } : {}) }
  }

  if (fonte === "cronogramas") {
    // nomes dos .mpp da pasta da carteira e o resumo dos ligados (lidos no PC que alcança a rede, 30/11/2026)
    return { ...base, pasta: bruto.pasta ?? "", arquivos: bruto.arquivos ?? [], resumos: bruto.resumos ?? {}, erros: bruto.erros ?? {}, pc: bruto.pc ?? "", ...(bruto.alertas?.length ? { alertas: bruto.alertas } : {}) }
  }

  throw new Error(`Fonte desconhecida: ${fonte}`)
}

function hojeLocal() {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

async function main(argv) {
  const [fonte, ...resto] = argv
  const armazem = criarArmazem(DADOS)
  const iData = resto.indexOf("--data")
  const hoje = iData >= 0 ? resto[iData + 1] : hojeLocal()

  if (fonte === "alvos") {
    const { registros } = await armazem.listar("projetos")
    const ativos = registros.filter(p => !p.arquivado)
    const saida = {
      peps: ativos.filter(p => p.pep).map(p => ({ projeto: p.nome, pep: p.pep, filhos: p.pepsFilhos ?? [] })),
      greendocs: ativos.filter(p => p.greendocsChaves?.length).map(p => ({ projeto: p.nome, chaves: p.greendocsChaves })),
      alocados: ativos.filter(p => p.alocadosIds?.length).map(p => ({ projeto: p.nome, ids: p.alocadosIds })),
      centrosCusto: ativos.filter(p => p.centrosCusto?.length).map(p => ({ projeto: p.nome, ccs: p.centrosCusto })),
      fasts: ativos.filter(p => p.fast).map(p => ({ projeto: p.nome, fast: p.fast })),
    }
    console.log(JSON.stringify(saida, null, 2))
    return
  }

  if (fonte === "rotina") {
    const entrada = JSON.parse((await fs.readFile(resto[0], "utf8")).replace(/^﻿/, ""))
    const arq = path.join(DADOS, "integracoes", "rotina.json")
    if (entrada.porFonte) {
      // por fonte: cada rodada troca só os alertas das fontes dela (veja gravarRotinaPorFonte)
      const { alertas } = await gravarRotinaPorFonte(DADOS, entrada.porFonte)
      console.log(`rotina.json: ${Object.keys(entrada.porFonte).join(", ")} atualizados; ${alertas.length} alertas no total`)
      return
    }
    await gravarAtomico(arq, {
      executadaEm: new Date().toISOString(), alertas: entrada.alertas ?? [],
    })
    console.log(`rotina.json gravado com ${entrada.alertas?.length ?? 0} alertas`)
    return
  }

  if (!FONTES.includes(fonte)) throw new Error(`Use: gravar-snapshot.mjs <${FONTES.join("|")}|alvos|rotina> <entrada.json>`)

  const iErro = resto.indexOf("--erro")
  if (iErro >= 0) {
    // a falha vai à parte, em falha.json (29/11/2026): o ultimo.json fica como está. Antes ele era
    // regravado a partir da cópia local e podia apagar o dado mais novo que o outro PC acabara de gravar.
    const erro = resto[iErro + 1] ?? "falha"
    await armazem.gravarFalha(fonte, { erro, pc: os.hostname() })
    console.log(`${fonte}: falha registrada (${erro})`)
    return
  }
  // o anterior é memória (histórico do Zeev, bloco C do GreenDocs, pedidos do SAP): se o ultimo.json
  // existe mas não abre (corrompido, OneDrive no meio), usa o último datado que abrir; sem nenhum,
  // não grava por cima (antes virava null em silêncio e a gravação seguinte apagava tudo)
  let anterior = null
  try {
    anterior = await armazem.snapshot(fonte)
  } catch (e) {
    for (const d of (await armazem.historico(fonte)).reverse()) {
      anterior = await armazem.snapshot(fonte, d).catch(() => null)
      if (anterior) break
    }
    if (!anterior) {
      console.log(`ALERTA: ${fonte}: ultimo.json não abre (${e.message}) e nenhum snapshot datado abriu; nada gravado para não perder a memória`)
      process.exit(1)
    }
    console.log(`ALERTA: ${fonte}: ultimo.json não abriu (${e.message}); usada a memória do snapshot de ${anterior.data}`)
  }

  const bruto = JSON.parse((await fs.readFile(resto[0], "utf8")).replace(/^﻿/, ""))
  const snap = normalizar(fonte, bruto, anterior, hoje)
  // câmbio do dia junto com o SAP: os valores convertidos de cada dia ficam reproduzíveis
  if (fonte === "sap") snap.cambio = await ptax(hoje) ?? anterior?.cambio
  const r = await armazem.gravarSnapshot(fonte, hoje, snap)
  console.log(r.gravado ? `${fonte}: snapshot de ${hoje} gravado. ${resumo(fonte, snap)}` : `${fonte}: sem mudança desde a gravação de há menos de 1 h; nada regravado (poupa o OneDrive). ${resumo(fonte, snap)}`)
}

/**
 * Memória de todos os processos do Zeev: une o que já foi visto com a coleta de hoje,
 * por número. Nada sai: o que não veio hoje fica como estava (a tela só mostra as
 * páginas mais recentes). Guarda quando foi visto pela primeira e pela última vez.
 */
export function juntarHistoricoZeev(anterior, solicitacoes, hoje) {
  const m = new Map((anterior?.historico ?? anterior?.solicitacoes ?? []).map(h => [String(h.id), { ...h, primeiraVez: h.primeiraVez ?? anterior?.data ?? hoje }]))
  for (const s of solicitacoes) {
    const velho = m.get(s.id)
    // última movimentação: a do relatório do Zeev, ou hoje se a situação, a etapa ou o responsável mudou desde a coleta anterior
    const mudou = velho && ["situacao", "etapa", "comQuem"].some(k => (s[k] ?? "") !== (velho[k] ?? ""))
    const ultimaAtualizacao = [s.ultimaAtualizacao, velho?.ultimaAtualizacao, mudou ? hoje : undefined].filter(Boolean).sort().at(-1)
    m.set(s.id, {
      ...velho, ...s,
      // RC e PEP achados antes (no formulário) não se perdem se o cartão de hoje não trouxer
      rc: s.rc || velho?.rc || "", pep: s.pep || velho?.pep || "", detalheLido: s.detalheLido || velho?.detalheLido || undefined,
      descritivo: s.descritivo || velho?.descritivo || undefined, justificativa: s.justificativa || velho?.justificativa || undefined,
      empresa: s.empresa || velho?.empresa || undefined, estimativa: s.estimativa || velho?.estimativa || undefined,
      itens: s.itens || velho?.itens || undefined, formularioV: s.formularioV ?? velho?.formularioV,
      // formulário inteiro, tabelas, anexos e etapas: só a leitura do relatório traz; o cartão de hoje não apaga
      formulario: s.formulario ?? velho?.formulario, tabelas: s.tabelas ?? velho?.tabelas, anexos: s.anexos ?? velho?.anexos,
      etapasZeev: s.etapasZeev ?? velho?.etapasZeev, etapaLida: s.etapaLida ?? velho?.etapaLida,
      // link da própria solicitação (/2.0/audit) vale mais que o da lista geral, que o cartão traz
      url: [s.url, velho?.url].find(u => /\/2\.0\/audit/.test(u ?? "")) ?? s.url ?? velho?.url,
      detalheErro: s.detalheErro || velho?.detalheErro || undefined,
      ultimaAtualizacao,
      // o cartão de muitos processos não traz a data; a do relatório (1ª etapa) fica
      aberturaEm: s.aberturaEm || velho?.aberturaEm || "",
      primeiraVez: velho?.primeiraVez ?? hoje, ultimaVez: hoje,
      // vista de novo: a situação é a de hoje (08/12/2026)
      situacaoDesconhecidaDesde: undefined, situacaoAnterior: undefined,
    })
  }
  // em andamento na memória e sem ser vista (nem conferida pelo número) há mais de 7 dias (08/12/2026):
  // a situação é desconhecida e não conta mais como aberta (as telas filtram aberta !== false); a coleta
  // continua conferindo e, achada, volta com a situação de hoje
  const vistas = new Set(solicitacoes.map(s => String(s.id)))
  const corteVista = new Date(Date.parse(hoje) - DIAS_SITUACAO_ZEEV * 86400000).toISOString().slice(0, 10)
  for (const h of m.values()) {
    const vista = h.ultimaVez ?? h.primeiraVez ?? hoje
    if (!vistas.has(String(h.id)) && h.aberta !== false && vista < corteVista) Object.assign(h, { aberta: false, situacaoAnterior: h.situacao, situacao: "Situação desconhecida", situacaoDesconhecidaDesde: vista })
  }
  // o que ficou fora da coleta (zeev.empresasFora, pedido de 23/10/2026) sai também da memória;
  // processo encerrado e sem movimento há mais de 2 anos também (a memória só crescia); a de situação
  // desconhecida não é encerrada e fica (08/12/2026)
  const corte = new Date(Date.parse(hoje) - ANOS_MEMORIA_ZEEV * 365 * 86400000).toISOString().slice(0, 10)
  const velhoDemais = h => h.aberta === false && !h.situacaoDesconhecidaDesde && (h.ultimaAtualizacao || h.ultimaVez || hoje) < corte
  return [...m.values()].filter(h => !foraDaColeta(h) && !velhoDemais(h)).sort((a, b) => Number(b.id) - Number(a.id))
}
const ANOS_MEMORIA_ZEEV = 2
const DIAS_SITUACAO_ZEEV = 7

/**
 * A coleta via Claude às vezes grava os itens sem "bloco"; a tela só mostra A e B,
 * então o painel ficava vazio. Comigo = A; termo (TAP/TEP/TRP/TRD/SM) = B.
 */
// comigo: o primeiro nome de pessoas.eu, sem acento (o antigo /nome/i), montado uma vez por nome
let comigo = { eu: null, re: null }
function regexComigo() {
  const eu = obterConfig().pessoas.eu
  if (comigo.eu !== eu) comigo = { eu, re: new RegExp(escaparRegex(semAcento(primeiroNome(eu))), "i") }
  return comigo.re
}
// número de termo: "-U-<código da entidade>-" (empresa.codigoDocumento), montado uma vez por código
let termo = { codigo: null, re: null }
function regexTermo() {
  const codigo = obterConfig().empresa.codigoDocumento
  if (termo.codigo !== codigo) termo = { codigo, re: new RegExp(`-U-${escaparRegex(codigo)}-`, "i") }
  return termo.re
}
export function blocoProvavel(d) {
  if (regexComigo().test(d.comQuem ?? "")) return "A"
  if (/^termo\b|solicita[cç][aã]o de mudan/i.test(d.titulo ?? "") || regexTermo().test(d.item ?? "")) return "B"
  return undefined
}

function vazio(fonte) {
  return { sap: { peps: [], rcs: [] }, zeev: { solicitacoes: [], tarefas: [] }, greendocs: { itens: [] }, alocados: { projetos: [], backlog: [] }, engv10: { fasts: [] }, outlook: { emails: [], agenda: [] }, rainbow: { contratos: [] }, demandas: { demandas: [] }, cronogramas: { arquivos: [], resumos: {} }, arquivos: { pastas: {} } }[fonte]
}

function resumo(fonte, s) {
  if (fonte === "sap") return `${s.peps.length} PEPs, ${s.rcs.length} RCs, ${s.rcs.filter(r => r.liberadaDesdeOntem).length} liberadas desde a última coleta`
  if (fonte === "greendocs") return `${s.itens.length} itens, ${s.itens.filter(i => i.novoParado).length} passaram de 7 dias parados`
  if (fonte === "zeev") return `${s.solicitacoes.length} solicitações, ${s.tarefas.length} tarefas, ${s.historico?.length ?? 0} processos na memória`
  if (fonte === "alocados") return `${s.projetos.length} atividades, ${s.projetos.filter(a => a.atrasado).length} atrasadas`
  if (fonte === "outlook") return `${s.emails.length} emails importantes sem resposta, ${s.agenda.length} compromissos`
  if (fonte === "rainbow") {
    const p = s.contratos.flatMap(c => c.empresas).flatMap(e => e.pendencias)
    const n = v => p.filter(x => x.nivel === v).length
    return `${s.contratos.length} contratos, ${n("vencido")} vencidos, ${n("falta")} faltando, ${n("avencer")} a vencer`
  }
  if (fonte === "demandas") return `${s.demandas.length} demandas, ${s.demandas.filter(d => d.aguardandoEstimativa).length} aguardando estimativa, ${s.demandas.filter(d => d.bloqueado).length} bloqueadas`
  if (fonte === "cronogramas") return `${s.arquivos.length} cronogramas na pasta, ${Object.keys(s.resumos).length} lidos`
  if (fonte === "arquivos") return `${Object.keys(s.pastas).length} pastas de projeto, ${Object.values(s.pastas).reduce((n, p) => n + (p.arquivos?.length ?? 0), 0)} arquivos`
  return `${s.fasts.length} FASTs`
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(e => {
    console.error(e.message)
    process.exit(1)
  })
}
