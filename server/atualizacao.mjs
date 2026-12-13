// Orquestrador das coletas da Central. Um coletor por sistema, todos diretos (sem o
// Claude): SAP, Zeev, GreenDocs, Alocados, EngV10, Outlook e Rainbow. Cada sistema tem a sua
// trava: sistemas diferentes rodam ao mesmo tempo; o mesmo sistema clicado de novo
// entra na fila. "tudo" dispara todos de uma vez; cada um grava o snapshot assim que
// termina, e no fim da rodada os alertas de todos vão juntos para o rotina.json.
// Tarefas avulsas (Status Engenharia) só rodam pelo botão delas e não entram no "tudo".
// Os coletores avisam o andamento com linhas "PROGRESSO feito/total texto" e os
// problemas com linhas "ALERTA: texto"; a linha "ALERTAS ZERADOS" (coletor que recomeçou do zero) descarta os de antes.
// Servidor fora do Windows (Railway): CENTRAL_COLETA_SERIAL=1 põe todas na mesma fila (uma por
// vez, menos memória); SAP, Outlook e os passos de pasta do OneDrive não rodam lá.

import { execFile, spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { SISTEMAS_COFRE, criarCofre } from "./cofre.mjs"
import { DIR_LOGS, logar } from "./log.mjs"
import { acharSapLogon } from "../scripts/sap-motor.mjs"
import { obterConfig } from "./config.mjs"
import { iniciarMedicao } from "./memoria.mjs"
import { PASTA_CRONOGRAMAS } from "../scripts/cronograma-ler.mjs"
import { AVISO_REDE } from "./cronogramas.mjs"
import { PASTA_PROJETOS } from "./ata-implantacao.mjs"

const cofre = criarCofre()
const TMP = path.join(os.tmpdir(), "central-entrada")
const SCRIPTS = path.join(import.meta.dirname, "..", "scripts")
const node = (...args) => ({ cmd: process.execPath, args })
const script = nome => path.join(SCRIPTS, nome)

/** Coletor que grava a saída num JSON e depois chama o gravar-snapshot da fonte. */
function coletor(arquivo, fonte, { extra = [], nome = fonte } = {}) {
  const saida = path.join(TMP, `${nome}-direto.json`)
  return () => [node(script(arquivo), saida, ...extra), node(script("gravar-snapshot.mjs"), fonte, saida)]
}

/** Um serviço por sistema. "trava" = o que não pode rodar duas vezes ao mesmo tempo. */
export const TAREFAS = {
  sap: { rotulo: "SAP", trava: "sap", passos: coletor("sap-coletar.mjs", "sap") },
  // depois de gravar o snapshot, as medições autorizadas (T12) vão para "10 – Medições" das pastas dos projetos
  zeev: { rotulo: "Zeev", trava: "zeev", passos: () => [...coletor("zeev-coletar.mjs", "zeev")(), node(script("pasta-zeev-medicoes.mjs")), node(script("pasta-zeev-os.mjs"))] },
  // depois de gravar o snapshot, os termos aprovados vão para as pastas dos projetos (02, 14, 15, 16)
  greendocs: { rotulo: "GreenDocs", trava: "greendocs", passos: () => [...coletor("greendocs-coletar.mjs", "greendocs")(), node(script("pasta-greendocs-termos.mjs")), node(script("pasta-greendocs-conferir.mjs"))] },
  alocados: { rotulo: `Alocados ${obterConfig().contratada.nome}`, trava: "alocados", passos: coletor("alocados-coletar.mjs", "alocados") },
  engv10: { rotulo: "EngV10", trava: "engv10", passos: coletor("engv10-coletar.mjs", "engv10") },
  outlook: { rotulo: "Outlook", trava: "outlook", passos: coletor("outlook-coletar.mjs", "outlook") },
  rainbow: { rotulo: "Rainbow", trava: "rainbow", passos: coletor("rainbow-coletar.mjs", "rainbow") },
  demandas: { rotulo: obterConfig().demandas.nome, trava: "demandas", passos: coletor("demandas-coletar.mjs", "demandas") },
  // pasta da carteira na rede interna da empresa: só no PC do trabalho, junto com o SAP (30/11/2026)
  cronogramas: { rotulo: "Cronogramas", trava: "cronogramas", passos: coletor("cronogramas-coletar.mjs", "cronogramas") },
  // lista das pastas dos projetos (OneDrive do PC) para a aba Arquivos da nuvem, com o link do SharePoint (02/12/2026)
  arquivos: { rotulo: "Arquivos dos projetos", trava: "arquivos", passos: coletor("arquivos-coletar.mjs", "arquivos") },
}
export const FONTES = Object.keys(TAREFAS)

/**
 * Fora da rodada "tudo", só pelo botão da própria página. O Status Engenharia varre a
 * equipe inteira no GreenDocs (11 mil itens, centenas de históricos) e, como o servidor
 * atende uma requisição por vez, tomava uns 10 min de cada rodada. Usa a trava do
 * GreenDocs: não roda junto com a coleta dos documentos.
 */
export const AVULSAS = {
  status: { rotulo: "Status Engenharia", trava: "greendocs", tempoMaxMin: 90, passos: coletor("greendocs-coletar.mjs", "greendocs", { extra: ["--so-status"], nome: "status" }) },
  // partes do SAP (botões em Configurar): só aquela parte é lida; o resto do snapshot fica como estava
  "sap-rcs": { rotulo: "SAP · RCs em liberação", trava: "sap", passos: coletor("sap-coletar.mjs", "sap", { extra: ["--so", "rcs"], nome: "sap-rcs" }) },
  "sap-contratos": { rotulo: "SAP · Contratos", trava: "sap", passos: coletor("sap-coletar.mjs", "sap", { extra: ["--so", "contratos"], nome: "sap-contratos" }) },
  "sap-budget": { rotulo: "SAP · Budget dos projetos", trava: "sap", passos: coletor("sap-coletar.mjs", "sap", { extra: ["--so", "budget"], nome: "sap-budget" }) },
  // "Verificar todos" da coluna Situação: a ME23N dos pedidos em aberto ou não conferidos (concluído e cancelado não), sem o prazo da coleta
  "sap-pedidos": { rotulo: "SAP · Situação de todos os pedidos", trava: "sap", passos: coletor("sap-coletar.mjs", "sap", { extra: ["--so", "pedidos"], nome: "sap-pedidos" }) },
}

// ---- o que só roda no Windows (SAP GUI scripting, COM do Outlook, pastas do OneDrive)
const ehSap = tarefa => tarefa === "sap" || /^sap-/.test(tarefa) || /^(rc|pedido):/.test(tarefa)
/** Fontes que dependem do Windows: ficam fora das rodadas em outro sistema (servidor Linux). */
const FONTES_SO_WINDOWS = new Set(["sap", "outlook", "cronogramas", "arquivos"])
/** Vão com o SAP (PC do trabalho), fora da rodada "web" do PC de casa. */
export const DO_PC_DO_TRABALHO = ["sap", "cronogramas"]
/** Passos que gravam nas pastas de projeto do OneDrive (não existem no servidor). */
const PASSO_DE_PASTA = /(?:^|[\\/])pasta-[\w-]+\.mjs$/

/** Tira os passos de pasta do OneDrive fora do Windows; no Windows devolve os passos como estão. Exportado para teste. */
export function passosNaPlataforma(passos, plataforma = process.platform) {
  return plataforma === "win32" ? passos : passos.filter(p => !PASSO_DE_PASTA.test(String(p.args[0] ?? "")))
}

// PC com a ponte ligada (13/12/2026, B8 da virada): a nuvem já coleta as fontes web, e a ponte só manda para lá
// as fontes do PC. A rodada do PC (agendada ou "Atualizar tudo") fica só com elas; a fonte avulsa roda normal.
let fontesSoDoPc = null // () => lista ou null (null = ponte sem chave: rodada inteira)
/** Liga (função que devolve a lista, ou null) ou desliga (null) o filtro da rodada do PC. */
export function rodadaSoDoPc(fn) { fontesSoDoPc = fn }

/** Fontes de uma rodada ("tudo", "rapido", "web", "sap-rodada"); fora do Windows, sem SAP e Outlook. Exportado para teste. */
export function fontesDaRodada(tarefa, plataforma = process.platform) {
  const todas = fontesDaRodadaInteira(tarefa, plataforma)
  const soPc = plataforma === "win32" ? fontesSoDoPc?.() : null
  return soPc ? todas.filter(f => soPc.includes(f)) : todas
}

function fontesDaRodadaInteira(tarefa, plataforma) {
  // "web" = tudo menos o SAP: a rodada agendada do PC sem SAP GUI (29/11/2026);
  // "sap-rodada" = só o SAP, como rodada (os alertas dele vão para o rotina.json; revisão 29/11)
  const fontes = tarefa === "web" ? FONTES.filter(f => !DO_PC_DO_TRABALHO.includes(f)) : tarefa === "sap-rodada" ? DO_PC_DO_TRABALHO : FONTES
  return plataforma === "win32" ? fontes : fontes.filter(f => !FONTES_SO_WINDOWS.has(f))
}

// variáveis de credencial de todos os sistemas (SISTEMAS_COFRE): fora do Windows elas estão no ambiente do servidor
const VARIAVEIS_COFRE = new Set(Object.values(SISTEMAS_COFRE).flatMap(d => d.campos.map(c => c.env)))
/**
 * Ambiente do coletor. Windows: o do servidor mais o do sistema (o cofre só entrega o dele). Fora do Windows
 * as senhas de todos estão no ambiente do servidor: saem todas e entram só as do sistema do passo. Exportado para teste.
 */
export function ambienteDoColetor(base, extra, plataforma = process.platform) {
  if (plataforma === "win32") return { ...base, ...extra }
  const env = { ...Object.fromEntries(Object.entries(base).filter(([k]) => !VARIAVEIS_COFRE.has(k))), ...extra }
  // teto de heap do coletor (05/12/2026): sem ele cada coletor subia sem limite no servidor cobrado por memória.
  // CENTRAL_HEAP_COLETOR (MB) muda sem deploy; um teto já posto em NODE_OPTIONS pelo servidor vale no lugar.
  if (!/--max-old-space-size/.test(env.NODE_OPTIONS ?? "")) {
    const mb = Math.floor(Number(base.CENTRAL_HEAP_COLETOR)) >= 64 ? Math.floor(Number(base.CENTRAL_HEAP_COLETOR)) : HEAP_COLETOR_MB
    env.NODE_OPTIONS = [env.NODE_OPTIONS, `--max-old-space-size=${mb}`].filter(Boolean).join(" ")
  }
  return env
}

export const HEAP_COLETOR_MB = 384
export const AVISO_SEM_MEMORIA = "O coletor passou do limite de memória (CENTRAL_HEAP_COLETOR)"

/** O aviso de falta de memória quando o fim do log do coletor mostra o heap estourado; "" se não. Exportado para teste. */
export function alertaDeMemoria(log) {
  return /heap out of memory|Allocation failed - JavaScript heap|Reached heap limit/i.test(String(log ?? "")) ? AVISO_SEM_MEMORIA : ""
}

/** Linha única do log na subida fora do Windows (o que fica desligado); "" no Windows. */
export function avisoPlataforma(plataforma = process.platform) {
  if (plataforma === "win32") return ""
  return `fora do Windows (${plataforma}): SAP, Outlook (coleta e atualização automática) e os passos de pasta do OneDrive ficam desligados; rodam no PC`
}

/** O que falta neste PC para o coletor rodar; "" quando pode rodar. Exportado para teste. */
export function semPreRequisito(tarefa, env, { sapGui, plataforma = process.platform, pastaCronogramas = PASTA_CRONOGRAMAS, pastaProjetos = PASTA_PROJETOS } = {}) {
  if (tarefa === "arquivos" && (plataforma !== "win32" || !fs.existsSync(pastaProjetos))) return "a pasta dos projetos do OneDrive não existe aqui: a lista vem do PC do trabalho"
  if (tarefa === "cronogramas" && (plataforma !== "win32" || !(pastaCronogramas && fs.existsSync(pastaCronogramas)))) return `${AVISO_REDE} Coleta pulada neste PC`
  if (plataforma !== "win32" && (ehSap(tarefa) || tarefa === "outlook")) return `${ehSap(tarefa) ? "SAP" : "Outlook"} só no Windows (SAP GUI e Outlook rodam no PC): coleta pulada neste servidor`
  if (ehSap(tarefa) && !(sapGui ?? sapGuiInstalado())) return "SAP GUI não encontrado neste PC (nem no registro do Windows nem nas pastas do SAP): coleta do SAP pulada. Se ele estiver instalado, crie a variável de ambiente do Windows SAP_LOGON_EXE com o caminho do saplogon.exe e reinicie a Central"
  if (tarefa === "engv10" && !(env.ENGV10_EMAIL && env.ENGV10_PASSWORD)) return "sem a senha do EngV10 no cofre: coleta pulada (grave em Configurar > Senhas dos sistemas)"
  return ""
}
// a mesma busca que o motor usa para abrir o SAP Logon (registro do instalador, atalho .sap, pastas padrão)
const sapGuiInstalado = () => !!acharSapLogon()

/** Conferir uma RC só (botão da linha): o mesmo coletor do SAP, só para ela. */
function tarefaRc(numero) {
  const saida = path.join(TMP, `rc-${numero}.json`)
  return {
    rotulo: `Liberação da RC ${numero}`, trava: "sap",
    passos: () => [node(script("sap-coletar.mjs"), saida, "--rc", numero), node(script("atualizar-rc.mjs"), saida)],
  }
}

/** Conferir a situação de um pedido (aberto, concluído, encerrado com saldo) na ME23N: botão da linha do pedido. */
function tarefaPedido(numero) {
  const saida = path.join(TMP, `pedido-${numero}.json`)
  return {
    rotulo: `Situação do pedido ${numero}`, trava: "sap",
    passos: () => [node(script("sap-coletar.mjs"), saida, "--pedido", numero), node(script("atualizar-pedido.mjs"), saida)],
  }
}

const DADOS = process.env.CENTRAL_DADOS ?? path.join(import.meta.dirname, "..", "dados")
const nomesProjeto = new Map()
/** Nome do projeto para o rótulo (lido uma vez; sem o arquivo, fica o id). */
function nomeProjeto(id) {
  if (!nomesProjeto.has(id)) {
    let nome = id
    try { nome = JSON.parse(fs.readFileSync(path.join(DADOS, "projetos", `${id}.json`), "utf8")).nome || id } catch { /* fica o id */ }
    nomesProjeto.set(id, nome)
  }
  return nomesProjeto.get(id)
}

/**
 * Verificação completa de um projeto (menu de 3 pontinhos da lista): uma tarefa por sistema, cada uma
 * na trava do seu, para o SAP e o GreenDocs rodarem ao mesmo tempo. Só os dados do projeto mudam.
 */
function tarefaProjeto(sistema, id) {
  const sap = sistema === "sap"
  const saida = path.join(TMP, `${sistema}-projeto-${id}.json`)
  return {
    rotulo: `${sap ? "SAP" : "GreenDocs"} · verificação de ${nomeProjeto(id)}`, trava: sap ? "sap" : "greendocs",
    passos: () => [node(script(sap ? "sap-coletar.mjs" : "greendocs-coletar.mjs"), saida, "--projeto", id), node(script("gravar-snapshot.mjs"), sap ? "sap" : "greendocs", saida)],
  }
}

/** Atualizar só um contrato no Rainbow (tela Terceiros): mescla no snapshot, os outros ficam (07/12/2026). */
function tarefaRainbowContrato(numero) {
  const saida = path.join(TMP, `rainbow-contrato-${numero}.json`)
  return {
    rotulo: `Rainbow · contrato ${numero}`, trava: "rainbow",
    passos: () => [node(script("rainbow-coletar.mjs"), saida, "--contrato", numero), node(script("gravar-snapshot.mjs"), "rainbow", saida)],
  }
}

/** Arquivo do pedido de uma consulta única (a busca, que pode ser CPF, não vai na linha de comando). */
export const arquivoPedidoConsulta = id => path.join(TMP, `rainbow-consulta-${id}.pedido.json`)

/** Consulta única no Rainbow (contrato ou pessoa): resultado em dados/rainbow-consultas.json, fora do snapshot. */
function tarefaRainbowConsulta(id) {
  const saida = path.join(TMP, `rainbow-consulta-${id}.json`)
  const pedido = arquivoPedidoConsulta(id)
  return {
    rotulo: "Rainbow · consulta", trava: "rainbow",
    passos: () => [node(script("rainbow-coletar.mjs"), saida, "--consulta", pedido), node(script("rainbow-consulta-gravar.mjs"), saida, pedido)],
  }
}

export function definicao(tarefa) {
  const rbc = /^rainbow-contrato:(\d{6,12})$/.exec(tarefa)
  if (rbc) return tarefaRainbowContrato(rbc[1])
  const rbq = /^rainbow-consulta:([a-f0-9]{12})$/.exec(tarefa)
  if (rbq) return tarefaRainbowConsulta(rbq[1])
  const rc = /^rc:(\d{8,10})$/.exec(tarefa)
  if (rc) return tarefaRc(rc[1])
  const ped = /^pedido:(\d{10})$/.exec(tarefa)
  if (ped) return tarefaPedido(ped[1])
  const proj = /^(sap|gd)-projeto:([\w-]{1,64})$/.exec(tarefa)
  if (proj) return tarefaProjeto(proj[1], proj[2])
  return TAREFAS[tarefa] ?? AVULSAS[tarefa]
}

const execucoes = new Map() // tarefa -> {estado, inicio, fim, log, codigo, progresso, alertas}
const RETENTATIVA_MS = Number(process.env.CENTRAL_RETENTATIVA_MIN ?? 10) * 60000
// coletor travado (Playwright, SAP, GreenDocs sem resposta) é encerrado depois disto: senão a trava
// do sistema ficava presa para sempre e a rodada "tudo" nunca fechava
const TEMPO_MAX_MS = Number(process.env.CENTRAL_TEMPO_MAX_MIN ?? 30) * 60000

// ---- trava por sistema no disco: o servidor que sobe depois de uma queda enxerga o coletor órfão
const arqTrava = trava => path.join(TMP, `trava-${trava}.json`)
function gravarTrava(trava, dados) { try { fs.mkdirSync(TMP, { recursive: true }); fs.writeFileSync(arqTrava(trava), JSON.stringify(dados)) } catch { /* só proteção */ } }
function soltarTrava(trava) { try { fs.rmSync(arqTrava(trava), { force: true }) } catch { /* idem */ } }
const vivo = pid => { try { process.kill(pid, 0); return true } catch { return false } }

/**
 * Opções do spawn de cada passo. Fora do Windows o coletor sobe num grupo de processos próprio (detached):
 * assim o grupo inteiro (node, filhos, navegador headless) pode ser encerrado de uma vez. Exportado para teste.
 */
export const opcoesDoFilho = (plataforma = process.platform) => ({ windowsHide: true, detached: plataforma !== "win32" })

/** Processos do /proc (Linux): [{ pid, ppid, pgrp, inicio }]; [] sem /proc. Exportado para teste. */
export function tabelaProc(raiz = "/proc") {
  let nomes = []
  try { nomes = fs.readdirSync(raiz) } catch { return [] }
  const out = []
  for (const n of nomes) {
    if (!/^\d+$/.test(n)) continue
    try {
      const campos = camposDoStat(fs.readFileSync(path.join(raiz, n, "stat"), "utf8"))
      out.push({ pid: Number(n), ppid: Number(campos[1]), pgrp: Number(campos[2]), inicio: campos[19] })
    } catch { /* saiu no meio da leitura */ }
  }
  return out
}

/**
 * Campos do /proc/<pid>/stat a partir do 3º: "pid (nome) estado ppid pgrp ...". O nome pode ter espaço e
 * parêntese, por isso a partir do último ")". Índice 0 = campo 3 (estado); 19 = campo 22 (início do processo).
 */
const camposDoStat = s => s.slice(s.lastIndexOf(")") + 2).trim().split(" ")

/** Início do processo (campo 22 do stat, em ticks desde o boot): identifica o processo mesmo com pid reaproveitado; null sem /proc. */
export function inicioDoProcesso(pid, raiz = "/proc") {
  try { return camposDoStat(fs.readFileSync(path.join(raiz, String(pid), "stat"), "utf8"))[19] ?? null } catch { return null }
}

/** pid que pode receber sinal: inteiro, maior que 1 e não o do próprio servidor. */
const pidValido = pid => Number.isInteger(pid) && pid > 1 && pid !== process.pid

/** O servidor e os ancestrais dele na tabela (ppid acima a partir de process.pid): nunca recebem sinal. */
function protegidos(tab) {
  const porPid = new Map(tab.map(p => [p.pid, p]))
  const out = new Set([process.pid])
  for (let p = porPid.get(process.pid); p && p.ppid > 0 && !out.has(p.ppid); p = porPid.get(p.ppid)) out.add(p.ppid)
  return out
}

/** Todos os descendentes de `pid` na tabela de processos. Exportado para teste. */
export function descendentes(pid, tabela) {
  const filhos = new Map()
  for (const p of tabela) (filhos.get(p.ppid) ?? filhos.set(p.ppid, []).get(p.ppid)).push(p)
  const out = []
  const pilha = [pid]
  while (pilha.length) for (const f of filhos.get(pilha.pop()) ?? []) { out.push(f); pilha.push(f.pid) }
  return out
}

const GRACA_MS = 3000
const esperar = ms => new Promise(r => setTimeout(r, ms))
/**
 * Encerra o processo e tudo o que ele abriu (cscript do SAP, Chrome do Zeev, Chromium do Rainbow).
 * Windows: taskkill /T /F, como sempre. Outros: SIGTERM no grupo do coletor (o Playwright fecha o
 * navegador), folga curta e SIGKILL no que sobrou: o grupo do coletor e o de cada descendente (o
 * Playwright abre o navegador num grupo próprio, que perde o pai e vira órfão se só o coletor morre).
 * A lista de descendentes é tirada antes do SIGTERM. Nunca recebem sinal: pid inválido, 0, 1, o próprio
 * servidor, os ancestrais dele (ppid acima) e qualquer grupo em que um deles esteja.
 */
export async function matarArvore(pid, { plataforma = process.platform, matar = (p, s) => process.kill(p, s), tabela = tabelaProc, graca = GRACA_MS } = {}) {
  if (!pidValido(pid)) return
  if (plataforma === "win32") return new Promise(ok => execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => ok()))
  const tentar = (alvo, sinal) => { try { matar(alvo, sinal); return true } catch { return false } }
  const tab = tabela()
  const guardados = protegidos(tab)
  if (guardados.has(pid)) return
  const desc = descendentes(pid, tab).filter(d => pidValido(d.pid) && !guardados.has(d.pid))
  const grupoSeguro = g => Number.isInteger(g) && g > 1 && !tab.some(p => p.pgrp === g && guardados.has(p.pid))
  // sem /proc (outro Unix): o coletor subiu detached, o grupo dele é o pid
  const grupos = tab.length
    ? [...new Set([pid, ...desc.map(d => d.pgrp)])].filter(g => grupoSeguro(g) && tab.some(p => p.pgrp === g))
    : [pid]
  const alvos = [...grupos.map(g => -g), pid, ...desc.map(d => d.pid).filter(p => !grupos.includes(p))]
  const vivoAlvo = a => tentar(a, 0)
  tentar(grupos.includes(pid) ? -pid : pid, "SIGTERM")
  const fim = Date.now() + graca
  while (Date.now() < fim && alvos.some(vivoAlvo)) await esperar(100)
  for (const a of alvos) if (vivoAlvo(a)) tentar(a, "SIGKILL")
}

