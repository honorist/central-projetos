// Servidor local da Central de Projetos: API de arquivos JSON + front compilado.
// Escuta só em 127.0.0.1, ninguém de fora da máquina enxerga.

import "./threadpool.mjs"
// antes de todos os outros módulos: sem config/central.json válida, mensagem clara e código 1
import "./config-subida.mjs"
import http from "node:http"
import fs from "node:fs/promises"
import { createReadStream } from "node:fs"
import { pipeline } from "node:stream/promises"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { comLimite, criarArmazem, ErroConflito, ErroValidacao } from "./armazem.mjs"
import { alertasDaExecucao, avisoPlataforma, iniciar as iniciarTarefa, limparOrfaos, quandoFonteTerminarOk, quandoTarefaTerminar, rodadaSoDoPc, usarPonte } from "./atualizacao.mjs"
import { iniciarAgenda, lerHorarios } from "./agenda.mjs"
import { sincronizarEquipesGd } from "./equipe-greendocs.mjs"
import { projetoAtivo as projetoAtivoGd } from "./projetos-ativos.mjs"
import { criarAuditoria } from "./auditoria.mjs"
import { iniciarOutlookAuto } from "./outlook-auto.mjs"
import { criarResumoFast } from "./resumo-fast.mjs"
import { criarAtas } from "./atas.mjs"
import { ia, perguntarTarefa } from "./ia-padrao.mjs"
import { criarPadroesCompra, criarZeevCompra } from "./zeev-compra.mjs"
import { criarRotasZeevCompra } from "./rotas/zeev-compra.mjs"
import { criarRotasMateriais } from "./rotas/materiais.mjs"
import { criarMateriais } from "./materiais.mjs"
import { rascunhoNovo } from "../scripts/outlook-coletar.mjs"
import { atenderAcaoZeevCompra, criarZeevCompraPelaPonte } from "./zeev-compra-nuvem.mjs"
import { criarDesenhosGreendocs } from "./greendocs-desenhos.mjs"
import { atenderAcaoGreendocs, criarDesenhosPelaPonte } from "./greendocs-nuvem.mjs"
import { lerDivisoes } from "./divisoes.mjs"
import { paginaGeral, paginaOrganograma, paraOrganograma } from "./organograma-projeto.mjs"
import { criarFotos } from "./reports-fotos.mjs"
import { backupSemanal, criarCofre } from "./cofre.mjs"
import { criarPcs } from "./pcs.mjs"
import { criarAnexosApp, criarAnexosFel, criarAnexosOrientacao } from "./anexos-fel.mjs"
import { criarRotasOrientacoes } from "./rotas/orientacoes.mjs"
import { criarLimite, PAGINAS } from "./orientacoes.mjs"
import { atenderAcaoZeevVisita, criarZeevVisita, criarZeevVisitaPelaPonte } from "./zeev-visita.mjs"
import { criarQuadros } from "./quadros.mjs"
import { criarDemandas } from "./demandas.mjs"
import { atenderAcaoDemandas, criarDemandasPelaPonte } from "./demandas-nuvem.mjs"
import { logar, podarLogs, vigiarProcesso } from "./log.mjs"
import { ErroPedido, TIPOS, responder } from "./rotas/http.mjs"
import { criarRotasSistema } from "./rotas/sistema.mjs"
import { criarRotasIntegracoes } from "./rotas/integracoes.mjs"
import { criarRotasProjetosArquivos } from "./rotas/projetos-arquivos.mjs"
import { criarRotasReportsApps } from "./rotas/reports-apps.mjs"
import { criarRotasColecoes } from "./rotas/colecoes.mjs"
import { criarVigiaSessoes } from "./sessoes.mjs"
import { criarAcesso, ErroAcesso, pastaLocal, segredosLocais } from "./acesso.mjs"
import { comUsuario } from "./acesso-contexto.mjs"
import { escritaPermitida, SO_LEITURA } from "./permissoes.mjs"
import { criarRotasAcesso, lerCookieSessao, pedidoLocal, ROTAS_PUBLICAS, tokenConfere } from "./rotas/acesso.mjs"
import { FONTES_PONTE, criarPonte } from "./ponte.mjs"
import { criarPontePc } from "./ponte-pc.mjs"
import { abrirSap, atenderAcaoSap } from "./sap-abrir.mjs"
import { criarRotasPonte, ROTAS_PONTE_CHAVE } from "./rotas/ponte.mjs"
import { arquivoMarca, configPublica, obterConfig, primeiroNome } from "./config.mjs"
import { ehLoopback, enderecoDeEscuta, hostsAceitos, lerHosts, origemPermitida, origensAceitas } from "./origem.mjs"

