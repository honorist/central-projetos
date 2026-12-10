// Coletor direto do SAP (sem o Claude), com várias janelas em paralelo (padrão 2: o limite do usuário).
// Só leitura: S_ALR_87013558 (carteira e partidas individuais), ME5A (RCs do PEP) e
// ME53N (liberação e pedido de cada RC). Usa o motor do MCP do SAP (scripts/sap-motor.mjs).
//
// Uso: node scripts/sap-coletar.mjs <saida.json>             coleta completa
//      node scripts/sap-coletar.mjs <saida.json> --rc 10xxx  só a liberação de uma RC
//
// Fila de trabalho repartida entre as janelas; cada uma só age na janela que abriu e
// todas fecham no fim. O que não der para ler vira "ALERTA:" e mantém o dado anterior.
// Eliminação da RC (lixeira na ME53N) não é legível por script: a marca vem da coleta
// anterior e nunca se perde.

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { abrirSessoes, encerrar, garantirLogado, gravarChamadas, numSap, recomecarMotor, sessaoTravada } from "./sap-motor.mjs"
import { DIR_LOGS } from "../server/log.mjs"
import { STATUS_FECHADO } from "../server/projetos-ativos.mjs"
import { alertaSumidos, conferirSumidos, listarSumidos, resumoSumidos, semMarcaDeMantido } from "./sumidos.mjs"
import { alvosComEscolhidos, lerContratosArquivoSync } from "../server/contratos-acompanhados.mjs"
import { entregueDoHistorico, precisaMe23n, recalcularContrato, situacaoPedido, statusDeContrato } from "./pedido-situacao.mjs"
import { pedidosDaListaMe2n, statusDaLista } from "./me2n-lista.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const DADOS = process.env.CENTRAL_DADOS ?? path.join(AQUI, "..", "dados")
// o usuário só pode abrir 2 janelas além da dele (05/11/2026): a 3ª dava "Número máximo de modos SAP GUI alcançado"
const JANELAS = Number(process.env.SAP_JANELAS ?? 2)
const DIAS_RECONFERIR = 7 // RC aberta sem mudança na ME5A é reconferida na ME53N só a cada 7 dias
// ME23N tem prazo dentro da coleta: com 150 pedidos (~1 min cada) a coleta passava dos 30 min, era
// encerrada sem gravar e a seguinte começava do zero. O que não couber fica para a próxima rodada.
const ME23N_MAX_MS = Number(process.env.SAP_ME23N_MAX_MIN ?? 12) * 60000
// "Verificar todos" e a verificação completa do projeto não têm o prazo da ME23N, mas a Central encerra
// a coleta aos 30 min e aí nada era gravado (05/11/2026: 47 de 150 pedidos lidos e perdidos). Elas param
// aos 25 min desde o início, gravam o que leram e o resto vai no próximo clique (o já lido não volta).
// O prazo conta do início do processo, não da tentativa (08/12/2026): o orquestrador mata o processo aos
// 30 min, então a 2ª tentativa (SAP caiu no começo) não ganha prazo novo, senão seria morta sem gravar.
const INICIO_MS = Date.now()
// início da tentativa (1ª ou a que recomeçou): só para o registro das chamadas ao motor
let inicioTentativa = INICIO_MS
const PRAZO_TOTAL_MS = Number(process.env.SAP_PRAZO_TOTAL_MIN ?? 25) * 60000
const COLS_CARTEIRA = ["orcamento", "real", "compromisso", "planres", "disposto", "disponivel"]
const ALERTAS = []
const alerta = m => { if (!ALERTAS.includes(m)) ALERTAS.push(m); console.log(`ALERTA: ${m}`) }

const pepSemPontos = pep => String(pep).replace(/[\s.-]/g, "")
const dataBR = s => String(s ?? "").replace(/^(\d{2})\.(\d{2})\.(\d{4})$/, "$1/$2/$3")
const nomeProprio = s => String(s ?? "").trim().toLowerCase().replace(/(^|\s)\p{L}/gu, c => c.toUpperCase())
const coluna = (alv, ...titulos) => alv.colunas.findIndex(c => titulos.some(t => (c.titulo ?? "").trim() === t || c.nome === t))

// ---------------------------------------------------------------- leituras
export async function carteira(s, pep, primeira) {
  await s.abrir("S_ALR_87013558", undefined, true)
  // popup "Perfil BD" só na primeira vez em cada janela
  if (primeira) await s.agir({ campos: { "wnd[1]/usr/ctxtTCNT-PROF_DB": "000000000001" }, tecla: "enter" }).catch(() => null)
  const t = await s.agir({ campos: { "usr/ctxtCN_PSPNR-LOW": pep, "usr/ctxtCN_PROJN-LOW": "" }, selecionar: ["usr/radLISTE"], tecla: "f8" })
  if (!/s[íi]ntese|sintese|Executar/i.test(t.janelas[0]?.titulo ?? "")) throw new Error(`relatório não executou${t.janelas[0]?.status ? `: ${t.janelas[0].status.texto}` : ""}`)
  const cel = await s.celulas()
  const porLinha = new Map()
  for (const [c, l, tx] of cel) porLinha.set(l, [...(porLinha.get(l) ?? []), [c, tx]])
  const linhas = []
  for (const [lin, cs] of [...porLinha].sort((a, b) => a[0] - b[0])) {
    cs.sort((a, b) => a[0] - b[0])
    const iPep = cs.findIndex(([, tx]) => /^PEP\s+\S/.test(tx.trim()))
    if (iPep < 0) continue
    const obj = cs[iPep][1].trim().replace(/^PEP\s+/, "")
    const desc = (cs.slice(iPep + 1).find(([, tx]) => tx.trim() && !/^[\s\d.,-]+$/.test(tx)) ?? [, ""])[1].trim()
    const nums = cs.filter(([c, tx]) => c > cs[iPep][0] && /\d/.test(tx) && /^[\s\d.,-]+$/.test(tx))
    const v = { pep: obj, descricao: desc, linha: lin, col: {} }
    COLS_CARTEIRA.forEach((k, i) => { if (nums[i]) { v[k] = numSap(nums[i][1]); v.col[k] = nums[i][0] } })
    // o relatório vem em 3 blocos de 6 colunas: "Total de anos", "Anos precedentes" e o ano atual.
    // Real e compromisso dos anos precedentes = o acumulado até 31/12 do ano passado (ponto da curva financeira)
    if (nums.length >= 3 * COLS_CARTEIRA.length) {
      v.realAnterior = numSap(nums[COLS_CARTEIRA.length + 1][1])
      v.compromissoAnterior = numSap(nums[COLS_CARTEIRA.length + 2][1])
    }
    linhas.push(v)
  }
  const topo = linhas.find(l => l.pep === pep) ?? linhas[0]
  if (!topo) throw new Error("linha do PEP não apareceu no relatório")
  const txt = cel.map(([, , tx]) => tx).join(" ")
  const m = /\b(USD|BRL|EUR)\b|US\$|R\$/.exec(txt)
  return { linhas, topo, moeda: m ? ({ "US$": "USD", "R$": "BRL" }[m[0]] ?? m[0]) : null }
}

/** Partidas individuais (real ou compromisso) a partir da célula do PEP pai. */
export async function partidas(s, pep, topo, qual) {
  if (!topo.col[qual] || !topo[qual]) return null
  await s.abrir("S_ALR_87013558", undefined, true)
  await s.agir({ campos: { "usr/ctxtCN_PSPNR-LOW": pep, "usr/ctxtCN_PROJN-LOW": "" }, selecionar: ["usr/radLISTE"], tecla: "f8", leve: true })
  const r = await s.agir({ foco: `usr/lbl[${topo.col[qual]},${topo.linha}]`, menu: "Ir para > Chamar relatório > Partidas individuais" })
  if (!r.janelas[0].campos.some(c => c.tipo === "alv")) throw new Error(`partidas de ${qual} não abriram`)
  return s.alv({ max: 5000 })
}

/** Número de RC de verdade (o total do ALV vem com o campo vazio e somava R$ 17 mi como se fosse uma RC). */
const ehRc = rc => /^\d+$/.test(String(rc ?? "").trim())

/**
 * Layout do ALV que a coleta usa na ME2N e na ME5A. Em 05/11/2026 os layouts globais padrão mudaram
 * para todos: ME2N /PEDIDOSF (sem Contrato/Preço/Moeda e com filtro: 9 linhas em vez de 121) e ME5A
 * /RTELES11456 (com filtro: 0 RCs do PEP em vez de 15). O CENTRAL é do usuário HDFILHO, em cada uma
 * (1DEFAULT + as colunas que a coleta lê, sem filtro), e é escolhido sempre, sem depender do padrão.
 */
const LAYOUT = process.env.SAP_LAYOUT ?? "CENTRAL"

/** Linha do layout `nome` na lista "Selecionar layout" (coluna VARIANT); -1 se não houver. Exportado para teste. */
export function linhaDoLayout(alv, nome) {
  const i = coluna(alv, "VARIANT")
  return i < 0 ? -1 : alv.linhas.findIndex(l => String(l[i] ?? "").trim() === nome)
}

/** Troca o ALV aberto para o layout CENTRAL (Configurações > Layout > Selecionar, duplo clique). */
async function usarLayout(s, tcode) {
  const t = await s.agir({ menu: "Configurações > Layout > Selecionar" })
  const id = t.janelas[1]?.campos.find(c => c.tipo === "alv")?.id
  if (!id) throw new Error(`a lista de layouts da ${tcode} não abriu`)
  // filtro "Específico usuário" (chave X): a lista cai de ~750 layouts (todos os usuários) para os do
  // usuário; ler a lista inteira a cada troca deixava a etapa de contratos em 165 s (era 28 s). Sem o filtro, lê tudo.
  const filtro = t.janelas[1].campos.find(c => c.tipo === "combo" && /USPEC_LBOX$/.test(c.id))?.id
  if (filtro) await s.agir({ janela: 1, campos: { [filtro]: "X" }, leve: true }).catch(() => null)
  // só a coluna do nome: a lista da ME5A tem ~750 layouts
  const linha = linhaDoLayout(await s.alv({ id, max: 3000, colunas: ["VARIANT"] }), LAYOUT)
  if (linha < 0) {
    await s.agir({ janela: 1, tecla: "cancelar", leve: true }).catch(() => null)
    throw new Error(`layout ${LAYOUT} não existe na ${tcode} do usuário (criar: 1DEFAULT + as colunas que a coleta lê, sem filtro)`)
  }
  const r = await s.agir({ janela: 1, alv_duplo_clique: { id, linha, coluna: "VARIANT" } })
  return colunasDaGrade(r)
}

/** Nomes das colunas da grade principal, na ordem (a "assinatura" do layout). Exportado para teste. */
export const colunasDaGrade = tela => (tela?.janelas?.[0]?.campos.find(c => c.tipo === "alv")?.colunas ?? []).map(c => c.nome).join(",")

/**
 * Garante o CENTRAL na grade que acabou de abrir. Desde 05/11/2026 o CENTRAL é o padrão do usuário na
 * ME2N e na ME5A, mas não dá para confiar só nisso (o padrão já mudou uma vez): a 1ª grade de cada
 * transação troca para o CENTRAL e guarda as colunas dele; as seguintes, com as mesmas colunas, já
 * estão nele e pulam a troca (~6 s cada; eram 9+ trocas por coleta).
 */
const assinaturaCentral = new Map()
async function garantirLayout(s, tcode, tela) {
  const atual = colunasDaGrade(tela)
  if (atual && assinaturaCentral.get(tcode) === atual) return
  const central = await usarLayout(s, tcode)
  if (central) assinaturaCentral.set(tcode, central)
}

export async function me5a(s, pep) {
  await s.abrir("ME5A", undefined, true)
  const t = await s.agir({ campos: { "usr/ctxtBA_BANFN-LOW": "", "usr/ctxtS_PSEXT-LOW": `${pepSemPontos(pep)}*`, "usr/ctxtS_FLIEF-LOW": "", "usr/chkP_ERLBA": true }, tecla: "f8" })
  if (!t.janelas[0].campos.some(c => c.tipo === "alv")) return [] // "nenhuma requisição" para o PEP
  await garantirLayout(s, "ME5A", t) // grade vazia pode ser só o filtro do layout padrão
  return rcsDaMe5a(await s.alv({ max: 3000 }), pep)
}

/**
 * Itens de RC do ALV da ME5A. O layout CENTRAL tem uma linha de cabeçalho por RC (só o número, sem
 * item), que entrava como item vazio: a RC 109999001 saiu "(3 itens)" sem texto, data e moeda
 * (05/11/2026). Só linha com RC e item. Exportado para teste.
 */
export function rcsDaMe5a(a, pep) {
  const [iRc, iIt, iTx, iMo, iVl, iSt, iDt, iLib] = ["BANFN", "BNFPO", "TXZ01", "WAERS", "GSWRT", "STATU", "BADAT", "FRGKZ"].map(n => coluna(a, n))
  return a.linhas.map(l => ({ rc: String(l[iRc] ?? "").trim(), item: String(l[iIt] ?? "").trim(), descricao: l[iTx], moeda: l[iMo], valor: numSap(l[iVl]), status: l[iSt], criadaEm: dataBR(l[iDt]), lib: l[iLib], pepPai: pep }))
    .filter(l => ehRc(l.rc) && l.item)
}