/**
 * Ao subir o servidor: coletor deixado para trás por um servidor que caiu é encerrado e entra
 * no histórico como erro. Sem isto o servidor novo mostrava "parado", deixava rodar outro por
 * cima e o órfão (SAP via cscript, Chrome) continuava gastando a máquina.
 */
export async function limparOrfaos({ plataforma = process.platform, inicioDe = inicioDoProcesso, ...opcoesMatar } = {}) {
  let nomes = []
  try { nomes = fs.readdirSync(TMP).filter(n => /^trava-.*\.json$/.test(n)) } catch { return [] }
  const encerrados = []
  for (const n of nomes) {
    const arq = path.join(TMP, n)
    let t = null
    try { t = JSON.parse(fs.readFileSync(arq, "utf8")) } catch { /* lixo: só apaga */ }
    // fora do Windows: só é o mesmo coletor se o início do processo bate com o gravado na trava (pid reaproveitado
    // depois de um reinício seria outro processo); sem o início gravado, só apaga a trava
    const mesmo = t?.pid && (plataforma === "win32" ? vivo(t.pid) : !!t.inicioProc && inicioDe(t.pid) === t.inicioProc)
    if (pidValido(t?.pid) && mesmo && Date.now() - Date.parse(t.inicio) < 86400000) {
      await matarArvore(t.pid, { plataforma, ...opcoesMatar })
      encerrados.push(t)
      logar("aviso", "coleta", `coletor órfão encerrado (${t.tarefa}, pid ${t.pid}, iniciado ${t.inicio})`)
      registrarExecucao({ tarefa: t.tarefa, inicio: t.inicio, fim: new Date().toISOString(), estado: "erro", motivo: "órfão de um servidor que caiu" })
    }
    fs.rmSync(arq, { force: true })
  }
  return encerrados
}