// quedas (exceção não tratada, promessa rejeitada) vão para o log persistente antes de cair
vigiarProcesso("servidor")

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const RAIZ_APP = path.resolve(AQUI, "..")
const DADOS = process.env.CENTRAL_DADOS ?? path.join(RAIZ_APP, "dados")
// CENTRAL_DIST: pasta compilada em outro lugar (testes; ou fora do OneDrive)
const DIST = process.env.CENTRAL_DIST ?? path.join(RAIZ_APP, "dist")
// app Gestão FEL dos estudos, servido em /fel/; o fonte fica em outro projeto (gestaoFel.fonte da configuração)
// e o build dele grava aqui (npm run build:central)
const DIST_FEL = process.env.CENTRAL_FEL_DIST ?? path.join(RAIZ_APP, "dist-fel")
const PORTA = Number(process.env.PORT ?? 4310)

const armazem = criarArmazem(DADOS, { vigiar: true })
const fotosReport = criarFotos(DADOS)
const cofre = criarCofre()
const auditoria = criarAuditoria(DADOS)
const auditar = (acao, detalhe) => auditoria.registrar(acao, detalhe).catch(e => logar("aviso", "auditoria", `não registrou ${acao}: ${e.message}`))
// login (29/11/2026): segredo da sessão e token interno da coleta agendada ficam fora do OneDrive, lidos uma vez
const { segredo: SEGREDO_SESSAO, tokenInterno: TOKEN_INTERNO } = segredosLocais()
const acesso = criarAcesso({ dados: DADOS, segredo: SEGREDO_SESSAO })
// organograma pelo GreenDocs (29/11/2026): depois de cada rodada boa do GreenDocs, quem está com documento do
// projeto ou já mexeu entra na equipe, marcado "via GreenDocs" (nunca tira ninguém)
quandoFonteTerminarOk(async tarefa => {
  if (tarefa !== "greendocs") return
  const snap = await armazem.snapshot("greendocs", "ultimo")
  if (!snap?.itens) return
  const r = await sincronizarEquipesGd(armazem, snap, { ativo: projetoAtivoGd, auditar })
  logar("info", "equipe-greendocs", `${r.entraram} pessoa(s) entraram em ${r.projetos} organograma(s), ${r.criadas} criada(s) no cadastro${r.duvida.length ? `; em dúvida: ${r.duvida.join(", ")}` : ""}`)
})
const resumosFast = criarResumoFast(DADOS, armazem)
const atas = criarAtas({ armazem, auditar })
const pcs = criarPcs({ dados: DADOS, historicoExecucoes: (await import("./atualizacao.mjs")).historicoExecucoes })
// aviso de sessão caída do Zeev, de hora em hora; só confere, nunca loga (29/11/2026)
const DIR_ZEEV = process.env.ZEEV_MCP_DIR ?? obterConfig().mcps.zeev
const sessoes = criarVigiaSessoes({ verificadores: { Zeev: async () => (await import(pathToFileURL(path.join(DIR_ZEEV, "http.mjs")).href)).verificarSessao() } })
const anexosFel = criarAnexosFel(DADOS)
const anexosApp = criarAnexosApp(DADOS)
const quadros = criarQuadros(DADOS)
const demandasLocal = criarDemandas({ dados: DADOS, perguntar: pedido => perguntarTarefa("demandas", pedido, 300000) })
// Nova compra no Zeev (03/12/2026): os textos só pelo Groq (pedido do usuário: "independente do Claude");
// sem a chave, a compra sai com o texto modelo
const padroesCompra = criarPadroesCompra({ dados: DADOS })
const zeevCompraLocal = criarZeevCompra({
  perguntar: pedido => perguntarTarefa("zeev-compra", pedido, 60000),
  padroes: padroesCompra,
  consultor: primeiroNome(obterConfig().pessoas.eu),
})

/** Módulo do GreenDocs logado com a senha do cofre (login uma vez; novo=true força login de novo). */
async function entrarGreendocs(novo = false) {
  const gd = await import("../scripts/greendocs-projetos.mjs")
  const env = await cofre.ambiente("greendocs")
  const cred = env.GD_EMAIL ? { email: env.GD_EMAIL, senha: env.GD_PASSWORD } : undefined
  if (novo || !gd.logado()) await gd.login(1, cred)
  return gd
}

/** Arquivo de um documento do GreenDocs, com a senha do cofre (login uma vez, relogin se cair). */
async function arquivoGreendocs(docId) {
  try {
    return await (await entrarGreendocs()).baixarArquivo(docId)
  } catch {
    return (await entrarGreendocs(true)).baixarArquivo(docId)
  }
}