/** Abre a RC na ME53N pela ME5A (filtro da RC e duplo clique; o usuário não abre a ME53N direto). */
async function abrirRc(s, rc) {
  await s.abrir("ME5A", "ME53N (pela ME5A)", true)
  const t1 = await s.agir({ campos: { "usr/ctxtBA_BANFN-LOW": rc, "usr/ctxtS_PSEXT-LOW": "", "usr/ctxtS_FLIEF-LOW": "", "usr/chkP_ERLBA": true }, tecla: "f8" })
  const grade = t1.janelas[0].campos.find(c => c.tipo === "alv")
  // sem grade nenhuma é tela inesperada (popup, outra transação), não "RC inexistente" (revisão 29/11/2026)
  if (!grade) throw new Error(`RC ${rc}: a ME5A não mostrou a lista (tela inesperada: ${t1.janelas[0]?.titulo ?? "?"})`)
  // grade vazia ou sem a coluna ReqC: é o layout padrão (filtro); com a RC na tela, poupa a troca (~3 s por RC)
  if (!grade.linhas || !(grade.colunas ?? []).some(c => c.nome === "BANFN")) await garantirLayout(s, "ME5A", t1)
  // a linha da RC (no CENTRAL a 1ª linha é vazia e a 2ª é o cabeçalho da RC): o clique na linha 0 não
  // abria nada e a liberação era lida na própria lista da ME5A (05/11/2026: RC 109999001 sem etapas)
  const linha = linhaDaRc(await s.alv({ max: 50, colunas: ["BANFN", "BNFPO"] }), rc)
  if (linha < 0) throw new Error(`RC ${rc} não apareceu na ME5A`)
  let t = await s.agir({ alv_duplo_clique: { linha, coluna: "BANFN" } })
  // RC com itens sem autorização: o SAP avisa num popup ("Não foi possível selecionar todos os itens") e,
  // com Enter, abre a RC só com os itens visíveis. O título da janela principal ainda pode ser o da RC
  // anterior enquanto o popup está de pé. Lê o que dá e marca (08/12/2026)
  let itensOcultos = false
  const popup = indiceDoAvisoDeItens(t)
  if (popup >= 0) {
    t = await s.agir({ janela: popup, tecla: "enter" })
    itensOcultos = true
    alerta(`RC ${rc}: o SAP não mostrou todos os itens (sem acesso a parte deles); lidos só os visíveis`)
  }
  if (!(t.janelas[0]?.titulo ?? "").includes(rc)) throw new Error(`RC ${rc} não abriu na ME53N (tela: ${t.janelas[0]?.titulo ?? "?"})`)
  return { t, itensOcultos }
}

/** Índice da janela do aviso "Não foi possível selecionar todos os itens" da ME53N (-1 se não há). Exportado para teste. */
export function indiceDoAvisoDeItens(tela) {
  const semAcento = v => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "")
  return (tela?.janelas ?? []).findIndex((j, i) => i > 0 && (j.campos ?? []).some(c => /selecionar todos os itens/i.test(semAcento(c.valor))))
}

/**
 * Linha do 1º item da RC na grade (colunas BANFN e BNFPO): o duplo clique só abre a ME53N numa linha de
 * item; nem a linha vazia nem a de cabeçalho da RC abrem. -1 se não houver. Exportado para teste.
 */
export function linhaDaRc(alv, rc) {
  const [iRc, iIt] = [coluna(alv, "BANFN"), coluna(alv, "BNFPO")]
  return alv.linhas.findIndex(l => String(l[iRc] ?? "").trim() === String(rc) && (iIt < 0 || String(l[iIt] ?? "").trim()))
}

/** Pedidos dos itens da RC (grade de itens da ME53N, coluna Pedido). */
async function pedidosDaRc(s, campos) {
  const idItens = campos.find(c => c.tipo === "alv" && /GRIDCONTROL/.test(c.id))?.id
  if (!idItens) return []
  const it = await s.alv({ id: idItens, max: 200 })
  const [iItem, iPed] = [coluna(it, "BNFPO"), coluna(it, "EBELN")]
  return it.linhas.filter(l => l[iItem] && String(l[iPed] ?? "").trim()).map(l => ({ item: String(l[iItem]).trim(), pedido: String(l[iPed]).trim() }))
}

/** RCs de cada contrato na grade da ME5A de um fornecedor (colunas ReqC e Contrato): contrato -> RCs. Exportado para teste. */
export function rcsPorContratoDoAlv(a) {
  const [iRc, iK] = [coluna(a, "BANFN"), coluna(a, "KONNR")]
  if (iK < 0) throw new Error("ME5A sem a coluna Contrato (layout mudou)")
  const m = new Map()
  for (const l of a.linhas) {
    const [rc, contrato] = [String(l[iRc] ?? "").trim(), String(l[iK] ?? "").trim()]
    if (!rc || !contrato) continue
    if (!m.has(contrato)) m.set(contrato, new Set())
    m.get(contrato).add(rc)
  }
  return new Map([...m].map(([k, v]) => [k, [...v]]))
}

/**
 * RCs dos contratos de um fornecedor: ME5A pelo fornecedor fixo, inclusive as concluídas, uma vez só por
 * fornecedor (antes era uma ME5A por contrato, e o fornecedor com dois contratos era lido duas vezes).
 */
async function rcsDoFornecedor(s, lifnr) {
  await s.abrir("ME5A", undefined, true)
  const t = await s.agir({ campos: { "usr/ctxtBA_BANFN-LOW": "", "usr/ctxtS_PSEXT-LOW": "", "usr/ctxtS_FLIEF-LOW": lifnr, "usr/chkP_ERLBA": true }, tecla: "f8" })
  if (!t.janelas[0].campos.some(c => c.tipo === "alv")) return new Map()
  await garantirLayout(s, "ME5A", t)
  return rcsPorContratoDoAlv(await s.alv({ max: 3000 }))
}

// ---------------------------------------------------------------- o que não precisa voltar ao SAP
/** Consulta que sempre falha (sem autorização, RC que não abre) só é tentada de novo a cada 5 dias (pedido do usuário, 11/11/2026). */
export const DIAS_FALHA = 5
const maisDias = (iso, dias) => new Date(Date.parse(iso) + dias * 86400000).toISOString().slice(0, 10)
const diaMes = iso => iso.slice(5).split("-").reverse().join("/")

/** A falha guardada ainda vale? Devolve { em, motivo, voltaEm } ou null (aí a consulta volta ao SAP). Exportado para teste. */
export function falhaVigente(falhas, chave, hojeISO, dias = DIAS_FALHA, versao) {
  const f = falhas?.[chave]
  if (!f?.em) return null
  // falha guardada por um leitor mais velho: o leitor mudou, tenta de novo já (09/12/2026)
  if (versao !== undefined && f.versao !== versao) return null
  const voltaEm = maisDias(f.em, dias)
  return hojeISO < voltaEm ? { ...f, voltaEm } : null
}

/**
 * Versão do leitor do texto da RC na ME53N. Suba quando corrigir a leitura: as RCs guardadas como
 * "não abriu" pela versão anterior voltam ao SAP na próxima coleta (09/12/2026: aviso de itens escondidos).
 */
export const LEITOR_ME53N = 2

/** Partidas da S_ALR sem mudança nos totais são relidas de qualquer jeito a cada 7 dias (pedido do usuário, 11/11/2026). */
export const DIAS_PARTIDAS = 7
/**
 * Realizado do PEP (US$) que os pedidos não explicam acima disto = lista de pedidos incompleta: as partidas
 * são relidas. Abaixo fica como lançamento direto no PEP (a linha "realizado sem pedido" da tela).
 */
export const FOLGA_REAL_SEM_PEDIDO = 1000
/**
 * Folga do PEP: US$ 1.000 ou 1% do realizado, o maior. O total da carteira e a soma das partidas da S_ALR
 * podem diferir um pouco (07/12/2026: US$ 3.468 em US$ 457.757, sem pedido nenhum que explique); sem a
 * parte em %, esse PEP seria relido em toda coleta.
 */
export const folgaRealSemPedido = (pep, linhas) => Math.max(FOLGA_REAL_SEM_PEDIDO, 0.01 * Math.abs(linhas.find(l => l.pep === pep)?.real ?? 0))
/** Realizado da linha do PEP menos o realizado dos pedidos dele. Exportado para teste. */
export function realSemPedidos(pep, linhas, pedidos) {
  const topo = linhas.find(l => l.pep === pep)
  if (!topo) return 0
  const explicado = (pedidos ?? []).filter(p => String(p.pep ?? "").startsWith(pep)).reduce((s, p) => s + (p.realUsd ?? 0), 0)
  return (topo.real ?? 0) - explicado
}
const mesmoValor = (a, b) => Math.abs((a ?? 0) - (b ?? 0)) < 0.005

/**
 * As partidas de real e de compromisso do PEP podem ficar as da coleta anterior? Só se a carteira lida
 * agora tem os mesmos elementos PEP, com real e compromisso iguais aos da coleta anterior, e as partidas
 * foram lidas há menos de 7 dias. A verificação completa do projeto relê sempre (quem chama decide).
 * Não mexe na aprovação: as RCs (ME5A e ME53N) e a liberação dos pedidos (ME23N) são lidas à parte. Exportado para teste.
 */
export function podePularPartidas({ pep, linhas, pepsAntes, lidaEm, hojeISO, dias = DIAS_PARTIDAS, pedidosAntes }) {
  if (!lidaEm || !pepsAntes || hojeISO >= maisDias(lidaEm, dias)) return false
  // os pedidos conhecidos não explicam o realizado do PEP: relê (07/12/2026: um projeto com
  // US$ 457 mil realizados e nenhum pedido na lista porque as partidas não voltavam a ser lidas)
  if (pedidosAntes && realSemPedidos(pep, linhas, pedidosAntes) > folgaRealSemPedido(pep, linhas)) return false
  const antes = pepsAntes.filter(p => String(p.pep ?? "").startsWith(pep))
  if (!linhas.length || antes.length !== linhas.length) return false
  return linhas.every(l => { const a = antes.find(p => p.pep === l.pep); return !!a && mesmoValor(a.real, l.real) && mesmoValor(a.compromisso, l.compromisso) })
}

/** Quebras de linha do SAP viram \n; linhas vazias saem. Exportado para teste. */
export const limparTextoRc = t => String(t ?? "").replace(/\r\n?/g, "\n").split("\n").map(l => l.trim()).filter(Boolean).join("\n") || undefined