// histórico das execuções (painel de saúde): fica no %TEMP% do PC, só as últimas 300
const ARQ_EXECUCOES = path.join(TMP, "execucoes.json")
// quem quer saber que uma fonte terminou bem (29/11/2026: organograma pelo GreenDocs, registrado no server.mjs)
const aoTerminarOk = []
export const quandoFonteTerminarOk = fn => { aoTerminarOk.push(fn) }
// quem quer saber do fim de toda tarefa, boa ou não (30/11/2026: a ponte do PC conclui o pedido da nuvem)
const aoTerminar = []
export const quandoTarefaTerminar = fn => { aoTerminar.push(fn) }

/**
 * Ponte com o PC (30/11/2026), só na nuvem: { desviar(tarefa), enfileirar(tarefa, rotulo), cancelar(tarefa),
 * estadosDasTarefas() } (server/ponte.mjs). Tarefa desviada vira pedido para o PC em vez de rodar aqui. null desliga.
 */
let ponte = null
export const usarPonte = p => { ponte = p }

export function historicoExecucoes() {
  try { return JSON.parse(fs.readFileSync(ARQ_EXECUCOES, "utf8")) } catch { return [] }
}
export function registrarExecucao(r) {
  try { fs.mkdirSync(TMP, { recursive: true }); fs.writeFileSync(ARQ_EXECUCOES, JSON.stringify([...historicoExecucoes(), r].slice(-300))) } catch { /* só exibição */ }
  // histórico completo e permanente (30 dias, fora do OneDrive): um JSONL por mês com PC, duração,
  // código, alertas e tempo por etapa; o painel de saúde continua lendo as 300 do %TEMP%
  try {
    fs.mkdirSync(DIR_LOGS, { recursive: true })
    const duracaoMs = Date.parse(r.fim) - Date.parse(r.inicio)
    fs.appendFileSync(path.join(DIR_LOGS, `execucoes-${String(r.fim ?? r.inicio).slice(0, 7)}.jsonl`), JSON.stringify({ pc: os.hostname(), ...(duracaoMs >= 0 ? { duracaoMs } : {}), ...r }) + "\n", "utf8")
  } catch { /* idem */ }
}
const LIMITE_LOG = 20000
const filas = new Map() // trava -> [tarefas esperando]
const fila = trava => filas.get(trava) ?? filas.set(trava, []).get(trava)