// botão "Trazer do GreenDocs" da aba Arquivos (desenhos e documentos liberados para a 05)
const desenhosGdLocal = criarDesenhosGreendocs({ dados: DADOS, entrar: () => entrarGreendocs() })

// ponte PC e nuvem (30/11/2026). Na nuvem (fora do Windows; CENTRAL_PONTE_NUVEM=1 força, para teste): fila de
// pedidos e recebimento dos snapshots; com a chave gerada, as fontes do PC viram pedido em vez de rodar aqui.
// No PC (Windows): o laço que atende os pedidos, ligado só com a url e a chave da ponte no cofre.
const NUVEM = process.env.CENTRAL_PONTE_NUVEM === "1" || process.platform !== "win32"
// noPc: a tela só oferece o que depende do Windows deste PC (Abrir SAP no menu Link rápido) fora da nuvem
// sapPelaPonte: na nuvem, "Abrir SAP" pede ao PC pela ponte (07/12/2026)
const CONFIG_PUBLICA = { ...configPublica(obterConfig()), noPc: !NUVEM, sapPelaPonte: NUVEM }
// campainha (30/11/2026, decisão do usuário: o PC só coleta quando ele clica no site): a nuvem toca o tópico
// secreto no ntfy (ponte.ntfy da configuração) e o PC, que assina o tópico, vem buscar o pedido
const NTFY = obterConfig().ponte.ntfy
const ponte = NUVEM ? criarPonte({ local: pastaLocal(), dados: DADOS, armazem, ntfy: NTFY }) : null
if (ponte) usarPonte(ponte)
// sistema de demandas: na nuvem vai pela ponte (o MCP e a sessão da Cloudflare só existem no PC, 02/12/2026)
const demandas = ponte ? criarDemandasPelaPonte({ ponte, local: demandasLocal }) : demandasLocal
// "Trazer do GreenDocs": na nuvem o PC baixa para a pasta do OneDrive dele (02/12/2026)
const desenhosGd = ponte ? criarDesenhosPelaPonte({ ponte }) : desenhosGdLocal
// Nova compra no Zeev: na nuvem validar e preencher vão pela ponte (o MCP e o Chrome só existem no PC)
const zeevCompra = ponte ? criarZeevCompraPelaPonte({ ponte, local: zeevCompraLocal }) : zeevCompraLocal
const acaoZeevCompra = atenderAcaoZeevCompra({ zeevCompra: zeevCompraLocal })
// pedido de visita no Zeev (Orientações, 07/12/2026): mesmo caminho da compra, processo Acesso Visitantes
const zeevVisitaLocal = criarZeevVisita()
const zeevVisita = ponte ? criarZeevVisitaPelaPonte({ ponte }) : zeevVisitaLocal
const acaoZeevVisita = atenderAcaoZeevVisita({ zeevVisita: zeevVisitaLocal })
const acaoDemandas = atenderAcaoDemandas({ demandas: demandasLocal, ambiente: () => cofre.ambiente("demandas") })
// depois de baixar, a lista das pastas vai de novo para a nuvem (os arquivos novos aparecem na aba Arquivos)
// termo e arquivo: o que a rota /api/greendocs/* faz aqui (com um novo login se a sessão caiu), pedido pela nuvem
const termoGreendocs = async texto => {
  try { return await (await entrarGreendocs()).documentosPorNumero(texto) } catch { return (await entrarGreendocs(true)).documentosPorNumero(texto) }
}
const acaoGreendocs = atenderAcaoGreendocs({ desenhosGd: desenhosGdLocal, aoBaixar: () => { try { iniciarTarefa("arquivos") } catch { /* já rodando */ } }, termo: termoGreendocs, arquivo: arquivoGreendocs })
// Abrir SAP logado pedido pela nuvem (Link rápido, 07/12/2026): o PC abre e loga com a senha do cofre
const acaoSap = atenderAcaoSap({ abrir: () => abrirSap({ ambiente: () => cofre.ambiente("sap") }) })
const pontePc = NUVEM ? null : criarPontePc({
  ntfy: NTFY,
  credenciais: () => cofre.ambiente("ponte"),
  iniciar: iniciarTarefa,
  // direto do disco: o gravar-snapshot acabou de gravar em outro processo
  lerSnapshot: async fonte => { try { return JSON.parse((await fs.readFile(path.join(DADOS, "integracoes", fonte, "ultimo.json"), "utf8")).replace(/^﻿/, "")) } catch { return null } },
  alertasDe: alertasDaExecucao,
  // ações que a nuvem pede com dados (criar, abrir e editar demanda), feitas aqui com a senha do cofre deste PC
  acoes: (tarefa, carga, extra) => (tarefa === "sap:abrir" ? acaoSap : tarefa.startsWith("greendocs:") ? acaoGreendocs : tarefa.startsWith("zeev:visita-") ? acaoZeevVisita : tarefa.startsWith("zeev:") ? acaoZeevCompra : acaoDemandas)(tarefa, carga, extra),
})
if (pontePc) quandoTarefaTerminar((tarefa, info) => pontePc.aoTerminar(tarefa, info))
// com a chave da ponte no cofre, a rodada deste PC fica só com o que a ponte manda para a nuvem (o resto a nuvem coleta)
if (pontePc) rodadaSoDoPc(() => (pontePc.estado().configurada ? FONTES_PONTE : null))