/** Texto de cabeçalho da RC (o que é o serviço, PEP, consultor) e os pedidos dos itens, na ME53N. */
async function textoDaRc(s, rc) {
  const { t } = await abrirRc(s, rc)
  const aba = t.janelas[0].campos.find(c => c.tipo === "aba" && /tabpTABREQHDT1$/.test(c.id))
  const t2 = aba ? await s.agir({ selecionar: [aba.id.replace(/^.*?wnd\[\d+\]\//, "")] }) : t
  const campos = t2.janelas[0].campos
  const texto = limparTextoRc(campos.find(c => c.tipo === "textoLongo" && /REQ_HEADER_DETAIL/.test(c.id))?.valor)
  return { rc, texto, pedidos: [...new Set((await pedidosDaRc(s, campos)).map(p => p.pedido))] }
}

/** ME53N de uma RC (pela ME5A com o filtro da RC e duplo clique): liberação, PEP do item e pedido. */
export async function lerRc(s, rc) {
  const aberta = await abrirRc(s, rc)
  let t = aberta.t
  // a grade da liberação só existe com a aba "Estrat.liberação" aberta; o SAP lembra a última aba, e a
  // leitura do texto da RC deixa a "Textos" (05/11/2026: RC 109999001 saía sem nenhuma etapa)
  const abaLib = t.janelas[0].campos.find(c => c.tipo === "aba" && /tabpTABREQHDT2$/.test(c.id))
  if (abaLib && !t.janelas[0].campos.some(c => c.tipo === "alv" && /RELEASE_INFO_REQHD/.test(c.id)))
    t = await s.agir({ selecionar: [abaLib.id.replace(/^.*?wnd\[\d+\]\//, "")] })
  const campos = t.janelas[0].campos
  const idRel = campos.find(c => c.tipo === "alv" && /RELEASE_INFO_REQHD/.test(c.id))?.id
  // o campo (ctxt...), não o rótulo (lbl...) que tem o texto "Elemento PEP"
  const pepItem = campos.find(c => /ctxtCOBL-PS_POSID$/.test(c.id))?.valor?.trim() || undefined
  const liberadas = [], pendentes = []
  let aguardando
  if (idRel) {
    const rel = await s.alv({ id: idRel, max: 20 })
    const [iCod, iResp, iEst] = [coluna(rel, "REL_CODE"), coluna(rel, "STEXT"), coluna(rel, "ICON")]
    for (const l of rel.linhas) {
      const cod = String(l[iCod]).trim()
      if (/efetuada/i.test(l[iEst] ?? "")) liberadas.push(cod)
      else {
        pendentes.push(cod)
        if (!aguardando) aguardando = iResp >= 0 && l[iResp] ? `${cod} com ${nomeProprio(l[iResp])}` : `${cod}`
      }
    }
  }
  return { rc, liberadas, pendentes, aguardando, pep: pepItem, pedidos: await pedidosDaRc(s, campos), ...(aberta.itensOcultos ? { itensOcultos: true } : {}) }
}

// ---------------------------------------------------------------- contratos
/**
 * Contratos a acompanhar: os que aparecem nas OS do Zeev ("Número de contrato" e "Nome da
 * empresa" = "999001 - CONTRATADA ..."), com o limite informado na OS mais recente. O contrato em si
 * (ME33K/ME3N) o usuário não tem autorização para abrir; os pedidos vêm da ME2N do fornecedor.
 */
export function contratosDoZeev(historico) {
  const m = new Map()
  const num = s => { const t = String(s ?? "").trim(); if (!t) return undefined; const n = /,/.test(t) ? Number(t.replace(/\./g, "").replace(",", ".")) : Number(t); return Number.isFinite(n) ? n : undefined }
  for (const z of [...(historico ?? [])].sort((a, b) => Number(a.id) - Number(b.id))) {
    const campos = (z.formulario ?? []).flatMap(b => b.campos ?? [])
    const campo = re => campos.find(c => re.test(c.rotulo ?? "") && c.valor)?.valor ?? ""
    const contrato = campo(/^N[uú]mero de contrato/i).replace(/\D/g, "")
    if (!contrato) continue
    const empresa = campo(/^Nome da empresa/i)
    const c = m.get(contrato) ?? { contrato, os: [] }
    const [, cod, nome] = /^\s*(\d+)\s*-\s*(.*)$/.exec(empresa) ?? []
    if (cod) { c.fornecedorCodigo = cod; c.fornecedor = nome.trim() }
    c.limite = num(campo(/^Limite contrato/i)) ?? c.limite
    c.os.push(z.id)
    m.set(contrato, c)
  }
  return [...m.values()].filter(c => c.fornecedorCodigo)
}

/**
 * Contratos das OS do Zeev; se o snapshot do Zeev não deu para ler ou veio sem nenhum contrato (em 16/11/2026
 * o OneDrive trocou o arquivo enquanto o Zeev e o SAP coletavam juntos e a aba Contratos ficou só com o
 * escolhido à mão), ficam os contratos de OS da coleta anterior do SAP, com aviso.
 */
export function contratosDoZeevOuAnteriores(zeev, anteriores) {
  const lidos = contratosDoZeev(zeev?.historico)
  if (lidos.length) return { contratos: lidos }
  const deOs = (anteriores ?? []).filter(c => c.os?.length && c.fornecedorCodigo)
    .map(({ contrato, fornecedorCodigo, fornecedor, limite, os }) => ({ contrato, fornecedorCodigo, fornecedor, ...(limite !== undefined ? { limite } : {}), os }))
  if (!deOs.length) return { contratos: [] }
  return { contratos: deOs, aviso: `contratos: o snapshot do Zeev ${zeev ? "veio sem nenhuma OS de contrato" : "não pôde ser lido"}; usei os ${deOs.length} contrato(s) da coleta anterior do SAP` }
}

/**
 * Valor fixado do contrato no SAP: ME33K > contrato > cabeçalho (F6, o chapéu) > "Val.fixado" (EKKO-KTWRT),
 * com a validade. null quando o usuário não tem autorização para o grupo de compradores do contrato
 * (ex.: o 550): aí vale o limite da OS do Zeev, como antes.
 */
async function valorFixadoMe33k(s, contrato) {
  await s.abrir("ME33K", undefined, true)
  const t = await s.agir({ campos: { "usr/ctxtRM06E-EVRTN": contrato }, tecla: "enter" })
  const status = t.janelas[0]?.status?.texto ?? ""
  // sem autorização para o grupo de compradores: avisa (vale o limite da OS) em vez de sumir calado
  if (/autoriza/i.test(status)) return { semAutorizacao: status.trim() }
  if (!/s[íi]ntese|itens/i.test(t.janelas[0]?.titulo ?? "")) return null
  const c = await s.agir({ botao: "tbar[1]/btn[6]" })
  const campo = sufixo => c.janelas[0]?.campos.find(x => x.id?.endsWith(sufixo))?.valor
  const valor = numSap(campo("txtEKKO-KTWRT"))
  if (!Number.isFinite(valor) || valor <= 0) return null
  return { valorFixado: valor, moeda: campo("ctxtEKKO-WAERS")?.trim() || undefined, validadeInicio: dataBR(campo("ctxtEKKO-KDATB")) || undefined, validadeFim: dataBR(campo("ctxtEKKO-KDATE")) || undefined }
}

/** ME2N do fornecedor: todos os itens de pedido, com o contrato (KONNR) de cada um. */
const me2nFornecedor = (s, lifnr) => me2n(s, { lifnr })
/** ME2N de um pedido só: itens com valor (quantidade x preço) e a marca de eliminado. */
const me2nPedido = (s, pedido) => me2n(s, { pedido })

// (layout CENTRAL: ver usarLayout, lá em cima)

/**
 * O SAP fechou no meio da coleta (janela que sumiu, nenhuma sessão logada): cada leitura vira só um
 * alerta e a coleta terminava "ok", gravando o que sobrou por cima do dado bom (05/11/2026: 20 RCs e
 * 23 pedidos no lugar de 27 e 33). Aí a coleta não vale: sai com erro e fica a anterior. Exportado para teste.
 */
export const sapCaiu = alertas => alertas.some(a => /n[aã]o existe mais|nenhuma sess[aã]o sap logada|o SAP travou|janela do SAP travada/i.test(a))
export const MSG_SAP_CAIU = "o SAP travou ou foi fechado no meio da coleta; nada foi gravado e fica a coleta anterior (a Central tenta de novo sozinha em 10 min)"

/**
 * O SAP caiu no meio e nada foi gravado (08/12/2026: duas coletas seguidas perderam o SAP Logon logo depois
 * do login, de manhã): a coleta fecha o que abriu, loga de novo e recomeça na hora, uma vez só, em vez de
 * esperar a nova tentativa de 10 min. Exportado para teste.
 */
export const recomecaDepoisDaQueda = (erro, jaRecomecou) => !jaRecomecou && erro?.message === MSG_SAP_CAIU

/**
 * Abrangência da lista que a ME2N abre por padrão (ZBEST em 06/11/2026): a grade (ALV) de me2n depende
 * dela, e a me2nAlles troca para ALLES. A primeira abertura guarda; as seguintes voltam para ela.
 */
let listuPadrao
const lembrarListu = tela => { listuPadrao ??= tela?.janelas?.[0]?.campos?.find(c => /ctxtLISTU$/.test(c.id ?? ""))?.valor?.trim() || undefined }

async function me2n(s, { lifnr = "", pedido = "" }, tentativa = 1) {
  lembrarListu(await s.abrir("ME2N"))
  const t = await s.agir({ campos: { "usr/ctxtEN_EBELN-LOW": pedido, "usr/ctxtS_LIFNR-LOW": lifnr, "usr/ctxtS_BEDAT-LOW": "", ...(listuPadrao && listuPadrao !== "ALLES" ? { "usr/ctxtLISTU": listuPadrao } : {}) }, tecla: "f8" })
  if (!t.janelas[0].campos.some(c => c.tipo === "alv")) return []
  await garantirLayout(s, "ME2N", t)
  const a = await s.alv({ max: 5000 })
  // em 28/10/2026 a ME2N veio numa janela com outro layout (sem Doc.compras e Contrato) e, aberta de novo
  // do zero, veio certa: tenta mais uma vez antes de desistir (e o contrato fica como na coleta anterior)
  const faltando = ["KONNR", "EBELN"].find(n => coluna(a, n) < 0)
  if (faltando && tentativa < 2) return me2n(s, { lifnr, pedido }, tentativa + 1)
  if (faltando) throw new Error(`ME2N (layout ${LAYOUT}) veio sem a coluna ${faltando === "KONNR" ? "Contrato" : "Doc.compras"} duas vezes (o layout foi alterado?); os pedidos deste fornecedor ficam como na coleta anterior`)
  return itensDaMe2n(a)
}

/**
 * Itens de pedido do ALV da ME2N. O layout CENTRAL traz uma linha de cabeçalho por pedido (só o
 * Doc.compras, sem item), que não é item. Exportado para teste.
 */
export function itensDaMe2n(a) {
  const nomes = ["EBELN", "EBELP", "BEDAT", "TXZ01", "LOEKZ", "MENGE", "NETPR", "WAERS", "WTLIEF", "KONNR"]
  const i = Object.fromEntries(nomes.map(n => [n, coluna(a, n)]))
  const txt = (l, n) => String(l[i[n]] ?? "").trim()
  return a.linhas.filter(l => txt(l, "EBELN") && txt(l, "EBELP")).map(l => ({
    pedido: txt(l, "EBELN"), item: txt(l, "EBELP"), data: dataBR(l[i.BEDAT]), texto: txt(l, "TXZ01"),
    eliminado: !!txt(l, "LOEKZ"), quantidade: numSap(l[i.MENGE]), preco: numSap(l[i.NETPR]), moeda: txt(l, "WAERS"),
    aFornecer: numSap(l[i.WTLIEF]), contrato: txt(l, "KONNR"),
  }))
}

/**
 * ME23N de um pedido, item a item ("Item seguinte" até repetir): remessa final (aba Fornecimento,
 * "Recbmto.concl."), fatura final (aba Fatura) e o entregue (aba Histórico do pedido). A ME2N não
 * mostra essas marcas e a SE16N não é liberada para o usuário.
 */
async function me23nPedido(s, pedido) {
  await s.abrir("ME23N", undefined, true)
  await s.agir({ botao: "tbar[1]/btn[17]", leve: true }) // "Outro pedido"
  let t = await s.agir({ janela: 1, campos: { "usr/subSUB0:SAPLMEGUI:0003/ctxtMEPO_SELECT-EBELN": pedido }, tecla: "enter" })
  if (!(t.janelas[0]?.titulo ?? "").includes(pedido)) throw new Error(`pedido ${pedido} não abriu na ME23N${t.janelas[0]?.status ? `: ${t.janelas[0].status.texto}` : ""}`)
  const campo = re => t.janelas[0].campos.find(c => re.test(c.id ?? ""))
  const aba = async re => { const a = campo(re); if (a) t = await s.agir({ selecionar: [a.id.replace(/^.*?wnd\[\d+\]\//, "")] }); return !!a }
  const itens = []
  for (let n = 0; n < 200; n++) {
    const item = /\[\s*(\d+)\s*\]/.exec(campo(/cmbDYN_6000-LIST$/)?.valor ?? "")?.[1]
    if (!item || itens.some(i => i.item === item)) break
    await aba(/tabpTABIDT6$/)
    const remessaFinal = !!(campo(/chkMEPO1313-ELIKZ$/)?.marcado ?? campo(/chkMEPO1313-ELIKZ$/)?.valor)
    await aba(/tabpTABIDT7$/)
    const faturaFinal = !!(campo(/chkMEPO1317-EREKZ$/)?.marcado ?? campo(/chkMEPO1317-EREKZ$/)?.valor)
    let entregue = 0
    if (await aba(/tabpTABIDT14$/)) {
      const hist = t.janelas[0].campos.find(c => c.tipo === "alv" && /MMHIPO/.test(c.id))
      if (hist) entregue = entregueDoHistorico(await s.alv({ id: hist.id, max: 500, comTotais: true })) // usa as linhas de total: nunca exporta
    }
    itens.push({ item, remessaFinal, faturaFinal, entregue })
    const prox = campo(/btn%#AUTOTEXT002$/)
    if (!prox) break
    t = await s.agir({ botao: prox.id.replace(/^.*?wnd\[\d+\]\//, "") })
  }
  return itens
}

/**
 * Liberação do pedido na ME23N (o pedido tem estratégia como a RC): "memorizado" (salvo incompleto pelo
 * comprador: o SAP não lança compromisso no PEP; 09/11/2026 o pedido 3699990002 de um projeto zerou o
 * compromisso do projeto) e as etapas feitas e pendentes da aba "Estrat.liberação" do cabeçalho.
 */
export async function liberacaoDoPedido(s, pedido) {
  await s.abrir("ME23N", undefined, true)
  await s.agir({ botao: "tbar[1]/btn[17]", leve: true }) // "Outro pedido"
  let t = await s.agir({ janela: 1, campos: { "usr/subSUB0:SAPLMEGUI:0003/ctxtMEPO_SELECT-EBELN": pedido }, tecla: "enter" })
  const titulo = t.janelas[0]?.titulo ?? ""
  if (!titulo.includes(pedido)) throw new Error(`pedido ${pedido} não abriu na ME23N${t.janelas[0]?.status ? `: ${t.janelas[0].status.texto}` : ""}`)
  const conferidaEm = new Date().toISOString().slice(0, 10)
  if (/memorizad/i.test(titulo)) return { memorizado: true, liberadas: [], pendentes: [], conferidaEm }
  const campos = () => t.janelas[0].campos
  // cabeçalho comprimido (o SAP lembra): abre para ver as abas
  if (!campos().some(c => c.tipo === "aba" && /tabpTABHDT\d+$/.test(c.id))) {
    const exp = campos().find(c => /subSUB1:SAPLMEVIEWS:4000\/btnDYN_4000-BUTTON$/.test(c.id))
    if (exp) t = await s.agir({ botao: exp.id.replace(/^.*?wnd\[\d+\]\//, "") })
  }
  const aba = campos().find(c => c.tipo === "aba" && /tabpTABHDT13$/.test(c.id)) ?? campos().find(c => c.tipo === "aba" && /estrat.*libera/i.test(c.rotulo ?? c.texto ?? ""))
  if (!aba) return { memorizado: false, semEstrategia: true, liberadas: [], pendentes: [], conferidaEm }
  if (!campos().some(c => c.tipo === "alv" && /RELEASE_INFO/.test(c.id))) t = await s.agir({ selecionar: [aba.id.replace(/^.*?wnd\[\d+\]\//, "")] })
  const idRel = campos().find(c => c.tipo === "alv" && /RELEASE_INFO/.test(c.id))?.id
  const liberadas = [], pendentes = []
  let aguardando
  if (idRel) {
    const rel = await s.alv({ id: idRel, max: 20 })
    const [iCod, iResp, iEst] = [coluna(rel, "REL_CODE"), coluna(rel, "STEXT"), coluna(rel, "ICON")]
    for (const l of rel.linhas) {
      const cod = String(l[iCod]).trim()
      if (!cod) continue
      if (/efetuad/i.test(l[iEst] ?? "")) liberadas.push(cod)
      else {
        pendentes.push(cod)
        if (!aguardando) aguardando = iResp >= 0 && l[iResp] ? `${cod} com ${nomeProprio(l[iResp])}` : `${cod}`
      }
    }
  }
  return { memorizado: false, liberadas, pendentes, ...(aguardando ? { aguardando } : {}), conferidaEm }
}

/** Liberação já final (não memorizado, sem etapa pendente): não volta à ME23N. Exportado para teste. */
export const liberacaoFinal = l => !!l && !l.memorizado && !(l.pendentes?.length)

/**
 * Pedidos das RCs dos projetos que vão à ME23N ver a liberação: os que ainda não têm liberação final
 * (novo, memorizado ou com etapa pendente). Pedido de PEP mantido não vai. Exportado para teste.
 */
export function pedidosParaLiberacao(rcs, liberacaoPedidos = {}, mantidos = []) {
  return [...new Set(rcs.filter(r => r.pedido && !r.eliminada && !debaixoDe(r.pep, mantidos)).map(r => String(r.pedido)))]
    .filter(p => !liberacaoFinal(liberacaoPedidos[p]))
}

/** Pedidos por consulta na ME2N "ALLES" (a seleção múltipla aceitou 114 de uma vez em 06/11/2026). */
const LOTE_ME2N = Number(process.env.SAP_LOTE_ME2N ?? 150)
const TABELA_SELECAO = "usr/tabsTAB_STRIP/tabpSIVA/ssubSCREEN_HEADER:SAPLALDB:3010/tblSAPLALDBSINGLE"

/**
 * ME2N com "Abrangência da lista" ALLES para vários pedidos (seleção múltipla do Doc.compras): a lista
 * clássica traz por item o valor, as entradas de mercadoria, as faturas e o registro de modificações
 * (remessa final, fatura final). Devolve o Map de pedidosDaListaMe2n. Só leitura.
 */
export async function me2nAlles(s, pedidos) {
  lembrarListu(await s.abrir("ME2N"))
  await s.agir({ campos: { "usr/ctxtEN_EBELN-LOW": "", "usr/ctxtEN_EBELN-HIGH": "", "usr/ctxtS_LIFNR-LOW": "", "usr/ctxtS_BEDAT-LOW": "", "usr/ctxtLISTU": "ALLES", "usr/ctxtSELPA-LOW": "" } })
  const p = await s.agir({ botao: "usr/btn%_EN_EBELN_%_APP_%-VALU_PUSH" })
  if (!/sele[çc][ãa]o m[úu]ltipla/i.test(p.janelas[1]?.titulo ?? "")) throw new Error(`a seleção múltipla da ME2N não abriu (${p.janelas[1]?.titulo ?? p.janelas[0]?.status?.texto ?? "?"})`)
  // não reler a tabela depois de preenchida: a leitura rolando a tabela com valores novos trava o SAP
  await s.agir({ janela: 1, tabela_valores: { id: TABELA_SELECAO, coluna: 1, valores: pedidos }, leve: true })
  await s.agir({ janela: 1, tecla: "f8" }) // "Copiar"
  const t = await s.agir({ tecla: "f8" })
  if (t.janelas[1]) { await s.agir({ janela: 1, tecla: "cancelar" }).catch(() => null); throw new Error(`a ME2N abriu um aviso: ${t.janelas[1].titulo}`) }
  if (!/documentos de compra/i.test(t.janelas[0]?.titulo ?? "")) throw new Error(`a ME2N não listou os pedidos (${t.janelas[0]?.status?.texto || t.janelas[0]?.titulo || "?"})`)
  return pedidosDaListaMe2n(await s.listaTexto())
}

/**
 * Situação de vários pedidos: a ME2N "ALLES" em lotes (uma consulta por lote) e, para o que não vier
 * nela (pedido fora da lista, outra moeda, lista fora do formato), a ME23N de antes, com o prazo.
 * Grava em statusPedidos. Devolve { lidos, pelaLista, sobraram }.
 */
async function situacaoDosPedidos(sessoes, pedidos, { statusPedidos, itensDoContrato, prazo, hojeISO, fornecedores = new Map(), soFornecedor = new Set() }) {
  const lidos = new Set(), pelaLista = new Set()
  const lotes = []
  for (let i = 0; i < pedidos.length; i += LOTE_ME2N) lotes.push(pedidos.slice(i, i + LOTE_ME2N))
  await rodarFila(sessoes, lotes.map(lote => async s => {
    let mapa
    try { mapa = await me2nAlles(s, lote) } catch (e) { throw new Error(`${e.message}; ${lote.length} pedido(s) vão à ME23N`) }
    for (const p of lote) {
      const x = mapa.get(p)
      if (x?.fornecedor) fornecedores.set(p, { fornecedor: x.fornecedor, fornecedorCodigo: x.fornecedorCodigo })
      if (soFornecedor.has(p)) { lidos.add(p); continue }
      if (!x?.itens.length || x.outraMoeda || (x.moeda && x.moeda !== "BRL")) continue
      statusPedidos[p] = statusDaLista(x, hojeISO); lidos.add(p); pelaLista.add(p)
    }
  }), "situação dos pedidos (ME2N)")
  const faltam = pedidos.filter(p => !lidos.has(p) && !soFornecedor.has(p))
  if (pedidos.length) console.log(`SAP: ${pelaLista.size} de ${pedidos.length} pedido(s) pela ME2N (lista completa)${faltam.length ? `; ${faltam.length} vão à ME23N (${faltam.slice(0, 10).join(", ")}${faltam.length > 10 ? "…" : ""})` : ""}`)
  const sobraram = await rodarFila(sessoes, faltam.map(p => async s => { statusPedidos[p] = await lerStatusPedido(s, p, itensDoContrato.get(p)); lidos.add(p) }), "situação dos pedidos (ME23N)", prazo)
  return { lidos, pelaLista, sobraram }
}

/**
 * Situação de um pedido: itens e valores da ME2N (ou os já lidos do contrato) com as marcas e o
 * entregue da ME23N. Formato guardado em statusPedidos[pedido]. Hoje é a reserva de situacaoDosPedidos.
 */
export async function lerStatusPedido(s, pedido, itensMe2n) {
  const me2nIts = itensMe2n?.length ? itensMe2n : await me2nPedido(s, pedido)
  const me23n = await me23nPedido(s, pedido)
  const itens = me2nIts.map(i => {
    const x = me23n.find(m => m.item === String(i.item)) ?? { remessaFinal: false, faturaFinal: false, entregue: 0 }
    return { item: String(i.item), valor: i.valor ?? Math.round(i.quantidade * i.preco * 100) / 100, eliminado: !!i.eliminado, remessaFinal: x.remessaFinal, faturaFinal: x.faturaFinal, entregue: x.entregue }
  })
  return { pedido, moeda: me2nIts[0]?.moeda, itens, ...situacaoPedido(itens), conferidoEm: new Date().toISOString().slice(0, 10) }
}

/**
 * Pedidos de cada contrato (itens), com totais. Eliminados aparecem, mas não somam.
 * rcsPorContrato (contrato -> [{rc, texto, pedidos}]): cada item ganha a RC de origem e o texto dela.
 * fixados (contrato -> {valorFixado, validade...}, da ME33K): o valor do SAP vale antes do limite da OS.
 */
export function montarContratos(alvos, itensPorFornecedor, rcsPorContrato = new Map(), fixados = new Map()) {
  const r2 = v => Math.round(v * 100) / 100
  return alvos.map(c => {
    const rcs = rcsPorContrato.get(c.contrato) ?? []
    const rcDoPedido = new Map(rcs.flatMap(r => r.pedidos.map(p => [p, r])))
    const itens = (itensPorFornecedor.get(c.fornecedorCodigo) ?? []).filter(i => i.contrato === c.contrato)
      .map(i => {
        const r = rcDoPedido.get(i.pedido)
        return { ...i, valor: r2(i.quantidade * i.preco), ...(r ? { rc: r.rc, ...(r.texto ? { textoRc: r.texto } : {}) } : {}) }
      })
      .sort((a, b) => b.pedido.localeCompare(a.pedido) || Number(a.item) - Number(b.item))
    const validos = itens.filter(i => !i.eliminado)
    const totalPedidos = r2(validos.reduce((s, i) => s + i.valor, 0))
    const sap = fixados.get(c.contrato)
    const valor = sap?.valorFixado ?? c.limite
    return {
      ...c, itens, rcs, moeda: validos[0]?.moeda ?? itens[0]?.moeda ?? sap?.moeda,
      ...(sap ? { valorFixado: sap.valorFixado, validadeInicio: sap.validadeInicio, validadeFim: sap.validadeFim } : {}),
      ...(valor !== undefined ? { origemValor: sap ? "sap" : "zeev" } : {}),
      pedidos: new Set(validos.map(i => i.pedido)).size, totalPedidos,
      aFornecer: r2(validos.reduce((s, i) => s + i.aFornecer, 0)),
      saldo: valor !== undefined ? r2(valor - totalPedidos) : undefined,
    }
  })
}

// ---------------------------------------------------------------- fila nas janelas
/** prazo (ms, opcional): tarefa que chega depois dele não roda e conta como pulada. Devolve quantas pulou. */
export async function rodarFila(sessoes, tarefas, rotulo, prazo, { travada = sessaoTravada, avisar = alerta } = {}) {
  let i = 0, feitas = 0, puladas = 0
  const total = tarefas.length
  await Promise.all(sessoes.map(async s => {
    while (i < tarefas.length) {
      // janela presa (deu tempo esgotado): sai da fila e o resto vai para as outras janelas (02/12/2026)
      if (travada(s.id)) return
      const t = tarefas[i++]
      if (prazo && Date.now() > prazo) puladas++
      else try { await t(s) } catch (e) { avisar(`${rotulo}: ${e.message}`) }
      console.log(`PROGRESSO ${++feitas}/${total} ${rotulo}`)
    }
  }))
  const sobra = tarefas.length - i
  if (sobra > 0) avisar(`${rotulo}: o SAP travou (nenhuma janela respondendo); ${sobra} item(ns) não foram lidos`)
  return puladas
}

function lerJson(arq) { try { return JSON.parse(fs.readFileSync(arq, "utf8")) } catch { return null } }

/**
 * RCs de contrato que o usuário mandou parar de reler (botão no painel da RC, 11/11/2026). A RC de contrato
 * sem pedido volta à ME53N em toda coleta para ver se o pedido saiu; a parada fica na coleção "descartes"
 * (tipo "rc-contrato", chave = número da RC) e vale até ele tirar. Exportado para teste.
 */
/** Pedido ou RC com só o código ("Fornecedor 70003") ganha o nome que o contrato do SAP traz
 *  para esse código. Nome de verdade não muda; código sem contrato conhecido fica como estava. */
export function nomesDosFornecedores(pedidos, rcs, contratos, extras = new Map()) {
  const nomes = new Map([...extras, ...(contratos ?? []).filter(c => c.fornecedorCodigo && c.fornecedor).map(c => [String(c.fornecedorCodigo), c.fornecedor])])
  const resolver = x => {
    const cod = x.fornecedorCodigo ?? String(x.fornecedor ?? "").match(/^Fornecedor (\d+)$/)?.[1]
    if (!cod || (x.fornecedor && !/^Fornecedor \d+$/.test(x.fornecedor))) return
    x.fornecedorCodigo ??= cod
    if (nomes.has(String(cod))) x.fornecedor = nomes.get(String(cod))
  }
  for (const p of pedidos) resolver(p)
  for (const r of rcs) resolver(r)
}

/** Códigos de fornecedor que seguem sem nome ("Fornecedor 700006" ou só o código) depois dos contratos. Exportado para teste. */
export function codigosSemNome(lista) {
  const out = new Set()
  for (const x of lista) {
    const cod = x.fornecedorCodigo ?? String(x.fornecedor ?? "").match(/^Fornecedor (\d+)$/)?.[1]
    if (cod && (!x.fornecedor || /^Fornecedor \d+$/.test(x.fornecedor))) out.add(String(cod))
  }
  return [...out]
}

/** Nome do fornecedor pela MK03: o código na 1ª tela + Enter já mostra o nome (LFA1-NAME1), sem abrir o cadastro. */
async function nomeMk03(s, lifnr) {
  await s.abrir("MK03", undefined, true)
  const t = await s.agir({ campos: { "usr/ctxtRF02K-LIFNR": lifnr }, tecla: "enter" })
  return t.janelas[0]?.campos.find(x => x.id?.endsWith("txtLFA1_INT-NAME1"))?.valor?.trim() || null
}

export function rcsComReleituraParada(descartes) {
  return new Set((descartes ?? []).filter(d => d?.tipo === "rc-contrato" && d.chave).map(d => String(d.chave)))
}
function lerDescartes() {
  try { return fs.readdirSync(path.join(DADOS, "descartes")).filter(f => f.endsWith(".json")).map(f => lerJson(path.join(DADOS, "descartes", f))) } catch { return [] }
}

/**
 * Snapshot anterior do SAP (RCs eliminadas, pedidos, US$ das RCs: memória que a tela do SAP não
 * devolve). Se o ultimo.json existe mas não abre (corrompido, OneDrive no meio da cópia), usa o
 * último datado que abrir; se nenhum abrir, para com ALERTA em vez de gravar por cima e perder tudo.
 */
/**
 * PEPs a ler no SAP: o pai e os filhos cadastrados de cada projeto ativo, sem repetir um PEP que está
 * debaixo de outro da lista (a carteira do pai já traz as linhas dos filhos; ler de novo contaria em dobro).
 */
export function pepsParaColetar(projetos) {
  const norm = s => String(s ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "")
  const vistos = new Set(), todos = []
  for (const s of projetos.flatMap(p => [p?.pep, ...(p?.pepsFilhos ?? [])]).filter(Boolean).map(s => String(s).trim())) {
    if (!vistos.has(norm(s))) { vistos.add(norm(s)); todos.push(s) }
  }
  return todos.filter(a => !todos.some(b => b !== a && norm(a).startsWith(norm(b))))
}

const normPep = s => String(s ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "")
/** a está debaixo de b ou b debaixo de a (mesmo ramo da árvore de PEPs). */
const mesmoRamo = (a, b) => normPep(a).startsWith(normPep(b)) || normPep(b).startsWith(normPep(a))
/** O PEP (de RC ou pedido) está debaixo de algum da lista? */
export const debaixoDe = (pep, lista) => !!pep && lista.some(p => normPep(pep).startsWith(normPep(p)))

/** Projeto parado: o SAP dele é lido só a cada DIAS_MENSAL dias. Concluído e cancelado não são lidos (STATUS_FECHADO). */
export const STATUS_MENSAL = ["Parado"]
const DIAS_MENSAL = 30

/**
 * PEPs da rodada: ler = vão ao SAP agora; manter = ficam com o da coleta anterior. PEP só de projeto
 * parado, concluído ou cancelado, lido há menos de 30 dias, é mantido; se algum projeto ativo usa o
 * mesmo ramo, é lido. proxima = quando cada mantido volta a ser lido (AAAA-MM-DD).
 */
export function pepsDaRodada(projetos, lidosEm = {}, hojeISO = new Date().toISOString().slice(0, 10)) {
  const todos = pepsParaColetar(projetos)
  const ativos = pepsParaColetar(projetos.filter(p => !STATUS_MENSAL.includes(p.status) && !STATUS_FECHADO.includes(p.status)))
  // concluído e cancelado nunca voltam ao SAP (29/11/2026): fica o da coleta anterior, salvo se um projeto ativo usa o mesmo ramo
  const fechados = pepsParaColetar(projetos.filter(p => STATUS_FECHADO.includes(p.status)))
  const limite = new Date(Date.parse(hojeISO) - DIAS_MENSAL * 86400000).toISOString().slice(0, 10)
  const ler = [], manter = [], proxima = {}
  for (const pep of todos) {
    const lido = lidosEm[pep]
    const doAtivo = ativos.some(a => mesmoRamo(a, pep))
    if (fechados.includes(pep) && !doAtivo) { manter.push(pep); continue }
    if (lido && lido > limite && !doAtivo) {
      manter.push(pep)
      proxima[pep] = new Date(Date.parse(lido) + DIAS_MENSAL * 86400000).toISOString().slice(0, 10)
    } else ler.push(pep)
  }
  return { ler, manter, proxima }
}

/** Verificação completa de um projeto: lê só os PEPs dele; os outros ficam com o da coleta anterior. */
export function pepsDoProjeto(projeto, projetos) {
  const ler = pepsParaColetar([projeto])
  return { ler, manter: pepsParaColetar(projetos).filter(a => !ler.some(b => mesmoRamo(a, b))), proxima: {} }
}

export function lerAnterior(dir) {
  const ultimo = path.join(dir, "ultimo.json")
  if (!fs.existsSync(ultimo)) return null // primeira coleta
  const a = lerJson(ultimo)
  if (a) return a
  const datados = fs.readdirSync(dir).filter(n => /^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().reverse()
  for (const n of datados) {
    const s = lerJson(path.join(dir, n))
    if (s) { alerta(`ultimo.json do SAP não abriu; usada a memória do snapshot de ${n.slice(0, 10)}`); return s }
  }
  throw new Error("ultimo.json do SAP não abre e nenhum snapshot datado abriu: coleta cancelada para não perder as RCs eliminadas e os pedidos")
}

// ---------------------------------------------------------------- montagem
/** Um pedido por PEP: o mesmo número pode ter partidas em vários PEPs. Exportado para teste. */
export const chavePedido = p => `${p.pedido}|${p.pep ?? ""}`
/** Pedidos do PEP pelas partidas: real (Doc.compras) e compromisso (Tp.ref "PED.", Nº doc.ref). */
export function pedidosDasPartidas(pep, real, compr) {
  const m = new Map()
  const pd = n => m.get(n) ?? m.set(n, { pedido: n, pep, realUsd: 0, realBrl: 0, compromissoUsd: 0, compromissoBrl: 0 }).get(n)
  if (real) {
    const [iDoc, iUsd, iBrl, iTx, iFo] = [coluna(real, "Doc.compras"), coluna(real, "Val/MoeACC"), coluna(real, "Valor/Moeda obj"), coluna(real, "Texto do pedido"), coluna(real, "Fornecedor")]
    for (const l of real.linhas) {
      const n = String(l[iDoc] ?? "").trim()
      if (!n) continue
      const p = pd(n)
      p.realUsd += numSap(l[iUsd]); p.realBrl += numSap(l[iBrl])
      p.descricao ??= l[iTx] || undefined
      if (iFo >= 0 && l[iFo]) p.fornecedor ??= l[iFo]
    }
  }
  const rcUsd = new Map()
  if (compr) {
    const [iTp, iDoc, iDen, iMr, iMo, iFo] = [coluna(compr, "Tp.ref."), coluna(compr, "Nº doc.ref"), coluna(compr, "Denominação"), coluna(compr, "Valor/MR"), coluna(compr, "Valor/MObj"), coluna(compr, "Fornecedor")]
    for (const l of compr.linhas) {
      const n = String(l[iDoc] ?? "").trim()
      if (!n) continue
      if (/^PED/i.test(String(l[iTp] ?? ""))) {
        const p = pd(n)
        p.compromissoUsd += numSap(l[iMr]); p.compromissoBrl += numSap(l[iMo])
        p.descricao ??= l[iDen] || undefined
        if (iFo >= 0 && l[iFo]) p.fornecedorCodigo ??= String(l[iFo]).trim()
      } else rcUsd.set(n, (rcUsd.get(n) ?? 0) + numSap(l[iMr])) // compromisso da própria RC, em US$
    }
  }
  const r2 = v => Math.round(v * 100) / 100
  return { pedidos: [...m.values()].map(p => ({ ...p, realUsd: r2(p.realUsd), realBrl: r2(p.realBrl), compromissoUsd: r2(p.compromissoUsd), compromissoBrl: r2(p.compromissoBrl) })), rcUsd }
}

/** Status da RC a partir dos itens: N (não liberada) manda, depois A (parcial), senão o do 1º item (B = com pedido). */
export const statusAgregado = sts => (sts.some(s => /^N$/i.test(s)) ? "N" : sts.some(s => /^A$/i.test(s)) ? "A" : sts[0])
/** Indicador de liberação (FRGKZ) dos itens da RC, como veio na ME5A. */
const libDe = linhas => linhas.map(l => String(l.lib ?? "").trim()).filter(Boolean).join(",") || undefined

/**
 * A RC vai à ME53N (a tela lenta)? Aberta (N/A) e nova, ou com FRGKZ/status diferente da coleta
 * anterior, ou conferida há mais de 7 dias; ou com pedido (B) cujo pedido ainda não se conhece.
 * O resto herda a liberação da coleta anterior (montarRcs faz isso). Antes toda RC aberta ia à
 * ME53N em toda rodada.
 */
export function precisaMe53n(linhas, velho, hojeISO = new Date().toISOString().slice(0, 10)) {
  if (velho?.eliminada) return false
  const sts = linhas.map(l => l.status)
  if (sts.includes("B") && !velho?.pedido) return true
  if (!sts.some(st => /^[NA]$/i.test(st))) return false
  if (!velho) return true
  const limite = new Date(Date.parse(hojeISO) - DIAS_RECONFERIR * 86400000).toISOString().slice(0, 10)
  return velho.lib !== libDe(linhas) || velho.statusMe5a !== statusAgregado(sts) || !velho.conferidaEm || velho.conferidaEm < limite
}

/** US$ que bate com o valor em R$ da RC (3,5 a 7 reais por dólar); fora disso é dado errado. Exportado para teste. */
export const usdPlausivel = (valor, moeda, usd) => !!usd && (moeda !== "BRL" || (valor / usd >= 3.5 && valor / usd <= 7))

/** Uma linha por RC (itens somados), com liberação, pedido, US$ e a eliminação herdada. */
export function montarRcs(linhasMe5a, lidas, anterior, rcUsd, hoje) {
  const antes = new Map((anterior?.rcs ?? []).map(r => [r.rc, r]))
  const porRc = new Map()
  for (const l of linhasMe5a) if (ehRc(l.rc)) porRc.set(l.rc, [...(porRc.get(l.rc) ?? []), l])
  return [...porRc.entries()].map(([rc, its]) => {
    const velho = antes.get(rc), lida = lidas.get(rc)
    const valor = its.reduce((s, i) => s + i.valor, 0)
    const status = statusAgregado(its.map(i => i.status))
    const eliminada = !!velho?.eliminada
    const usd = rcUsd.get(rc)
    const pedido = lida?.pedidos[0]?.pedido ?? velho?.pedido
    return {
      rc, pep: lida?.pep ?? velho?.pep ?? its[0].pepPai,
      descricao: its.length > 1 ? `${its[0].descricao} (${its.length} itens)` : its[0].descricao,
      valor: valor.toFixed(2).replace(".", ","), moeda: its[0].moeda, statusMe5a: status,
      liberadas: lida?.liberadas ?? velho?.liberadas ?? [], pendentes: lida?.pendentes ?? (status === "B" ? [] : velho?.pendentes ?? []),
      aguardando: eliminada ? "marcada para eliminação" : lida ? lida.aguardando : status === "B" ? undefined : velho?.aguardando,
      pedido, criadaEm: its[0].criadaEm, eliminada,
      // a ME53N não mostrou todos os itens (sem acesso a parte deles); some quando a RC é relida sem o aviso
      ...(lida ? (lida.itensOcultos ? { itensOcultos: true } : {}) : velho?.itensOcultos ? { itensOcultos: true } : {}),
      // FRGKZ da ME5A e quando a ME53N foi conferida: decidem se a RC volta à ME53N na próxima coleta
      lib: libDe(its), conferidaEm: lida ? new Date().toISOString().slice(0, 10) : velho?.conferidaEm,
      // o US$ herdado só fica se bater com o R$ (uma RC antiga veio com US$ errado e passava do orçamento)
      ...(usd && usdPlausivel(valor, its[0].moeda, usd) ? { valorUsd: Math.round(usd * 100) / 100, valorUsdObs: `compromisso em US$ no SAP (S_ALR de ${hoje})` }
        : velho?.valorUsd && Math.abs((velho.valor ?? 0) - valor) < 0.01 && usdPlausivel(valor, its[0].moeda, velho.valorUsd) ? { valorUsd: velho.valorUsd, valorUsdObs: velho.valorUsdObs } : {}),
    }
  })
}

/**
 * Conferência de uma RC que sumiu da ME5A do PEP (29/11/2026): lida sozinha (ME5A filtrada pela RC e
 * ME53N). Achada: volta com liberação, pedido e PEP de agora. Nem a ME5A filtrada mostra: inexistente.
 * Outro erro sobe (a RC fica como estava). ler(rc) = lerRc com a sessão. Exportado para teste.
 */
/** Teto da conferência das RCs sumidas: o que passar fica como estava (a coleta inteira morre aos 30 min). */
const PRAZO_SUMIDAS_MS = 8 * 60000

export function conferidorDeRcSumida(ler, hojeISO) {
  return async velha => {
    let lida
    try { lida = await ler(velha.rc) } catch (e) {
      if (/não apareceu na ME5A/.test(e.message)) return { estado: "inexistente" }
      throw e
    }
    return {
      estado: "atual",
      item: {
        ...velha, pep: lida.pep ?? velha.pep, liberadas: lida.liberadas, pendentes: lida.pendentes, aguardando: lida.aguardando,
        pedido: lida.pedidos?.[0]?.pedido ?? velha.pedido, conferidaEm: hojeISO,
      },
    }
  }
}

/**
 * ME5A de um PEP que falhou (revisão de 29/11/2026): as RCs dele que não vieram agora ficam da coleta
 * anterior (com ou sem pedido), em vez de sumirem do snapshot. Exportado para teste.
 */
export function rcsDePepsSemMe5a(anterior, rcsAgora, pepsFalhou) {
  if (!pepsFalhou.length) return []
  const ja = new Set(rcsAgora.map(r => r.rc))
  return (anterior?.rcs ?? []).filter(r => !ja.has(r.rc) && debaixoDe(r.pep, pepsFalhou))
}

/**
 * Valor que fica da coleta anterior porque a leitura falhou tem prazo (08/12/2026): mantidoDesde guarda,
 * por chave ("me5a:<PEP>", "carteira:<PEP>"), o 1º dia em que ficou o anterior; a leitura que dá certo apaga.
 * Passados 7 dias o valor não é mais mostrado como atual. Antes ficava para sempre.
 */
export const DIAS_MANTIDO = 7

/** Marca (se ainda não marcado) desde quando o valor de `chave` fica o anterior e diz se já venceu. Exportado para teste. */
export function manterAnterior(mantidoDesde, chave, hojeISO, dias = DIAS_MANTIDO) {
  mantidoDesde[chave] ??= hojeISO
  const desde = mantidoDesde[chave]
  return { desde, vencido: desde < maisDias(hojeISO, -dias) }
}

/**
 * RCs dos PEPs cuja ME5A falhou (08/12/2026): ficam as da coleta anterior até 7 dias desde a 1ª falha
 * seguida; depois saem (RC que ninguém consegue ver no SAP não fica como pendente para sempre). Quando a
 * ME5A volta, a RC vem de novo dela. pepsOk = PEPs com a ME5A lida agora (a marca deles sai). Exportado para teste.
 */
export function rcsMantidasSemMe5a(anterior, rcsAgora, pepsFalhou, pepsOk, mantidoDesde, hojeISO) {
  for (const p of pepsOk) delete mantidoDesde[`me5a:${p}`]
  const ficam = [], sairam = [], porPep = [], vistas = new Set()
  for (const pep of pepsFalhou) {
    const rcs = rcsDePepsSemMe5a(anterior, rcsAgora, [pep]).filter(r => !vistas.has(r.rc))
    for (const r of rcs) vistas.add(r.rc)
    const m = manterAnterior(mantidoDesde, `me5a:${pep}`, hojeISO)
    ;(m.vencido ? sairam : ficam).push(...rcs)
    porPep.push({ pep, ...m, rcs: rcs.length })
  }
  return { ficam, sairam, porPep }
}

/**
 * Só ficam as marcas dos PEPs desta rodada (08/12/2026): PEP que saiu dos projetos ou ficou parado não deixa
 * marca velha (voltando a falhar mais tarde, o prazo de 7 dias começa de novo). Exportado para teste.
 */
export function podarMantidos(mantidoDesde, pepsLidos) {
  const lidos = new Set(pepsLidos)
  for (const k of Object.keys(mantidoDesde)) if (!lidos.has(k.slice(k.indexOf(":") + 1))) delete mantidoDesde[k]
  return mantidoDesde
}

/** Aviso da carteira não lida que fica a anterior (e marca desde quando, 08/12/2026). Exportado para teste. */
export function alertaCarteiraMantida(pep, mantidoDesde, hojeISO) {
  const m = manterAnterior(mantidoDesde, `carteira:${pep}`, hojeISO)
  // sem carteira os números do projeto zerariam (parece orçamento todo livre): o valor fica, mas o aviso diz que é velho
  return m.vencido
    ? `carteira de ${pep} sem leitura desde ${diaMes(m.desde)} (mais de ${DIAS_MANTIDO} dias): os valores dele na Central não são de hoje, são da última leitura antes disso`
    : `carteira de ${pep} não lida; mantido o valor anterior (sem leitura desde ${diaMes(m.desde)})`
}

/** RCs lidas agora mais as da coleta anterior dos PEPs mantidos (sem repetir RC). Exportado para teste. */
export function juntarRcsMantidas(lidas, anterior, mantidos) {
  const ja = new Set(lidas.map(r => r.rc))
  return [...lidas, ...(anterior?.rcs ?? []).filter(r => !ja.has(r.rc) && debaixoDe(r.pep, mantidos))]
}

/**
 * Pedidos que vão à ME23N: só os dos projetos (com PEP). O pedido só de contrato não vai: a situação dele
 * sai da ME2N da etapa 3 (pedido do usuário em 06/11/2026). Pedido de PEP mantido não vai; na verificação
 * completa vão os do projeto, com a mesma regra: concluído, encerrado e eliminado não voltam (06/11/2026).
 * pepDoPedido: pedido -> PEP. Exportado para teste.
 */
/**
 * Pedidos das RCs dos projetos que ainda não têm o valor lido (ou estão abertos): vão na mesma ME2N dos
 * pedidos, para a Central mostrar o valor do pedido no lugar do da RC (10/12/2026: o pedido em aprovação
 * ainda não tem partida no PEP e ficava sem valor). Exportado para teste.
 */
export function pedidosDasRcs(rcs, statusPedidos = {}, mantidos = []) {
  return [...new Set(rcs.filter(r => r.pedido && !r.eliminada && !debaixoDe(r.pep, mantidos)).map(r => String(r.pedido)))]
    .filter(p => precisaMe23n(statusPedidos[p]))
}

export function pedidosParaMe23n({ pedidos, itensDoContrato, pepDoPedido, statusPedidos, mantidos = [], lidos = [], completa = false }) {
  return [...new Set(pedidos)]
    .filter(p => pepDoPedido.has(p))
    .filter(p => !itensDoContrato.has(p) || itensDoContrato.get(p).some(i => !i.eliminado)) // pedido todo eliminado não precisa
    .filter(p => (completa ? debaixoDe(pepDoPedido.get(p), lidos) : !debaixoDe(pepDoPedido.get(p), mantidos)) && precisaMe23n(statusPedidos[p]))
}

// ---------------------------------------------------------------- principal
/** Partes da coleta: sem --so, tudo; --so budget | rcs | contratos lê só aquela parte. Exportado para teste. */
export function partesDaColeta(args) {
  // --projeto <id>: verificação completa de um projeto (carteira, todas as RCs na ME53N e os pedidos abertos ou nunca conferidos na ME23N)
  const j = args.indexOf("--projeto")
  if (j >= 0) {
    const projeto = String(args[j + 1] ?? "")
    if (!/^[\w-]+$/.test(projeto)) throw new Error(`--projeto sem id válido: ${projeto}`)
    return { so: "projeto", projeto, completa: true, budget: true, rcsDosPeps: true, contratos: false, soLiberacao: false }
  }
  const i = args.indexOf("--so")
  const so = i >= 0 ? String(args[i + 1]) : null
  if (so && !["budget", "rcs", "contratos", "pedidos"].includes(so)) throw new Error(`--so desconhecido: ${so} (use budget, rcs, contratos ou pedidos)`)
  // pedidos: "Verificar todos" da coluna Situação: a ME23N de todos os pedidos, sem o prazo da coleta
  if (so === "pedidos") return { so, soPedidos: true, budget: false, rcsDosPeps: false, contratos: false, soLiberacao: false }
  return { so, budget: !so || so === "budget", rcsDosPeps: !so, contratos: !so || so === "contratos", soLiberacao: so === "rcs" }
}

/**
 * "Verificar todos": os pedidos que a Central conhece (dos PEPs e dos contratos) em aberto ou nunca
 * conferidos, sem repetir (concluído, encerrado e cancelado não voltam). Os de PEP de
 * projeto vão antes dos só de contrato. Exportado para teste.
 */
export function pedidosParaVerificarTodos(anterior) {
  // só os dos projetos (PEP): o pedido só de contrato tem a situação pela ME2N na etapa 3
  const doPep = (anterior?.pedidos ?? []).map(p => String(p.pedido))
  const itens = new Map()
  for (const c of anterior?.contratos ?? []) for (const i of c.itens ?? []) itens.set(String(i.pedido), [...(itens.get(String(i.pedido)) ?? []), i])
  // só o em aberto e o nunca conferido (pedido do usuário): concluído, encerrado e cancelado (eliminado) não
  // voltam, a mesma regra da coleta (precisaMe23n), só que sem o prazo; nem o todo eliminado no contrato
  return [...new Set(doPep)]
    .filter(p => (!itens.has(p) || itens.get(p).some(i => !i.eliminado)) && precisaMe23n(anterior?.statusPedidos?.[p]))
}

/** RC catalogada ainda em liberação (falta etapa ou ainda não virou pedido): a que o botão "RCs em liberação" confere. */
export const rcEmLiberacao = r => !r.eliminada && ((r.pendentes?.length ?? 0) > 0 || (!r.pedido && r.statusMe5a !== "B"))

async function main(saida, args) {
  const iRc = args.indexOf("--rc")
  const soRc = iRc >= 0 ? String(args[iRc + 1]) : null
  const iPed = args.indexOf("--pedido")
  const soPedido = iPed >= 0 ? String(args[iPed + 1]) : null
  const partes = partesDaColeta(args)
  const anterior = lerAnterior(path.join(DADOS, "integracoes", "sap"))
  if (partes.so && !anterior) throw new Error("Ainda não há coleta completa do SAP: rode o SAP completo primeiro")
  const { abertoAqui } = await garantirLogado()
  // SAP aberto pelo usuário (a coleta não fez o login): olha antes quantas janelas ele tem, para não atrapalhar
  const sessoes = await abrirSessoes(soRc || soPedido ? 1 : JANELAS, "ME5A", { doUsuario: !abertoAqui }).catch(async e => { await encerrar(abertoAqui); throw e })
  console.log(`SAP: ${sessoes.length} janela(s) aberta(s): ${sessoes.map(s => s.id).join(", ")}`)
  try {
    if (soPedido) {
      // os itens do contrato já conhecidos poupam a ME2N
      const doContrato = (anterior?.contratos ?? []).flatMap(c => c.itens).filter(i => i.pedido === soPedido)
      const lido = {}
      await situacaoDosPedidos(sessoes, [soPedido], { statusPedidos: lido, itensDoContrato: new Map([[soPedido, doContrato]]), hojeISO: new Date().toISOString().slice(0, 10) })
      const st = lido[soPedido]
      if (!st) throw new Error(`pedido ${soPedido} não foi lido (${ALERTAS.join("; ") || "sem resposta do SAP"})`)
      fs.writeFileSync(saida, JSON.stringify(st, null, 1), "utf8")
      console.log(`Pedido ${soPedido}: ${st.situacao}${st.sobra ? `, sobra de ${st.sobra.toLocaleString("pt-BR")} ${st.moeda ?? ""}` : ""} (${st.itens.length} item(ns))`)
      return
    }
    if (soRc) {
      const r = await lerRc(sessoes[0], soRc)
      fs.writeFileSync(saida, JSON.stringify({ rc: soRc, pep: r.pep, itens: [{ liberadas: r.liberadas, pendentes: r.pendentes, aguardando: r.aguardando ?? "", ...(r.pedidos[0] ? { pedido: r.pedidos[0].pedido } : {}) }] }, null, 1), "utf8")
      console.log(`RC ${soRc}: liberadas ${r.liberadas.join(",") || "-"}, pendentes ${r.pendentes.join(",") || "-"}${r.aguardando ? `, aguardando ${r.aguardando}` : ""}`)
      return
    }
    if (partes.soPedidos) {
      // "Verificar todos": a ME23N de todos os pedidos conhecidos, sem prazo; o resto fica como estava
      const itensDoContrato = new Map()
      for (const c of anterior.contratos ?? []) for (const i of c.itens ?? []) itensDoContrato.set(i.pedido, [...(itensDoContrato.get(i.pedido) ?? []), i])
      const alvos = pedidosParaVerificarTodos(anterior)
      console.log(`SAP: ${alvos.length} pedido(s) a verificar (verificar todos, até ${PRAZO_TOTAL_MS / 60000} min)`)
      const statusPedidos = { ...(anterior.statusPedidos ?? {}) }
      const { lidos, sobraram } = await situacaoDosPedidos(sessoes, alvos, { statusPedidos, itensDoContrato, prazo: INICIO_MS + PRAZO_TOTAL_MS, hojeISO: new Date().toISOString().slice(0, 10) })
      // aqui só muda o pedido que foi lido (o resto fica como estava): mesmo com o SAP fechado no meio,
      // o que já foi lido vale e é gravado (antes tudo se perdia)
      const faltam = alvos.length - lidos.size
      if (sapCaiu(ALERTAS)) alerta(`o SAP foi fechado no meio: ${lidos.size} pedido(s) lidos foram gravados; ${faltam} ficam para o próximo "Verificar todos"`)
      else if (sobraram) alerta(`${sobraram} pedido(s) ficaram para o próximo "Verificar todos" (passou de ${PRAZO_TOTAL_MS / 60000} min); clique de novo para continuar, os já lidos não voltam`)
      const contratos = (anterior.contratos ?? []).map(c => recalcularContrato(c, statusPedidos))
      fs.writeFileSync(saida, JSON.stringify({ peps: anterior.peps, rcs: anterior.rcs, pedidos: anterior.pedidos ?? [], contratos, statusPedidos, pepsLidosEm: anterior.pepsLidosEm, alertas: ALERTAS }, null, 1), "utf8")
      const n = sit => [...lidos].filter(p => statusPedidos[p]?.situacao === sit).length
      console.log(`SAP: ${lidos.size} de ${alvos.length} pedidos verificados: ${n("aberto")} abertos, ${n("concluido")} concluídos, ${n("encerrado")} encerrados com saldo`)
      return
    }
    if (partes.soLiberacao) {
      // só a liberação das RCs já catalogadas que ainda estão em liberação (ME53N); o resto fica como estava
      const alvos = [...new Set((anterior.rcs ?? []).filter(rcEmLiberacao).map(r => r.rc))]
      console.log(`SAP: ${alvos.length} RC(s) em liberação vão à ME53N`)
      const lidas = new Map()
      await rodarFila(sessoes, alvos.map(rc => async s => { lidas.set(rc, await lerRc(s, rc)) }), "liberação das RCs (ME53N)")
      const rcs = (anterior.rcs ?? []).map(r => {
        const l = lidas.get(r.rc)
        if (!l) return r
        // relida agora: a marca de mantida (lote sumido) sai (revisão 08/12/2026)
        return { ...semMarcaDeMantido(r), liberadas: l.liberadas, pendentes: l.pendentes, aguardando: l.aguardando, ...(l.itensOcultos ? { itensOcultos: true } : {}), ...(l.pedidos[0]?.pedido && !r.pedido ? { pedido: l.pedidos[0].pedido } : {}), conferidaEm: new Date().toISOString() }
      })
      const liberadas = rcs.filter(r => lidas.has(r.rc) && !r.pendentes?.length).length
      // e a liberação dos pedidos dessas RCs que ainda não está final (memorizado ou etapa pendente)
      const liberacaoPedidos = { ...(anterior.liberacaoPedidos ?? {}) }
      const alvosLib = pedidosParaLiberacao(rcs, liberacaoPedidos)
      await rodarFila(sessoes, alvosLib.map(p => async s => { liberacaoPedidos[p] = await liberacaoDoPedido(s, p) }), "liberação dos pedidos (ME23N)")
      if (sapCaiu(ALERTAS)) throw new Error(MSG_SAP_CAIU)
      fs.writeFileSync(saida, JSON.stringify({ peps: anterior.peps, rcs, pedidos: anterior.pedidos ?? [], contratos: anterior.contratos, statusPedidos: anterior.statusPedidos, liberacaoPedidos, alertas: ALERTAS }, null, 1), "utf8")
      console.log(`SAP: ${lidas.size} RC(s) conferidas; ${liberadas} sem etapa pendente; ${alvosLib.length} pedido(s) conferidos na liberação`)
      return
    }
    const projetos = fs.readdirSync(path.join(DADOS, "projetos")).filter(f => f.endsWith(".json"))
      .map(f => lerJson(path.join(DADOS, "projetos", f))).filter(p => p && !p.arquivado && (p.pep || p.pepsFilhos?.length))
    const hoje = new Date().toLocaleDateString("pt-BR")
    const hojeISO = new Date().toISOString().slice(0, 10)
    // pai e filhos fora do pai (os de dentro já vêm na carteira do pai). peps = os que vão ao SAP agora;
    // mantidos = projeto parado/concluído/cancelado lido há menos de 30 dias, ou os outros na verificação de um projeto
    const projetoAlvo = partes.projeto ? projetos.find(p => p.id === partes.projeto) : null
    if (partes.projeto && !projetoAlvo) throw new Error(`projeto ${partes.projeto} não encontrado, arquivado ou sem PEP`)
    const rodada = projetoAlvo ? pepsDoProjeto(projetoAlvo, projetos) : pepsDaRodada(projetos, anterior?.pepsLidosEm, hojeISO)
    const peps = rodada.ler, mantidos = rodada.manter
    if (projetoAlvo) console.log(`SAP: verificação completa de ${projetoAlvo.nome} (${peps.join(", ")})`)
    else if (mantidos.length) console.log(`SAP: ${mantidos.length} PEP(s) de projeto parado/concluído/cancelado ficam com a coleta anterior (${mantidos.map(p => (rodada.proxima[p] ? `${p} até ${rodada.proxima[p].split("-").reverse().join("/")}` : `${p} (concluído/cancelado: não volta)`)).join(", ")})`)

    // 1) carteira + partidas e ME5A de cada PEP, repartidos nas janelas
    const carteiras = new Map(), linhasMe5a = [], primeira = new Set()
    const me5aOk = new Set() // PEPs cuja ME5A deu certo nesta rodada (as RCs dos outros não podem "sumir")
    // contratos das OS (memória do Zeev) e os escolhidos na aba Contratos que não estão no Zeev:
    // os pedidos de cada um vêm da ME2N do fornecedor
    const doZeev = partes.contratos ? contratosDoZeevOuAnteriores(lerJson(path.join(DADOS, "integracoes", "zeev", "ultimo.json")), anterior?.contratos) : { contratos: [] }
    if (doZeev.aviso) alerta(doZeev.aviso)
    const alvosContrato = partes.contratos ? alvosComEscolhidos(doZeev.contratos,
      lerContratosArquivoSync(path.join(DADOS, "contratos-acompanhados.json"))) : []
    const fornecedores = [...new Set(alvosContrato.map(c => c.fornecedorCodigo))]
    const itensPorFornecedor = new Map(), fornecedorFalhou = new Set(), fixados = new Map()
    // consultas que sempre falham (guardadas 5 dias) e os PEPs com as partidas relidas ou mantidas nesta rodada
    const falhas = { ...(anterior?.falhasSap ?? {}) }
    // desde quando a carteira ou a ME5A de cada PEP fica a da coleta anterior (08/12/2026; ver DIAS_MANTIDO)
    // (na verificação de um projeto só os PEPs dele estão na rodada: as marcas dos outros ficam)
    const mantidoDesde = projetoAlvo ? { ...(anterior?.mantidoDesde ?? {}) } : podarMantidos({ ...(anterior?.mantidoDesde ?? {}) }, peps)
    const partidasLidas = new Set(), partidasMantidas = []
    // só o que a parte pedida precisa: budget = carteira dos PEPs; contratos = ME2N dos fornecedores + valor fixado na ME33K
    const tarefas1 = [...fornecedores.map(f => async s => {
      try { itensPorFornecedor.set(f, await me2nFornecedor(s, f)) } catch (e) { fornecedorFalhou.add(f); throw new Error(`pedidos do fornecedor ${f} (ME2N): ${e.message}`) }
    }), ...alvosContrato.map(c => async s => {
      // sem autorização ou erro na ME33K: fica o limite da OS do Zeev (não para a coleta)
      const chave = `me33k:${c.contrato}`, semAut = motivo => `contrato ${c.contrato} (${c.fornecedor ?? c.fornecedorCodigo}): sem autorização na ME33K (${motivo}); o saldo usa o limite da OS do Zeev`
      // sem autorização não muda de um dia para o outro: a ME33K desse contrato só volta a cada 5 dias
      const guardada = falhaVigente(falhas, chave, hojeISO)
      if (guardada) { alerta(`${semAut(guardada.motivo)}; nova tentativa em ${diaMes(guardada.voltaEm)}`); return }
      delete falhas[chave]
      try {
        const v = await valorFixadoMe33k(s, c.contrato)
        if (v?.semAutorizacao) { falhas[chave] = { em: hojeISO, motivo: v.semAutorizacao }; alerta(semAut(v.semAutorizacao)) }
        else if (v) fixados.set(c.contrato, v)
      } catch (e) { alerta(`valor fixado do contrato ${c.contrato} (ME33K): ${e.message}`) }
    }), ...(partes.budget ? peps : []).flatMap(pep => [
      async s => {
        const c = await carteira(s, pep, !primeira.has(s.id)); primeira.add(s.id)
        // totais iguais aos da coleta anterior e partidas lidas há menos de 7 dias: ficam as partidas (e os
        // pedidos) da coleta anterior; a verificação completa do projeto relê sempre
        if (!partes.completa && podePularPartidas({ pep, linhas: c.linhas, pepsAntes: anterior?.peps, lidaEm: anterior?.partidasLidasEm?.[pep], hojeISO, pedidosAntes: anterior?.pedidos })) {
          partidasMantidas.push(pep)
          carteiras.set(pep, { ...c, real: undefined, compr: undefined })
          return
        }
        const real = await partidas(s, pep, c.topo, "real").catch(e => { alerta(`partidas de real de ${pep}: ${e.message}`); return undefined })
        const compr = await partidas(s, pep, c.topo, "compromisso").catch(e => { alerta(`partidas de compromisso de ${pep}: ${e.message}`); return undefined })
        if (real !== undefined && compr !== undefined) partidasLidas.add(pep)
        carteiras.set(pep, { ...c, real, compr })
      },
      ...(partes.rcsDosPeps ? [async s => { linhasMe5a.push(...await me5a(s, pep)); me5aOk.add(pep) }] : []),
    ])]
    let tEtapa = Date.now()
    const etapa = nome => { console.log(`ETAPA ${nome} ${Date.now() - tEtapa}`); tEtapa = Date.now() } // tempo por etapa (painel de saúde)
    await rodarFila(sessoes, tarefas1, "carteira, RCs dos PEPs e pedidos dos contratos")
    etapa("carteira_e_me5a")
    if (partidasMantidas.length) console.log(`SAP: partidas não relidas em ${partidasMantidas.length} PEP(s), com real e compromisso iguais aos da coleta anterior (${partidasMantidas.join(", ")}); voltam a ser lidas quando um total mudar ou ${DIAS_PARTIDAS} dias depois da última leitura`)

    // 2) ME53N: RCs abertas (liberação) e RCs com pedido cujo vínculo ainda não é conhecido
    const antes = new Map((anterior?.rcs ?? []).map(r => [r.rc, r]))
    const porRc = new Map()
    for (const l of linhasMe5a) porRc.set(l.rc, [...(porRc.get(l.rc) ?? []), l])
    // verificação completa: toda RC não eliminada do projeto vai à ME53N
    const alvo = [...porRc].filter(([rc, ls]) => (partes.completa ? !antes.get(rc)?.eliminada : precisaMe53n(ls, antes.get(rc)))).map(([rc]) => rc)
    const abertas = [...porRc.values()].filter(ls => ls.some(l => /^[NA]$/i.test(l.status))).length
    console.log(`SAP: ${alvo.length} RC(s) vão à ME53N (${abertas} abertas; as que não mudaram desde a última coleta herdam a liberação)`)
    const lidas = new Map()
    await rodarFila(sessoes, alvo.map(rc => async s => { lidas.set(rc, await lerRc(s, rc)) }), "liberação e pedido das RCs (ME53N)")
    etapa("me53n")

    // 2b) RCs de cada contrato (ME5A pelo fornecedor fixo) e o texto de cabeçalho de cada uma (ME53N):
    //     o texto é lido uma vez e fica na memória; só vai de novo à ME53N a RC nova ou ainda sem pedido
    const rcsAntes = new Map((anterior?.contratos ?? []).flatMap(c => c.rcs ?? []).map(r => [r.rc, r]))
    const rcsListadas = new Map()
    // uma ME5A por fornecedor (não por contrato); se ela falha, os contratos dele ficam com as RCs da coleta anterior
    await rodarFila(sessoes, fornecedores.map(f => async s => {
      const porContrato = await rcsDoFornecedor(s, f)
      for (const c of alvosContrato) if (c.fornecedorCodigo === f) rcsListadas.set(c.contrato, porContrato.get(c.contrato) ?? [])
    }), "RCs dos contratos (ME5A)")
    const ROTULO_TEXTO = "texto das RCs dos contratos (ME53N)"
    // RC que não abre na ME53N não passa a abrir de um dia para o outro: só volta a cada 5 dias
    const paradas = rcsComReleituraParada(lerDescartes())
    const semPedido = [...new Set([...rcsListadas.values()].flat())].filter(rc => !rcsAntes.get(rc)?.pedidos?.length)
    const puladas = semPedido.filter(rc => paradas.has(rc))
    if (puladas.length) console.log(`SAP: ${puladas.length} RC(s) de contrato com a releitura parada por você (${puladas.join(", ")}); ficam com o que a Central já tinha`)
    const rcsTexto = semPedido.filter(rc => !paradas.has(rc)).filter(rc => {
      const guardada = falhaVigente(falhas, `me53n-texto:${rc}`, hojeISO, DIAS_FALHA, LEITOR_ME53N)
      if (guardada) alerta(`${ROTULO_TEXTO}: ${guardada.motivo}; nova tentativa em ${diaMes(guardada.voltaEm)}`)
      return !guardada
    })
    const textosLidos = new Map()
    await rodarFila(sessoes, rcsTexto.map(rc => async s => {
      const chave = `me53n-texto:${rc}`
      delete falhas[chave]
      try { textosLidos.set(rc, await textoDaRc(s, rc)) }
      catch (e) { if (/não abriu na ME53N/.test(e.message)) falhas[chave] = { em: hojeISO, motivo: e.message, versao: LEITOR_ME53N }; throw e }
    }), ROTULO_TEXTO)
    etapa("rcs_contratos")
    // contrato cuja ME5A falhou fica com as RCs da coleta anterior
    const rcsPorContrato = new Map(alvosContrato.map(c => [c.contrato, rcsListadas.has(c.contrato)
      ? rcsListadas.get(c.contrato).map(rc => textosLidos.get(rc) ?? rcsAntes.get(rc) ?? { rc, pedidos: [] })
      : ((anterior?.contratos ?? []).find(a => a.contrato === c.contrato)?.rcs ?? [])]))

    // 3) montagem no formato que a Central já usa
    // chave = pedido + PEP (07/12/2026): o mesmo pedido pode ter partidas em vários PEPs (mensalidade rateada
    // entre projetos); com a chave só pelo número, o último PEP lido levava o pedido e ele sumia dos outros
    const pedidosPorNumero = new Map(), rcUsd = new Map()
    const pepsSaida = []
    // sem a parte do budget (botão "Contratos"): PEPs e pedidos ficam os da coleta anterior
    if (!partes.budget) {
      pepsSaida.push(...(anterior?.peps ?? []))
      for (const p of anterior?.pedidos ?? []) pedidosPorNumero.set(chavePedido(p), { ...p })
    }
    // PEPs mantidos: carteira e pedidos como na coleta anterior
    for (const pep of partes.budget ? mantidos : []) {
      pepsSaida.push(...(anterior?.peps ?? []).filter(p => p.pep.startsWith(pep)))
      for (const p of (anterior?.pedidos ?? []).filter(p => String(p.pep ?? "").startsWith(pep))) pedidosPorNumero.set(chavePedido(p), { ...p })
    }
    for (const pep of partes.budget ? peps : []) {
      const c = carteiras.get(pep)
      if (!c) { alerta(alertaCarteiraMantida(pep, mantidoDesde, hojeISO)); pepsSaida.push(...(anterior?.peps ?? []).filter(p => p.pep.startsWith(pep))); continue }
      delete mantidoDesde[`carteira:${pep}`]
      // a S_ALR é em USD (confirmado pelo usuário em 26/10): só avisa se a tela mostrar outra moeda
      if (c.moeda && c.moeda !== "USD") alerta(`a S_ALR de ${pep} veio em ${c.moeda}, não em USD: confira os valores`)
      // planres, disposto e disponivel vão como o SAP mostra (a tela usa o disponível por elemento PEP)
      for (const l of c.linhas) pepsSaida.push({ pep: l.pep, descricao: l.descricao, budget: l.pep === pep ? l.orcamento ?? 0 : 0, real: l.real ?? 0, compromisso: l.compromisso ?? 0, planres: l.planres, disposto: l.disposto, disponivel: l.disponivel, moeda: c.moeda ?? "USD",
        ...(l.realAnterior !== undefined ? { realAnterior: l.realAnterior, compromissoAnterior: l.compromissoAnterior } : {}) })
      // pedidos já conhecidos desse PEP ficam: as partidas de real da S_ALR só trazem o período
      // atual, e o real lançado antes não some (se as partidas não vieram, fica tudo como estava)
      for (const p of (anterior?.pedidos ?? []).filter(p => String(p.pep ?? "").startsWith(pep))) pedidosPorNumero.set(chavePedido(p), { ...p })
      const { pedidos, rcUsd: u } = pedidosDasPartidas(pep, c.real, c.compr)
      for (const p of pedidos) {
        const velho = pedidosPorNumero.get(chavePedido(p))
        pedidosPorNumero.set(chavePedido(p), {
          ...velho, ...p,
          // compromisso é sempre o de hoje; real: o maior entre o lido agora e o já conhecido
          ...(velho && (velho.realUsd ?? 0) > p.realUsd ? { realUsd: velho.realUsd, realBrl: velho.realBrl } : {}),
          descricao: p.descricao ?? velho?.descricao, fornecedor: p.fornecedor ?? velho?.fornecedor,
        })
      }
      // pedido que estava só com compromisso e sumiu das partidas de compromisso: já foi todo realizado ou cancelado
      if (c.compr) for (const p of pedidosPorNumero.values()) if (String(p.pep ?? "").startsWith(pep) && !pedidos.some(n => n.pedido === p.pedido)) p.compromissoUsd = p.compromissoBrl = 0
      for (const [k, v] of u) rcUsd.set(k, (rcUsd.get(k) ?? 0) + v)
      // leitura que deixou realizado sem pedido acima da folga não conta como lida: a próxima coleta relê
      const falta = realSemPedidos(pep, c.linhas, [...pedidosPorNumero.values()])
      if (partidasLidas.has(pep) && falta > folgaRealSemPedido(pep, c.linhas)) {
        partidasLidas.delete(pep)
        alerta(`partidas de ${pep}: os pedidos lidos explicam US$ ${Math.round(c.linhas.find(l => l.pep === pep)?.real - falta)} de US$ ${Math.round(c.linhas.find(l => l.pep === pep)?.real)} realizados; a próxima coleta relê`)
      }
    }
    // as RCs dos PEPs (ME5A + ME53N) só vêm no SAP completo; nas partes, ficam as da coleta anterior
    const rcsSaida = partes.rcsDosPeps ? juntarRcsMantidas(montarRcs(linhasMe5a, lidas, anterior, rcUsd, hoje), anterior, mantidos) : (anterior?.rcs ?? [])
    // RC aberta de um PEP lido agora que não veio na ME5A dele: conferida sozinha antes de sair (29/11/2026)
    if (partes.rcsDosPeps) {
      // PEP cuja ME5A falhou: as RCs dele ficam da coleta anterior, sem conferência (revisão 29/11/2026),
      // até 7 dias desde a 1ª falha seguida; depois saem da tela até a ME5A voltar (08/12/2026)
      const pepsFalhou = peps.filter(p => !me5aOk.has(p))
      const semMe5a = rcsMantidasSemMe5a(anterior, rcsSaida, pepsFalhou, [...me5aOk], mantidoDesde, hojeISO)
      rcsSaida.push(...semMe5a.ficam)
      // a marca por RC é só do lote sumido conferido abaixo (que a traz do anterior); as demais vieram da ME5A ou
      // ficam por outra regra com prazo próprio, e uma marca velha faria a RC sair na 1ª vez que sumisse (revisão 08/12/2026)
      for (let i = 0; i < rcsSaida.length; i++) rcsSaida[i] = semMarcaDeMantido(rcsSaida[i])
      for (const f of semMe5a.porPep.filter(x => x.rcs)) {
        alerta(f.vencido
          ? `ME5A de ${f.pep} sem leitura desde ${diaMes(f.desde)} (mais de ${DIAS_MANTIDO} dias): ${f.rcs} RC(s) dele saíram da Central até a ME5A voltar (${semMe5a.sairam.filter(r => debaixoDe(r.pep, [f.pep])).map(r => r.rc).join(", ")})`
          : `ME5A de ${f.pep} não lida: ${f.rcs} RC(s) ficam como na coleta anterior (sem leitura desde ${diaMes(f.desde)})`)
      }
      // só conferimos as RCs dos PEPs que a ME5A leu; com prazo (a coleta tem teto de 30 min)
      const sumidas = listarSumidos(anterior?.rcs, rcsSaida, r => r.rc, r => !r.pedido && !r.eliminada && debaixoDe(r.pep, [...me5aOk]))
      if (sumidas.length) {
        const r = await conferirSumidos(sumidas, conferidorDeRcSumida(rc => lerRc(sessoes[0], rc), hojeISO), { prazoMs: PRAZO_SUMIDAS_MS })
        rcsSaida.push(...r.atualizados, ...r.mantidos)
        console.log(`SAP: ${resumoSumidos("RCs", r)}${r.removidos.length ? ` (removidas: ${r.removidos.map(x => x.rc).join(", ")})` : ""}`)
        const a = alertaSumidos("RCs", r)
        if (a) alerta(a)
      }
      etapa("rcs_sumidas")
    }
    // pedido <- RC (ME53N) e nome do fornecedor que a Central já conhecia
    const pedAntes = new Map((anterior?.pedidos ?? []).map(p => [chavePedido(p), p]))
    for (const p of pedidosPorNumero.values()) {
      const velho = pedAntes.get(chavePedido(p))
      p.rcs = [...new Set([...(velho?.rcs ?? []), ...rcsSaida.filter(r => r.pedido === p.pedido).map(r => r.rc)])]
      p.fornecedor ??= velho?.fornecedor ?? (p.fornecedorCodigo ? `Fornecedor ${p.fornecedorCodigo}` : undefined)
      if (velho?.fornecedorCodigo && !p.fornecedorCodigo) p.fornecedorCodigo = velho.fornecedorCodigo
    }
    const porNumero = new Map([...pedidosPorNumero.values()].map(p => [p.pedido, p]))
    for (const r of rcsSaida) { const p = porNumero.get(r.pedido); if (p && !r.fornecedor) r.fornecedor = p.fornecedor }

    // contrato cujo fornecedor não foi lido fica como estava na coleta anterior
    const contratosAntes = new Map((anterior?.contratos ?? []).map(c => [c.contrato, c]))
    const contratos = !partes.contratos ? (anterior?.contratos ?? []) : montarContratos(alvosContrato, itensPorFornecedor, rcsPorContrato, fixados)
      .map(c => {
        if (!fornecedorFalhou.has(c.fornecedorCodigo) || !contratosAntes.has(c.contrato)) return c
        // pedidos da coleta anterior, mas o valor fixado lido agora na ME33K vale (e o saldo sai dele)
        const antes = contratosAntes.get(c.contrato), fix = fixados.get(c.contrato)
        return { ...antes, limite: c.limite, os: c.os, ...(fix ? { valorFixado: fix.valorFixado, validadeInicio: fix.validadeInicio, validadeFim: fix.validadeFim, origemValor: "sap", saldo: Math.round((fix.valorFixado - antes.totalPedidos) * 100) / 100 } : {}) }
      })
    // pedido/RC só com o código do fornecedor: o nome vem do contrato do SAP com esse código
    nomesDosFornecedores([...pedidosPorNumero.values()], rcsSaida, contratos)
    // sem contrato com esse código: o nome vem da MK03 (uma vez; na coleta seguinte o pedido já vem com o nome)
    const semNome = codigosSemNome([...pedidosPorNumero.values(), ...rcsSaida])
    if (semNome.length) {
      const achados = new Map()
      await rodarFila(sessoes, semNome.map(cod => async s => { const n = await nomeMk03(s, cod); if (n) achados.set(cod, n) }), "nome dos fornecedores (MK03)")
      nomesDosFornecedores([...pedidosPorNumero.values()], rcsSaida, contratos, achados)
      for (const cod of semNome.filter(c => !achados.has(c))) alerta(`fornecedor ${cod}: nome não lido na MK03; fica o código`)
    }

    // 4) situação de cada pedido (ME23N): aberto, concluído ou encerrado com saldo. Lê os novos e os
    //    abertos; concluído/encerrado/eliminado fica na memória e não volta (só pelo botão do pedido)
    const statusPedidos = { ...(anterior?.statusPedidos ?? {}) }
    const itensDoContrato = new Map()
    for (const c of contratos) for (const i of c.itens) itensDoContrato.set(i.pedido, [...(itensDoContrato.get(i.pedido) ?? []), i])
    const aConferir = pedidosParaMe23n({
      pedidos: [...new Set([...pedidosPorNumero.values()].map(p => p.pedido)), ...itensDoContrato.keys()], itensDoContrato, statusPedidos,
      pepDoPedido: new Map([...pedidosPorNumero.values()].filter(p => p.pep).map(p => [p.pedido, p.pep])),
      mantidos, lidos: peps, completa: !!partes.completa,
    })
    const dasRcs = pedidosDasRcs(rcsSaida, statusPedidos, mantidos).filter(p => !aConferir.includes(p))
    if (dasRcs.length) { console.log(`SAP: ${dasRcs.length} pedido(s) das RCs vão à ME2N para o valor do pedido`); aConferir.push(...dasRcs) }
    const pepDoPedidoTodos = new Set([...pedidosPorNumero.values()].filter(p => p.pep).map(p => p.pedido))
    let pelaMe2n = 0
    for (const [p, its] of itensDoContrato) if (!pepDoPedidoTodos.has(p)) { statusPedidos[p] = statusDeContrato(statusPedidos[p], p, its, hojeISO); pelaMe2n++ }
    console.log(`SAP: ${aConferir.length} pedido(s) dos projetos a conferir (ME2N completa; ME23N de reserva); ${pelaMe2n} só de contrato com a situação pela ME2N`)
    // com prazo (menos na verificação completa) na reserva da ME23N: a coleta termina e grava; o que sobrou vai na próxima
    // pedido sem o nome do fornecedor (as partidas de realizado não trazem): vai na mesma ME2N só para o nome
    const semFornecedor = [...new Set([...pedidosPorNumero.values()].filter(p => !p.fornecedor || /^Fornecedor \d+$/.test(p.fornecedor)).map(p => p.pedido))].filter(p => !aConferir.includes(p))
    const fornecedoresLidos = new Map()
    const { sobraram } = await situacaoDosPedidos(sessoes, [...aConferir, ...semFornecedor], { statusPedidos, itensDoContrato, hojeISO,
      prazo: partes.completa ? INICIO_MS + PRAZO_TOTAL_MS : Date.now() + ME23N_MAX_MS, fornecedores: fornecedoresLidos, soFornecedor: new Set(semFornecedor) })
    for (const p of pedidosPorNumero.values()) {
      const f = fornecedoresLidos.get(p.pedido)
      if (f && (!p.fornecedor || /^Fornecedor \d+$/.test(p.fornecedor))) { p.fornecedor = f.fornecedor; p.fornecedorCodigo ??= f.fornecedorCodigo }
    }
    if (semFornecedor.length) console.log(`SAP: ${semFornecedor.length} pedido(s) sem o nome do fornecedor foram à ME2N; ${semFornecedor.filter(p => fornecedoresLidos.has(p)).length} com o nome achado`)
    if (sobraram) alerta(partes.completa ? `${sobraram} pedido(s) ficaram para a próxima verificação (passou de ${PRAZO_TOTAL_MS / 60000} min); clique de novo para continuar` : `${sobraram} pedido(s) ficaram para a próxima coleta (ME23N passou de ${ME23N_MAX_MS / 60000} min)`)
    etapa("situacao_pedidos")
    // 5) liberação dos pedidos das RCs (ME23N): memorizado e etapas pendentes; o já liberado não volta
    const liberacaoPedidos = { ...(anterior?.liberacaoPedidos ?? {}) }
    if (partes.rcsDosPeps) {
      const alvosLib = pedidosParaLiberacao(rcsSaida, liberacaoPedidos, mantidos)
      console.log(`SAP: ${alvosLib.length} pedido(s) das RCs vão à ME23N ver a liberação (os já liberados não voltam)`)
      await rodarFila(sessoes, alvosLib.map(p => async s => { liberacaoPedidos[p] = await liberacaoDoPedido(s, p) }), "liberação dos pedidos (ME23N)",
        partes.completa ? INICIO_MS + PRAZO_TOTAL_MS : Date.now() + ME23N_MAX_MS)
      const mem = alvosLib.filter(p => liberacaoPedidos[p]?.memorizado)
      if (mem.length) console.log(`SAP: pedido(s) memorizado(s), sem compromisso no SAP: ${mem.join(", ")}`)
      etapa("liberacao_pedidos")
    }
    // data da leitura de cada PEP: decide quando o de projeto parado/concluído/cancelado volta ao SAP
    const pepsLidosEm = { ...(anterior?.pepsLidosEm ?? {}), ...Object.fromEntries([...carteiras.keys()].map(p => [p, hojeISO])) }
    // quando as partidas de cada PEP foram lidas de verdade (decide se voltam a ser lidas sem mudança nos totais)
    const partidasLidasEm = { ...(anterior?.partidasLidasEm ?? {}), ...Object.fromEntries([...partidasLidas].map(p => [p, hojeISO])) }
    const contratosComStatus = contratos.map(c => recalcularContrato(c, statusPedidos))
    const n = sit => Object.values(statusPedidos).filter(x => x.situacao === sit).length

    if (sapCaiu(ALERTAS)) throw new Error(MSG_SAP_CAIU)
    fs.writeFileSync(saida, JSON.stringify({ peps: pepsSaida, rcs: rcsSaida, pedidos: [...pedidosPorNumero.values()], contratos: contratosComStatus, statusPedidos, liberacaoPedidos, pepsLidosEm, partidasLidasEm, falhasSap: falhas, mantidoDesde, alertas: ALERTAS }, null, 1), "utf8")
    console.log(`SAP: ${peps.length} PEPs lidos${mantidos.length ? ` e ${mantidos.length} mantidos` : ""}, ${rcsSaida.length} RCs (${lidas.size} conferidas na ME53N), ${pedidosPorNumero.size} pedidos, ${contratos.length} contratos (${contratos.reduce((s, c) => s + c.pedidos, 0)} pedidos neles)`)
    console.log(`SAP: pedidos ${n("aberto")} abertos, ${n("concluido")} concluídos, ${n("encerrado")} encerrados com saldo`)
  } finally {
    await Promise.all(sessoes.map(s => s.fechar()))
    // pedido do usuário: no fim, o SAP fecha (só o que a coleta abriu; a sessão dele fica)
    console.log(`SAP: ${await encerrar(abertoAqui)}`)
    // onde o tempo foi, chamada a chamada (só medição)
    gravarChamadas(DIR_LOGS, { inicio: inicioTentativa, rotulo: (args ?? []).join(" ") })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rodar = async (saida, args) => {
    try { await main(saida, args) } catch (e) {
      if (!recomecaDepoisDaQueda(e, false)) throw e
      console.log("SAP: o SAP caiu no meio e nada foi gravado; o que a coleta abriu foi fechado e ela recomeça agora (uma vez)")
      // os alertas da 1ª tentativa não valem: esta linha faz o orquestrador (lerLinhas) zerar os dele também
      ALERTAS.length = 0
      console.log("ALERTAS ZERADOS")
      recomecarMotor()
      await new Promise(r => setTimeout(r, 5000))
      inicioTentativa = Date.now()
      await main(saida, args)
    }
  }
  rodar(process.argv[2], process.argv.slice(3)).catch(e => {
    console.log(`ALERTA: SAP não foi lido (${e.message})`)
    console.error(e.message)
    process.exit(1)
  })
}