// quanto levou a última execução que terminou bem (vale depois de reiniciar o servidor)
const ARQ_DURACOES = path.join(TMP, "duracoes.json")
const duracoes = new Map(Object.entries((() => { try { return JSON.parse(fs.readFileSync(ARQ_DURACOES, "utf8")) } catch { return {} } })()))
export const ultimasDuracoes = () => Object.fromEntries(duracoes)
function guardarDuracao(tarefa, ms) {
  duracoes.set(tarefa, ms)
  try { fs.mkdirSync(TMP, { recursive: true }); fs.writeFileSync(ARQ_DURACOES, JSON.stringify(Object.fromEntries(duracoes))) } catch { /* só exibição */ }
}

/** Linhas especiais dos coletores: andamento, alertas e tempo por etapa ("ETAPA nome ms"). */
export function lerLinhas(texto, e) {
  for (const l of texto.split(/\r?\n/)) {
    const p = /^PROGRESSO\s+(\d+)\/(\d+)\s*(.*)$/.exec(l.trim())
    if (p) e.progresso = { feito: Number(p[1]), total: Number(p[2]), texto: p[3] }
    // coletor que recomeçou do zero (SAP caiu no começo, 08/12/2026): os alertas da tentativa anterior não valem
    if (/^ALERTAS ZERADOS$/.test(l.trim())) e.alertas.length = 0
    const a = /^ALERTA:\s*(.+)$/.exec(l.trim())
    if (a && !e.alertas.includes(a[1])) e.alertas.push(a[1])
    const t = /^ETAPA\s+(\S+)\s+(\d+)\b/.exec(l.trim())
    if (t) (e.etapas ??= {})[t[1]] = Number(t[2])
  }
}
function anexar(e, texto) {
  // o log inteiro da execução fica em arquivo (o da memória é cortado em 20 KB)
  if (e.arquivoLog) { try { fs.appendFileSync(e.arquivoLog, texto, "utf8") } catch { /* fica só na memória */ } }
  e.log = (e.log + texto).slice(-LIMITE_LOG)
  e.resto = (e.resto ?? "") + texto
  const i = e.resto.lastIndexOf("\n")
  if (i >= 0) { lerLinhas(e.resto.slice(0, i), e); e.resto = e.resto.slice(i + 1) }
}