const ROTEADORES = [
  // primeiro: /api/acesso nunca pode cair na rota genérica das coleções
  criarRotasAcesso({ acesso, auditar }),
  // páginas de orientação (crachá e visita): /api/publico/ abre sem login e para aqui (nunca cai em outro roteador);
  // anexos das páginas e "Preparar no Zeev" só com sessão
  criarRotasOrientacoes({ armazem, auditar, anexos: criarAnexosOrientacao(DADOS), limite: criarLimite(), atrasDeProxy: !ehLoopback(enderecoDeEscuta()), zeevVisita }),
  criarRotasPonte({ ponte, pontePc, auditar }),
  // nomes e endereços que a tela mostra (config/central.json lida na subida), só com sessão
  async (req, res, _url, { a }) => {
    if (a !== "config" || req.method !== "GET") return false
    responder(res, 200, CONFIG_PUBLICA)
    return true
  },
  // gravou ou apagou a url e a chave da ponte (PC): o laço lê o cofre de novo
  criarRotasSistema({ DADOS, PORTA, armazem, auditoria, auditar, cofre, pcs, sessoes, nuvem: NUVEM, ponte, aoMudarCredencial: id => { if (pontePc && (id === "ponte" || id === null)) pontePc.recarregar().catch(() => {}) } }),
  criarRotasZeevCompra({ zeevCompra, padroes: padroesCompra, armazem, auditar }),
  criarRotasMateriais({ materiais: criarMateriais({ dados: DADOS }), armazem, auditar, rascunho: rascunhoNovo }),
  criarRotasIntegracoes({ DADOS, auditar, cofre, entrarGreendocs, arquivoGreendocs, resumosFast, demandas }),
  criarRotasProjetosArquivos({ DADOS, armazem, auditar, desenhosGd, quadros }),
  criarRotasReportsApps({ armazem, auditar, atas, fotosReport, anexosFel, anexosApp }),
  criarRotasColecoes({ armazem, auditar }),
]

async function api(req, res, url) {
  const [, , a, b, c, d] = url.pathname.split("/").map(decodeURIComponent)
  for (const rotear of ROTEADORES) {
    if (await rotear(req, res, url, { a, b, c, d })) return
  }
}

// Os arquivos de dist ficam em memória: todos são lidos na subida (aquecerDist) e o que faltar entra na
// primeira leitura. Os assets têm hash no nome e nunca mudam; o index.html é relido quando a data do
// arquivo muda, e se o disco demorar mais que o teto do armazém (OneDrive ocupado), vai a última cópia
// boa. Em 23/10/2026 o disco travou por minutos e a tela não conseguia nem baixar o chunk de uma aba;
// em 25/10/2026 o primeiro acesso a cada chunk e imagem depois do reinício levava 6 a 9 s.
// CENTRAL_DIST_MEMORIA=0: sem aquecerDist e sem guardar os assets (só o index.html); veja estatico().
const DIST_EM_MEMORIA = process.env.CENTRAL_DIST_MEMORIA !== "0"
const cacheDist = new Map()
async function lerDist(arquivo) {
  const guardado = cacheDist.get(arquivo)
  const html = arquivo.endsWith(".html")
  if (guardado && !html) return guardado.conteudo
  if (guardado) {
    const st = await comLimite(fs.stat(arquivo).catch(() => null), "lento")
    if (st === "lento" || !st || st.mtimeMs === guardado.mtimeMs) return guardado.conteudo
  }
  const conteudo = await fs.readFile(arquivo)
  const st = await fs.stat(arquivo).catch(() => null)
  cacheDist.set(arquivo, { conteudo, mtimeMs: st?.mtimeMs ?? 0 })
  return conteudo
}

/** Lê o dist inteiro para a memória, um arquivo por vez: primeiro o index.html e o que ele referencia (o que a tela pede ao abrir), depois o resto. */
async function aquecerDist() {
  const t0 = Date.now()
  let n = 0
  let bytes = 0
  const ler = async arq => { try { const c = await lerDist(arq); n++; bytes += c.length } catch { /* não existe (dist sem compilar) */ } }
  const indice = path.join(DIST, "index.html")
  await ler(indice)
  const html = cacheDist.get(indice)?.conteudo.toString("utf8") ?? ""
  for (const m of html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)) await ler(path.join(DIST, m[1]))
  const varrer = async dir => {
    for (const d of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(dir, d.name)
      if (d.isDirectory()) await varrer(p)
      else if (!cacheDist.has(p)) await ler(p)
    }
  }
  await varrer(DIST)
  return { n, bytes, ms: Date.now() - t0 }
}

/** Arquivo do front compilado; `raiz` e `prefixo` servem outro app no mesmo servidor (Gestão FEL em /fel). */
async function estatico(res, url, raiz = DIST, prefixo = "") {
  let rel = decodeURIComponent(url.pathname).slice(prefixo.length) || "/"
  if (rel === "/") rel = "/index.html"
  let arquivo = path.join(raiz, path.normalize(rel))
  if (!arquivo.startsWith(raiz + path.sep)) return responder(res, 403, { erro: "Proibido" })
  // CENTRAL_DIST_MEMORIA=0 (servidor cobrado por memória, disco local): só o index.html fica em memória;
  // o resto sai do disco a cada pedido, com os mesmos cabeçalhos
  if (!DIST_EM_MEMORIA && path.extname(arquivo) !== ".html") {
    const st = await fs.stat(arquivo).catch(() => null)
    if (st?.isFile()) {
      res.writeHead(200, { "Content-Type": TIPOS[path.extname(arquivo)] ?? "application/octet-stream", "Content-Length": st.size, "Cache-Control": "public, max-age=31536000, immutable" })
      // erro no meio da leitura: a resposta já começou, só fecha a conexão
      return pipeline(createReadStream(arquivo), res).catch(() => res.destroy())
    }
  }
  let conteudo
  try {
    conteudo = await lerDist(arquivo)
  } catch {
    // asset com hash que não existe mais (build novo): 404 claro, para o front recarregar em vez de receber HTML
    if (rel.startsWith("/assets/")) return responder(res, 404, { erro: "Arquivo não existe mais; a Central foi recompilada" })
    // Rotas do front (SPA) caem no index.html do app servido
    arquivo = path.join(raiz, "index.html")
    try {
      conteudo = await lerDist(arquivo)
    } catch {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" })
      return res.end("Front não compilado. Rode: npm run build")
    }
  }
  // index.html sem cache: depois de cada build o navegador pega a tela nova no F5
  // (os arquivos de assets têm hash no nome e podem ficar em cache)
  const html = path.extname(arquivo) === ".html"
  res.writeHead(200, { "Content-Type": TIPOS[path.extname(arquivo)] ?? "application/octet-stream", "Cache-Control": html ? "no-cache" : "public, max-age=31536000, immutable" })
  res.end(conteudo)
}

// No PC o servidor só escuta em 127.0.0.1, mas qualquer site aberto no navegador consegue mandar um POST
// "simples" para ele (e, com DNS rebinding, até ler a resposta). Por isso: o Host e o Origin têm de
// ser locais (ou o domínio do servidor em CENTRAL_HOSTS), e toda rota que altera algo exige Content-Type
// JSON e o cabeçalho X-Central (um site de fora não consegue mandar nenhum dos dois sem preflight, que o
// navegador bloqueia). Veja server/origem.mjs.
const HOSTS_ACEITOS = hostsAceitos()
// escutando fora do loopback (servidor), o Origin só vale do domínio público de CENTRAL_HOSTS
const ORIGENS_ACEITAS = origensAceitas()
const origemLocal = (req, url) => origemPermitida(req, url, HOSTS_ACEITOS, ORIGENS_ACEITAS)
const caminhoDecodificavel = caminho => { try { decodeURIComponent(caminho); return true } catch { return false } }
const pedidoDaCentral = req => /^application\/json/i.test(req.headers["content-type"] ?? "") && req.headers["x-central"] === "1"

// páginas fora da API que também pedem sessão (o resto do front abre sem, para a tela de login aparecer)
const PAGINA_PROTEGIDA = /^\/(organograma|fel|fel-anexos|marca)(\/|$)/

/**
 * Quem está pedindo: { email: "sistema" } para o token interno vindo do próprio PC, o usuário da sessão do
 * cookie, ou null. Um arquivo de usuários ilegível lança erro (vira 500, nunca "sem login").
 */
function quemPede(req) {
  const interno = req.headers["x-central-interno"]
  if (interno !== undefined && pedidoLocal(req) && tokenConfere(interno, TOKEN_INTERNO)) return { email: "sistema" }
  const token = lerCookieSessao(req)
  return token ? acesso.usuarioDaSessao(token) : null
}