/**
 * Fila em que a tarefa espera. Normal: a trava do sistema (sistemas diferentes rodam juntos).
 * CENTRAL_COLETA_SERIAL=1 (servidor cobrado por memória): uma fila só, um coletor por vez.
 * A trava do sistema continua a mesma para o resto (arquivo de trava, credencial do cofre).
 */
const FILA_UNICA = "*"
const filaDa = def => (process.env.CENTRAL_COLETA_SERIAL === "1" ? FILA_UNICA : def.trava)
const ocupado = def => [...execucoes.entries()].some(([k, e]) => e.estado === "rodando" && filaDa(definicao(k) ?? {}) === filaDa(def))

export function estado() {
  // pedido da ponte (nuvem): o mais recente de cada tarefa vale no lugar da execução local
  const daPonte = ponte?.estadosDasTarefas() ?? {}
  const chaves = new Set([...FONTES, ...execucoes.keys(), ...Object.keys(daPonte).filter(k => definicao(k))])
  return Object.fromEntries([...chaves].map(k => {
    const def = definicao(k)
    const e = execucoes.get(k)
    const posicao = fila(filaDa(def)).indexOf(k) + 1
    // o pedido da ponte vale só se for mais novo que a execução daqui (fonte que saiu da ponte, como o Rainbow,
    // ficava presa no erro antigo do pedido mesmo depois de rodar certo na nuvem)
    const ponteMaisNova = daPonte[k] && (!e || (e.estado !== "rodando" && e.estado !== "fila" && String(daPonte[k].inicio ?? "") >= String(e.inicio ?? "")))
    if (ponteMaisNova) {
      return [k, { rotulo: def.rotulo, trava: def.trava, ...daPonte[k], ...(duracoes.has(k) ? { ultimaDuracaoMs: duracoes.get(k) } : {}) }]
    }
    return [k, {
      rotulo: def.rotulo, trava: def.trava,
      ...(e ? { estado: e.estado, inicio: e.inicio, fim: e.fim, codigo: e.codigo, log: e.log.slice(-4000), progresso: e.progresso, alertas: e.alertas, novaTentativaEm: e.novaTentativaEm, ...(e.motivo ? { motivo: e.motivo } : {}) } : { estado: "parado" }),
      ...(posicao ? { posicao } : {}),
      ...(duracoes.has(k) ? { ultimaDuracaoMs: duracoes.get(k) } : {}),
    }]
  }))
}

// rodada do "tudo": quando a última fonte termina, os alertas vão juntos para o rotina.json
let rodada = null

/**
 * semPonte (rodada da agenda da nuvem): as fontes do PC nem viram pedido nem rodam aqui. Decisão do usuário
 * (30/11/2026): o PC só coleta quando ele clica no site.
 */
export function iniciar(tarefa, { semPonte = false } = {}) {
  if (tarefa === "tudo" || tarefa === "rapido" || tarefa === "web" || tarefa === "sap-rodada") {
    // fora do Windows, sem SAP e Outlook; com CENTRAL_COLETA_SERIAL=1 todas entram na mesma fila (uma por vez).
    // Com a ponte (nuvem): as fontes do PC que a rodada teria no Windows viram pedido; as outras rodam aqui
    const doPc = ponte ? fontesDaRodada(tarefa, "win32").filter(f => ponte.desviar(f)) : []
    const fontes = fontesDaRodada(tarefa).filter(f => !doPc.includes(f))
    if (!semPonte) {
      for (const f of doPc) {
        // fila da ponte cheia: a fonte fica de fora desta rodada, o resto segue
        try { ponte.enfileirar(f, definicao(f).rotulo) } catch (e) { logar("aviso", "coleta", `${f} não foi para o PC: ${e.message}`) }
      }
    }
    rodada = fontes.length ? { fontes: new Set(fontes), lista: fontes, inicio: new Date().toISOString() } : null
    fontes.forEach(f => iniciar(f))
    return estado()
  }
  const def = definicao(tarefa)
  if (!def) throw new Error(`Tarefa desconhecida: ${tarefa}`)
  if (ponte?.desviar(tarefa)) {
    ponte.enfileirar(tarefa, def.rotulo)
    return estado()[tarefa]
  }
  const atual = execucoes.get(tarefa)
  if (atual?.estado === "rodando" || atual?.estado === "fila") return estado()[tarefa]
  if (ocupado(def)) {
    execucoes.set(tarefa, { estado: "fila", inicio: new Date().toISOString(), fim: null, log: "", codigo: null, alertas: [] })
    fila(filaDa(def)).push(tarefa)
    return estado()[tarefa]
  }
  executar(tarefa, def)
  return estado()[tarefa]
}

/** Tira da fila uma tarefa que ainda não começou; devolve false se não estava lá. */
export function tirarDaFila(tarefa) {
  const def = definicao(tarefa)
  const f = def ? fila(filaDa(def)) : []
  const i = f.indexOf(tarefa)
  if (i < 0) return false
  f.splice(i, 1)
  execucoes.delete(tarefa)
  return true
}

/**
 * Interrompe a pedido do usuário (clicou sem querer, ou não quer esperar): encerra a árvore de
 * processos do coletor (cscript do SAP, Chrome do Zeev). O snapshot anterior fica (gravar é o
 * último passo) e não há nova tentativa. "tudo" esvazia as filas e para todas as que rodam.
 * Devolve false se não havia nada rodando nem na fila.
 */