/**
 * Portão do login: devolve o usuário para seguir, ou já respondeu (401, 302, 403) e devolve false.
 * Devolve null quando a rota é pública (segue sem usuário).
 */
function portao(req, res, url) {
  const api = url.pathname.startsWith("/api/")
  const [, , a, b] = url.pathname.split("/")
  const rotaAcesso = api && a === "acesso"
  if (rotaAcesso && ROTAS_PUBLICAS.has(b)) return null
  // rotas da ponte que respondem pela chave (a rota confere): a sessão nunca vale nelas
  if (api && a === "ponte" && ROTAS_PONTE_CHAVE.has(b)) return null
  // páginas de orientação para terceiros (07/12/2026): só o que criarRotasOrientacoes responde sob /api/publico/
  if (api && a === "publico") return null
  if (!api && !PAGINA_PROTEGIDA.test(url.pathname)) return null
  const usuario = quemPede(req)
  if (!usuario) {
    // os arquivos da marca (logo, ícone) também respondem 401: são imagens, não página para redirecionar
    if (api || url.pathname.startsWith("/marca/")) responder(res, 401, { erro: "Entre com seu usuário", login: true })
    else { res.writeHead(302, { Location: "/", "Cache-Control": "no-store" }); res.end() }
    return false
  }
  if (usuario.trocarSenha && !rotaAcesso) {
    responder(res, 403, { erro: "Troque a senha antes de continuar", trocarSenha: true })
    return false
  }
  return usuario
}

async function tratar(req, res) {
  let url
  // log de requisição: só o que interessa para achar rota lenta ou a que antecedeu uma queda
  // (escritas, erros e o que passou de 2 s); os GETs de 10 em 10 s da tela não entram
  const t0 = Date.now()
  res.on("finish", () => {
    const ms = Date.now() - t0
    if (req.method !== "GET" || res.statusCode >= 400 || ms > 2000) logar(res.statusCode >= 500 ? "erro" : "info", "http", `${req.method} ${url?.pathname ?? req.url} ${res.statusCode} ${ms}ms`)
  })
  // tudo dentro do try: um Host inválido ou um erro depois do cabeçalho enviado não podem derrubar o processo
  try {
    url = new URL(req.url, `http://${req.headers.host ?? "localhost"}`)
    if (!origemLocal(req, url)) return responder(res, 403, { erro: "Origem não permitida" })
    // escape % malformado (ex.: "%E0%A4%A"): 400 já aqui, antes de qualquer rota decodificar o caminho
    if (!caminhoDecodificavel(url.pathname)) return responder(res, 400, { erro: "Endereço inválido" })
    if (url.pathname.startsWith("/api/") && req.method !== "GET" && !pedidoDaCentral(req)) return responder(res, 403, { erro: "Pedido fora da Central (falta Content-Type application/json ou X-Central: 1)" })
    const usuario = portao(req, res, url)
    if (usuario === false) return
    if (usuario === null) return await despachar(req, res, url)
    // o leitor (03/12/2026) só lê: qualquer escrita na API volta 403, menos a própria senha e sair
    if (url.pathname.startsWith("/api/") && !escritaPermitida(usuario, req.method, url.pathname)) return responder(res, 403, { erro: SO_LEITURA, soLeitura: true })
    return await comUsuario(usuario, () => {
      // quem gravou o quê: método e rota, nunca o corpo
      if (req.method !== "GET") auditar("escrita", { metodo: req.method, rota: url.pathname })
      return despachar(req, res, url)
    })
  } catch (e) {
    if (!url) return responder(res, 400, { erro: "Endereço inválido" })
    if (e instanceof ErroAcesso) return responder(res, e.status, { erro: e.message })
    if (e instanceof ErroPedido) {
      // corpo grande demais: responde e fecha a conexão, sem esperar o resto do envio
      if (!res.headersSent) res.setHeader("Connection", "close")
      return responder(res, e.status, { erro: e.message })
    }
    if (e instanceof ErroConflito) return responder(res, 409, { erro: e.message, atual: e.atual })
    if (e instanceof ErroValidacao || e instanceof SyntaxError) return responder(res, 400, { erro: e.message })
    // decodeURIComponent de um pedaço malformado: erro de quem pediu, não do servidor (sem linha de erro no log)
    if (e instanceof URIError) return responder(res, 400, { erro: "Endereço inválido" })
    console.error(e)
    logar("erro", "api", `${req.method} ${url.pathname}: ${e?.message ?? e}`, { pilha: String(e?.stack ?? "").slice(0, 2000) })
    responder(res, 500, { erro: String(e?.message ?? e) })
  }
}