export async function interromper(tarefa) {
  if (tarefa === "tudo") {
    const naFila = [...filas.values()].flat()
    naFila.forEach(tirarDaFila)
    const rodando = [...execucoes.values()].filter(e => e.estado === "rodando")
    rodada = null
    // pedidos que o PC ainda não pegou também saem (o que já está no PC termina lá)
    const pedidosTirados = ponte?.cancelar("tudo") ?? false
    await Promise.all(rodando.map(e => e.interromper?.()))
    return naFila.length + rodando.length > 0 || pedidosTirados
  }
  if (ponte?.cancelar(tarefa)) return true
  if (tirarDaFila(tarefa)) return true
  const e = execucoes.get(tarefa)
  if (e?.estado !== "rodando" || !e.interromper) return false
  await e.interromper()
  return true
}

function seguirFila(trava) {
  const prox = fila(trava).shift()
  if (prox) executar(prox, definicao(prox))
}

/** Linhas do rotina.json de uma tarefa (o rótulo na frente de cada alerta); [] se ela não rodou aqui. */
export function alertasDaExecucao(f) {
  const e = execucoes.get(f)
  const def = definicao(f)
  if (!e || !def) return []
  return [...(e.estado === "erro" ? [`${def.rotulo}: a coleta falhou (veja o log em Configurar)`] : []),
    ...(e.estado === "interrompido" ? [`${def.rotulo}: coleta interrompida por você; ficou o dado anterior`] : []),
    ...(e.estado === "pulado" ? [`${def.rotulo}: pulada neste PC (${e.motivo ?? "sem pré-requisito"})`] : []),
    ...e.alertas.map(a => `${def.rotulo}: ${a}`)]
}

function fecharRodada(tarefa) {
  if (!rodada?.fontes.has(tarefa)) {
    // coleta avulsa de uma fonte (30/11/2026): troca só os avisos dela; antes os da última rodada ficavam
    // na tela "Não verificado" mesmo depois de a fonte rodar certo sozinha
    if (FONTES.includes(tarefa)) gravarAlertasRotina({ [tarefa]: alertasDaExecucao(tarefa) })
    return
  }
  rodada.fontes.delete(tarefa)
  if (rodada.fontes.size) return
  // por fonte (revisão 29/11/2026): o gravar-snapshot troca só as fontes desta rodada no rotina.json
  const porFonte = Object.fromEntries(rodada.lista.map(f => [f, alertasDaExecucao(f)]))
  rodada = null
  gravarAlertasRotina(porFonte)
}

function gravarAlertasRotina(porFonte) {
  try {
    const arq = path.join(TMP, "rotina.json")
    fs.writeFileSync(arq, JSON.stringify({ porFonte }, null, 1), "utf8")
    spawn(process.execPath, [script("gravar-snapshot.mjs"), "rotina", arq], { cwd: path.resolve(import.meta.dirname, ".."), windowsHide: true, stdio: "ignore" })
      .on("error", () => {}) // sem tratador, um erro ao iniciar derrubaria o servidor
  } catch { /* alertas são só aviso */ }
}

/**
 * A falha é de login (sessão vencida, senha recusada)? Aí tentar de novo sozinho não adianta. Antes bastava a
 * palavra "login" no fim do log, e toda coleta do SAP termina com "login e SAP Logon abertos pela coleta foram
 * fechados": o SAP que travou em 02/12/2026 nunca ganhou a nova tentativa. Exportado para teste.
 */
export function faltaLogin(log) {
  return /sem login|sess[aã]o[^\n]{0,60}vencida|sem a senha|senha[^\n]{0,60}(recusad|incorret|errad|inv[aá]lid|vencid|expirad)|login[^\n]{0,30}(falhou|recusad|inv[aá]lid|n[aã]o conclu)|logon duplicado|faltam SAP_|fa[cç]a (o )?login|entre na \S+ primeiro/i.test(String(log ?? ""))
}

function executar(tarefa, def) {
  fs.mkdirSync(TMP, { recursive: true })
  const e = { estado: "rodando", inicio: new Date().toISOString(), fim: null, log: "", codigo: null, alertas: [] }
  try { fs.mkdirSync(DIR_LOGS, { recursive: true }); e.arquivoLog = path.join(DIR_LOGS, `coleta-${tarefa.replace(/[^\w-]/g, "_")}-${e.inicio.replace(/[-:.]/g, "").slice(0, 15)}.log`) } catch { /* sem arquivo, fica a memória */ }
  execucoes.set(tarefa, e)
  let filhoAtual = null
  let relogio = null
  // fora do Windows: pico de memória do contêiner durante esta coleta, no log (servidor cobrado por memória)
  const pararMedicao = process.platform === "win32" ? () => {}
    : iniciarMedicao(tarefa, { rodando: () => [...execucoes.values()].filter(x => x.estado === "rodando").length })
  const terminar = final => {
    if (e.estado !== "rodando") return
    clearTimeout(relogio)
    pararMedicao()
    soltarTrava(def.trava)
    if (e.resto) { lerLinhas(e.resto, e); e.resto = "" }
    // depois do resto do log: o aviso de memória fica por último e vira o motivo da falha (só fora do Windows)
    const semMemoria = final === "erro" && process.platform !== "win32" ? alertaDeMemoria(e.log.slice(-3000)) : ""
    if (semMemoria && !e.alertas.includes(semMemoria)) e.alertas.push(semMemoria)
    e.estado = final
    e.fim = new Date().toISOString()
    if (final === "ok") {
      guardarDuracao(tarefa, Date.parse(e.fim) - Date.parse(e.inicio))
      // erro de quem ouve não pode derrubar o servidor nem a rodada
      for (const fn of aoTerminarOk) Promise.resolve().then(() => fn(tarefa)).catch(err => logar("erro", "coleta", `depois de ${tarefa}: ${err.message}`))
    }
    else if (final === "interrompido") logar("aviso", "coleta", `${tarefa} interrompida pelo usuário`, { arquivoLog: e.arquivoLog })
    else if (final === "pulado") logar("aviso", "coleta", `${tarefa} pulada: ${e.motivo ?? ""}`)
    else logar("erro", "coleta", `${tarefa} falhou`, { codigo: e.codigo, alertas: e.alertas.slice(0, 5), fim: e.log.slice(-600), arquivoLog: e.arquivoLog })
    registrarExecucao({ tarefa, inicio: e.inicio, fim: e.fim, estado: final, codigo: e.codigo, alertas: e.alertas, etapas: e.etapas, arquivoLog: e.arquivoLog })
    // toda fonte que falha fica vermelha (29/11/2026): antes só Zeev e Rainbow gravavam a falha; as outras
    // ficavam com o "ok" da última coleta boa. Vai para o falha.json da fonte; o ultimo.json não é tocado.
    const falhaDaColeta = e.passoSnapshot === undefined || e.passoSnapshot < 0 || (e.passo ?? 0) <= e.passoSnapshot
    if (final === "erro" && FONTES.includes(tarefa) && falhaDaColeta) {
      const motivo = (e.alertas.at(-1) ?? "a coleta falhou").slice(0, 120)
      spawn(process.execPath, [script("gravar-snapshot.mjs"), tarefa, "--erro", motivo], { cwd: path.resolve(import.meta.dirname, ".."), windowsHide: true, stdio: "ignore" })
        .on("error", () => {}) // sem tratador, um erro ao iniciar derrubaria o servidor
    }
    // falha que não é de login (memória, rede, tela lenta): uma nova tentativa sozinha daqui a 10 min;
    // a coleta continua de onde parou (as gravações parciais ficam)
    if (final === "erro" && !e.retentativa && !faltaLogin(e.log.slice(-1500)) && FONTES.includes(tarefa)) {
      e.novaTentativaEm = new Date(Date.now() + RETENTATIVA_MS).toISOString()
      setTimeout(() => {
        if (execucoes.get(tarefa) !== e) return
        iniciar(tarefa)
        const n = execucoes.get(tarefa)
        if (n) n.retentativa = true
      }, RETENTATIVA_MS).unref?.()
    }
    seguirFila(filaDa(def))
    fecharRodada(tarefa)
    const info = { estado: final, alertas: [...e.alertas], ...(e.motivo ? { motivo: e.motivo } : {}) }
    for (const fn of aoTerminar) Promise.resolve().then(() => fn(tarefa, info)).catch(err => logar("erro", "coleta", `depois de ${tarefa}: ${err.message}`))
  }
  // parada pedida na tela: marca antes de matar, para o "close" do filho não virar "erro"
  e.interromper = async () => {
    if (e.estado !== "rodando") return
    e.interrompida = true
    anexar(e, "\nInterrompida por você na Central; ficou o dado anterior.\n")
    if (filhoAtual?.pid) await matarArvore(filhoAtual.pid)
    terminar("interrompido")
  }
  // fora do Windows os passos de pasta do OneDrive não rodam
  const passos = passosNaPlataforma(def.passos())
  let env = process.env
  // passo do gravar-snapshot: falha depois dele (rotinas de pasta) não é falha da coleta (revisão 29/11/2026)
  e.passoSnapshot = passos.findIndex(p => p.args.some(a => /gravar-snapshot\.mjs$/.test(String(a))))
  const proximo = i => {
    if (e.interrompida) return terminar("interrompido")
    if (i >= passos.length) return terminar("ok")
    e.passo = i
    const p = passos[i]
    anexar(e, `\n> ${path.basename(p.args[0] ?? p.cmd)} ${p.args.slice(1).map(a => path.basename(String(a))).join(" ").slice(0, 200)}\n`)
    const filho = spawn(p.cmd, p.args, { cwd: path.resolve(import.meta.dirname, ".."), env, ...opcoesDoFilho() })
    filhoAtual = filho
    // fora do Windows grava também o início do processo: o limparOrfaos só mata se for o mesmo processo
    if (filho.pid) gravarTrava(def.trava, { pid: filho.pid, tarefa, inicio: e.inicio, ...(process.platform === "win32" ? {} : { inicioProc: inicioDoProcesso(filho.pid) }) })
    filho.stdout.on("data", d => anexar(e, d.toString()))
    filho.stderr.on("data", d => anexar(e, d.toString()))
    filho.on("error", err => {
      anexar(e, `\nFalhou ao iniciar: ${err.message}\n`)
      terminar("erro")
    })
    filho.on("close", codigo => {
      if (e.estado !== "rodando") return
      if (e.interrompida) return terminar("interrompido")
      e.codigo = codigo
      if (codigo !== 0) return terminar("erro")
      proximo(i + 1)
    })
  }
  // tempo máximo da tarefa inteira: passou, encerra a árvore de processos e marca erro
  // o Status Engenharia relê centenas de históricos (0,6/s) e passa dos 30 min com o GreenDocs lento
  const tempoMax = def.tempoMaxMin ? def.tempoMaxMin * 60000 : TEMPO_MAX_MS
  relogio = setTimeout(async () => {
    if (e.estado !== "rodando") return
    const min = Math.round(tempoMax / 60000 * 100) / 100
    anexar(e, `\nALERTA: passou de ${min} min sem terminar; encerrada pela Central\n`)
    logar("aviso", "coleta", `${tarefa} passou de ${min} min e foi encerrada`, { pid: filhoAtual?.pid })
    if (filhoAtual?.pid) await matarArvore(filhoAtual.pid)
    terminar("erro")
  }, tempoMax)
  relogio.unref?.()
  // credencial do sistema (cofre do Windows) entra só no ambiente dos coletores dele
  cofre.ambiente(def.trava).then(extra => {
    env = ambienteDoColetor(process.env, extra)
    // sem o pré-requisito neste PC a coleta nem começa: alerta claro, snapshot anterior fica, sem nova tentativa
    // (antes falhava em segundos a cada rodada e tentava de novo 10 min depois)
    const motivo = process.env.CENTRAL_FORCAR_COLETORES ? "" : semPreRequisito(tarefa, env) // CENTRAL_FORCAR_COLETORES=1: roda mesmo assim
    // "pulado", não "ok" (29/11/2026): o SAP pulado no PC sem SAP GUI aparecia como coletado
    if (motivo) { anexar(e, `\nALERTA: ${motivo}\n`); e.motivo = motivo; return terminar("pulado") }
    proximo(0)
  }, err => {
    anexar(e, `\nCredencial: ${err.message}\nALERTA: ${err.message}\n`)
    terminar("erro")
  })
}