/** O tratamento depois do portão: API, páginas do organograma e da FEL, e o front compilado. */
async function despachar(req, res, url) {
  if (url.pathname.startsWith("/api/")) {
    await api(req, res, url)
  } else if (req.method === "GET" && /^\/marca\/[A-Za-z0-9]+$/.test(url.pathname)) {
    // arquivo da marca pela chave em marca.arquivos (logo, logoBranco, icone), de config/marca, só com sessão
    let arq
    try { arq = arquivoMarca(url.pathname.slice("/marca/".length)) } catch (e) {
      // o detalhe (chave, pasta) fica só no log do servidor
      logar("aviso", "marca", e.message)
      return responder(res, 404, { erro: "Arquivo da marca não configurado" })
    }
    let conteudo
    try { conteudo = await fs.readFile(arq) } catch { return responder(res, 404, { erro: "Arquivo da marca não encontrado" }) }
    res.writeHead(200, { "Content-Type": TIPOS[path.extname(arq).toLowerCase()] ?? "application/octet-stream", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" })
    res.end(conteudo)
  } else if (req.method === "GET" && url.pathname === "/organograma/geral") {
    // o Organograma geral da engenharia (tela Pessoas), só a hierarquia
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
    res.end(paginaGeral())
  } else if (req.method === "GET" && /^\/organograma\/projeto\/[^/]+$/.test(url.pathname)) {
    // o app Organograma com a equipe do projeto (aba Equipe, num iframe)
    const id = decodeURIComponent(url.pathname.split("/").pop())
    const p = await armazem.obter("projetos", id)
    if (!p) return responder(res, 404, { erro: "Projeto não encontrado" })
    const { registros: cadastro } = await armazem.listar("pessoas")
    const { dados, grupos } = paraOrganograma(p, cadastro, lerDivisoes(path.join(DADOS, "divisoes.json")))
    const html = paginaOrganograma({ projetoId: id, dados, grupos })
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
    res.end(html)
  } else if (req.method === "GET" && /^\/fel-anexos\/[^/]+\/[^/]+$/.test(url.pathname)) {
    // anexo da Gestão FEL aberto no navegador (PDF inline; o resto baixa)
    const [, , id, nome] = url.pathname.split("/").map(decodeURIComponent)
    let conteudo
    try { conteudo = await fs.readFile(anexosFel.caminho(id, nome)) } catch { return responder(res, 404, { erro: "Anexo não encontrado" }) }
    const ext = path.extname(nome).toLowerCase()
    res.writeHead(200, {
      "Content-Type": TIPOS[ext] ?? "application/octet-stream",
      "Content-Disposition": `${ext === ".pdf" || ext === ".png" || ext === ".jpg" || ext === ".jpeg" ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(nome)}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    })
    res.end(conteudo)
  } else if (req.method === "GET" && /^\/orientacoes\/[a-z]+\/?$/.test(url.pathname)) {
    // página pública de orientação (crachá ou visita): o bundle próprio dela, nunca o app da Central
    const slug = url.pathname.split("/")[2]
    if (!Object.hasOwn(PAGINAS, slug)) return responder(res, 404, { erro: "Página não encontrada" })
    let conteudo
    try { conteudo = await lerDist(path.join(DIST, "orientacoes.html")) } catch {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" })
      return res.end("Página não compilada. Rode: npm run build")
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" })
    res.end(conteudo)
  } else if (req.method === "GET" && /^\/fel(\/|$)/.test(url.pathname)) {
    // app Gestão FEL de um estudo (/fel/?estudo=<FAST>), aberto pelo botão na página do estudo
    if (url.pathname === "/fel") { res.writeHead(301, { Location: `/fel/${url.search}` }); return res.end() }
    await estatico(res, url, DIST_FEL, "/fel")
  } else await estatico(res, url)
}
const servidor = http.createServer(tratar)
// "localhost" no navegador tenta ::1 antes de 127.0.0.1; sem ninguém escutando em ::1, cada conexão nova
// esperava ~200 ms (medido em 25/10/2026). O mesmo tratador escuta nos dois endereços de loopback.
const servidor6 = http.createServer(tratar)
servidor6.on("error", e => logar("aviso", "servidor", "sem escuta em [::1] (localhost pode demorar ~200 ms por conexão): " + e.message, { codigo: e.code }))

servidor.on("error", e => {
  if (e.code === "EADDRINUSE") {
    console.log(`Central já está rodando em http://127.0.0.1:${PORTA}`)
    process.exit(0)
  }
  // outro erro ao escutar: registra e sai com 1 para o vigia tentar de novo
  logar("fatal", "servidor", `erro ao escutar na porta ${PORTA}: ${e.message}`, { codigo: e.code })
  console.error(e)
  process.exit(1)
})

// CENTRAL_HOST: endereço de escuta (no PC, 127.0.0.1; no Railway, 0.0.0.0)
const HOST = enderecoDeEscuta()
servidor.listen(PORTA, HOST, () => {
  podarLogs()
  // PORT=0 (testes) escolhe uma porta livre: a linha abaixo mostra a real
  console.log(`Central de Projetos em http://${HOST}:${servidor.address().port}  (dados: ${DADOS})`)
  logar("info", "servidor", "no ar", { porta: servidor.address().port, host: HOST, dados: DADOS })
  // a segunda escuta em ::1 só faz sentido no PC (loopback)
  if (ehLoopback(HOST)) servidor6.listen(servidor.address().port, "::1")
  // entrada de CENTRAL_HOSTS que não virou nome de host: um aviso só, na subida
  const { invalidos } = lerHosts()
  if (invalidos.length) logar("aviso", "servidor", `CENTRAL_HOSTS ignorou entrada(s) malformada(s): ${invalidos.join(", ")}`)
  // coletor deixado para trás por um servidor que caiu: encerra, senão a trava dele nunca solta
  limparOrfaos().catch(() => {})
  // na nuvem não há Agendador do Windows: CENTRAL_AGENDA="08:00,13:00" faz o servidor disparar a rodada web
  const horarios = lerHorarios(process.env.CENTRAL_AGENDA)
  if (horarios.length) {
    // a última rodada fica no disco dos dados: vale depois que o servidor dorme e acorda (Railway App Sleeping)
    iniciarAgenda({ horarios, arquivo: path.join(DADOS, "integracoes", "agenda.json"), rodar: () => { try { iniciarTarefa("web", { semPonte: true }); logar("info", "agenda", "rodada web iniciada (horário agendado perdido ou chegando)") } catch (e) { logar("aviso", "agenda", `rodada agendada não iniciou: ${e.message}`) } } })
    logar("info", "agenda", `coleta agendada no servidor: ${horarios.join(", ")}`)
  }
  // lixeira das coleções: o que foi excluído há mais de 90 dias sai (a de integrações tem a própria poda)
  armazem.limparLixeira().then(n => { if (n) logar("info", "armazem", `lixeira: ${n} arquivo(s) com mais de 90 dias apagados`) }).catch(e => logar("aviso", "armazem", `limpeza da lixeira falhou: ${e.message}`))
  // coleções e situação das fontes em memória antes do primeiro pedido (disco do OneDrive pode estar lento)
  armazem.aquecer().then(r => logar("info", "armazem", `coleções em memória em ${r.ms} ms (${r.anteriores} snapshot(s) anterior(es))`)).catch(e => logar("aviso", "armazem", `aquecimento falhou: ${e.message}`))
    // o dist inteiro depois (um leitor de disco por vez): chunks e imagens frios custavam 6 a 9 s cada no OneDrive ocupado
    .then(() => (DIST_EM_MEMORIA ? aquecerDist().then(r => logar("info", "servidor", `dist em memória: ${r.n} arquivo(s), ${Math.round(r.bytes / 1024)} KB em ${r.ms} ms`)) : logar("info", "servidor", "dist lido do disco a cada pedido (CENTRAL_DIST_MEMORIA=0); só o index.html em memória")))
    .catch(e => logar("aviso", "servidor", `aquecimento do dist falhou: ${e.message}`))
  // fora do Windows (servidor Linux): uma linha só, na subida, com o que fica desligado (SAP, Outlook, pastas)
  const aviso = avisoPlataforma()
  if (aviso) logar("info", "servidor", aviso)
  iniciarOutlookAuto()
  pcs.vigiar()
  // ponte com a nuvem (só no PC): assina a campainha; sem url, chave e tópico no cofre, nada acontece
  pontePc?.ligar().catch(e => logar("aviso", "ponte", `não ligou: ${e.message}`))
  // a conferência de hora em hora da sessão do Zeev acordaria o servidor na nuvem (Railway App Sleeping, decisão do
  // usuário 30/11/2026: não acordar só para rotina); lá o Zeev roda direto quando alguém clica ou na agenda
  if (process.platform === "win32") sessoes.vigiar()
  // backup do cofre: confere ao subir e a cada 6 h (só grava se o último tiver mais de 7 dias)
  const backup = () => backupSemanal(cofre).then(arq => arq && auditar("cofre-backup-automatico", { arquivo: path.basename(arq) })).catch(e => logar("aviso", "cofre", `backup automático falhou: ${e.message}`))
  backup()
  setInterval(backup, 6 * 3600000).unref()
})
