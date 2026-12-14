// Ponte PC e nuvem, lado da nuvem (30/11/2026). As fontes que só rodam no PC (SAP GUI, Outlook,
// e a de demandas, que depende da sessão do PC) viram um pedido numa fila em disco;
// a Central do PC, quando ligada, pega o pedido, roda a coleta de sempre e manda o ultimo.json
// da fonte para cá, que grava pelo mesmo armazém do gravar-snapshot.
// A chave da ponte é gerada aqui pelo master e mostrada uma vez; no disco fica só o sha256
// dela (CENTRAL_LOCAL), nunca a chave. Junto nasce o tópico secreto da campainha (ntfy): a cada
// pedido novo a nuvem toca a campainha (corpo "pedido", nada mais) e o PC, se ligado, vem buscar.
// Pedido que o PC não pega em 60 s é cancelado ("Sem conexão com o PC"); o que ele pegou e não
// terminou em 2 h expira com mensagem.

import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { FONTES, criarArmazem, gravarAtomico, gravarRotinaPorFonte } from "./armazem.mjs"
import { logar as logarPadrao } from "./log.mjs"

/**
 * Fontes que vão pela ponte: as que não rodam fora do Windows ou dependem do PC. Zeev e Rainbow rodam direto
 * na nuvem (decisão do usuário, rodada 4 da ponte), com o Chromium do servidor (CENTRAL_CHROMIUM).
 */
// cronogramas: a pasta da carteira só abre na rede interna da empresa (PC do trabalho), 30/11/2026
// arquivos: a lista das pastas dos projetos sai do OneDrive do PC (02/12/2026)
// demandas (14/12/2026): coletada na nuvem quando ela tem a sessão da Cloudflare; sem a sessão, a nuvem manda o pedido
// ao PC (fonte de reserva). A rodada do PC fica só com FONTES_PONTE.
export const FONTES_PONTE = ["sap", "outlook", "cronogramas", "arquivos"]
export const FONTES_RESERVA = ["demandas"]
export const PRAZO_PEDIDO_MS = 2 * 3600000
export const PRAZO_PEGAR_MS = 60000
export const LIMITE_PEDIDOS_VIVOS = 30
export const SEM_CONEXAO_PC = "Sem conexão com o PC: ele está desligado ou sem internet"
export const PC_PAROU = "O PC parou de coletar (reiniciou ou perdeu a conexão)"
const FOLGA_RODANDO_MS = 30000
const MAX_PEDIDOS = 50
const RE_CHAVE = /^[A-Za-z0-9_-]{43}$/
const RE_DATA = /^(\d{4})-(\d{2})-(\d{2})$/
const DIA_MS = 86400000

const ehSap = t => t === "sap" || /^sap-/.test(t) || /^(rc|pedido):/.test(t)
/** Rodadas não são tarefa da ponte (cada fonte vira o seu pedido). */
const RODADAS = new Set(["tudo", "rapido", "web", "sap-rodada"])
/**
 * Ações que a nuvem pede ao PC com dados e resposta (02/12/2026): o sistema de demandas só abre no PC (MCP e a
 * sessão da Cloudflare ficam lá). A nuvem manda os campos, o PC faz pelo mesmo código de sempre e devolve o resultado.
 */
// 14/12/2026: prévia, termo e arquivo do GreenDocs e a validação do Zeev rodam na nuvem; demandas ficam como reserva
export const ACOES_PONTE = ["demandas:sessao", "demandas:criar", "demandas:detalhe", "demandas:editar", "greendocs:baixar", "zeev:preencher", "zeev:visita-preencher", "sap:abrir"]
export const ehAcao = tarefa => ACOES_PONTE.includes(tarefa)
export const LIMITE_CARGA = 64 * 1024
// resposta de uma ação: a prévia do GreenDocs de um projeto com 1.167 documentos tinha 419 KB e a nuvem recusava
// (HTTP 413, 02/12/2026); 8 MB cobre milhares de documentos
export const LIMITE_RESULTADO = 8 * 1024 * 1024
export const RESPOSTA_GRANDE = "a resposta do PC passou do limite da ponte (8 MB)"

/** A tarefa vai pela ponte? (SAP e as partes dele, e as outras fontes do PC; nunca uma rodada) */
export const ehDaPonte = tarefa => typeof tarefa === "string" && !RODADAS.has(tarefa) && (ehSap(tarefa) || FONTES_PONTE.includes(tarefa) || FONTES_RESERVA.includes(tarefa))

/** Data local (fuso do servidor) do instante ms, em AAAA-MM-DD. */
const dataLocal = ms => { const d = new Date(ms); return new Date(ms - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
/** Data de calendário de verdade (sem 30/02 nem mês 13). */
function dataReal(texto) {
  const m = RE_DATA.exec(texto)
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.toISOString().slice(0, 10) === texto
}
/** Fonte cujo snapshot a tarefa atualiza (as partes do SAP gravam no do SAP); null fora da ponte. */
export const fonteDaTarefa = tarefa => (!ehDaPonte(tarefa) ? null : ehSap(tarefa) ? "sap" : tarefa)

/** Erro com o status HTTP que a rota devolve. */
export class ErroPonte extends Error {
  constructor(status, mensagem) {
    super(mensagem)
    this.name = "ErroPonte"
    this.status = status
  }
}

const sha256 = texto => crypto.createHash("sha256").update(texto, "utf8").digest()
const lerJson = arq => { try { return JSON.parse(fs.readFileSync(arq, "utf8")) } catch { return null } }
const objeto = v => !!v && typeof v === "object" && !Array.isArray(v)

/**
 * ntfy: endereço base da campainha (config ponte.ntfy). tocar: async url => toca a campainha (padrão: POST
 * "pedido" sem seguir redirecionamento, pelo fetch dado).
 */
export function criarPonte({ local, dados, armazem = criarArmazem(dados), agora = Date.now, ntfy = "https://ntfy.sh", fetch = globalThis.fetch, tocar, logar = logarPadrao }) {
  const tocarCampainha = tocar ?? (async url => {
    const r = await fetch(url, { method: "POST", body: "pedido", redirect: "error", signal: AbortSignal.timeout(10000) })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
  })
  let campainhaFalhando = false
  const arqChave = path.join(local, "ponte-chave.json")
  const arqFila = path.join(local, "ponte-fila.json")
  const iso = () => new Date(agora()).toISOString()

  let chave = lerJson(arqChave)
  const fila = lerJson(arqFila)
  let pcVistoEm = typeof fila?.pcVistoEm === "string" ? fila.pcVistoEm : null
  const pedidos = Array.isArray(fila?.pedidos) ? fila.pedidos.filter(p => objeto(p) && typeof p.id === "string" && typeof p.tarefa === "string") : []
  let gravadoPcEm = 0

  // gravações em sequência (fila e falhas): uma de cada vez, e gravado() espera todas
  let cadeia = Promise.resolve()
  const emSequencia = fn => { cadeia = cadeia.then(fn).catch(e => logar("aviso", "ponte", `não gravou: ${e.message}`)); return cadeia }
  const salvarFila = () => {
    gravadoPcEm = agora()
    const copia = { pcVistoEm, pedidos: pedidos.map(p => ({ ...p })) }
    emSequencia(() => gravarAtomico(arqFila, copia))
  }

  /** Pendente que o PC não pegou em 60 s, ou rodando há mais de 2 h: erro com mensagem. */
  function expirar() {
    let mudou = false
    for (const p of pedidos) {
      if (p.situacao === "pendente" && agora() - Date.parse(p.pedidoEm) > PRAZO_PEGAR_MS) {
        Object.assign(p, { situacao: "erro", fimEm: iso(), erro: SEM_CONEXAO_PC })
        mudou = true
      } else if (p.situacao === "rodando" && agora() > Date.parse(p.prazoEm)) {
        Object.assign(p, { situacao: "erro", fimEm: iso(), erro: "o PC não terminou a coleta em 2 h (desligado no meio?)" })
        mudou = true
      }
    }
    if (mudou) salvarFila()
  }

  const vivo = p => p.situacao === "pendente" || p.situacao === "rodando"
  const visto = () => {
    pcVistoEm = iso()
  }

  /** Chave nova (só o hash fica) e tópico novo da campainha (fica: a nuvem precisa dele para tocar). */
  async function gerarChave() {
    const nova = crypto.randomBytes(32).toString("base64url")
    const topico = crypto.randomBytes(32).toString("base64url")
    const registro = { hash: sha256(nova).toString("hex"), criadaEm: iso(), topico }
    await gravarAtomico(arqChave, registro)
    chave = registro
    return { chave: nova, topico }
  }

  /** Toca a campainha do PC; falha só vai ao log, uma vez até voltar a funcionar. */
  function tocarPc() {
    const topico = chave?.topico
    if (typeof topico !== "string" || !topico) return
    tocarCampainha(`${ntfy.replace(/\/+$/, "")}/${topico}`).then(() => {
      if (campainhaFalhando) { campainhaFalhando = false; logar("info", "ponte", "campainha do PC voltou a tocar") }
    }, () => {
      if (!campainhaFalhando) { campainhaFalhando = true; logar("aviso", "ponte", "não deu para tocar a campainha do PC (serviço da campainha fora?); o pedido fica na fila") }
    })
  }

  const temChave = () => typeof chave?.hash === "string" && /^[0-9a-f]{64}$/.test(chave.hash)

  /** Confere em tempo constante (compara os hashes, sempre com 32 bytes). */
  function conferirChave(texto) {
    if (!temChave() || typeof texto !== "string" || !RE_CHAVE.test(texto)) return false
    return crypto.timingSafeEqual(sha256(texto), Buffer.from(chave.hash, "hex"))
  }

  /** Pedido novo; se a mesma tarefa já está pendente ou rodando no PC, devolve esse (dois cliques = um pedido). */
  function enfileirar(tarefa, rotulo) {
    expirar()
    const atual = pedidos.find(p => p.tarefa === tarefa && vivo(p))
    if (atual) {
      // já rodando: toca de novo para o PC conferir o que roda de fato (solta pedido preso se ele reiniciou)
      if (atual.situacao === "rodando") tocarPc()
      return { ...atual }
    }
    if (pedidos.filter(vivo).length >= LIMITE_PEDIDOS_VIVOS) throw new ErroPonte(429, "Muitos pedidos na fila")
    const p = { id: crypto.randomBytes(8).toString("hex"), tarefa, ...(rotulo ? { rotulo } : {}), situacao: "pendente", pedidoEm: iso() }
    pedidos.push(p)
    // fica só o histórico recente; pedido vivo nunca sai
    while (pedidos.length > MAX_PEDIDOS) {
      const i = pedidos.findIndex(x => !vivo(x))
      if (i < 0) break
      pedidos.splice(i, 1)
    }
    salvarFila()
    tocarPc()
    return { ...p }
  }

  /**
   * Ação para o PC (ACOES_PONTE), com os campos em carga. Nunca junta com outra (cada demanda é uma).
   * Devolve { id }; a resposta vem por aguardar(id).
   */
  function pedirAcao(tarefa, carga = {}) {
    if (!ehAcao(tarefa)) throw new ErroPonte(400, "Ação fora da ponte")
    if (!objeto(carga) || JSON.stringify(carga).length > LIMITE_CARGA) throw new ErroPonte(400, "Dados da ação inválidos")
    expirar()
    if (pedidos.filter(vivo).length >= LIMITE_PEDIDOS_VIVOS) throw new ErroPonte(429, "Muitos pedidos na fila")
    // de que projeto é (a barra de andamento da aba Arquivos acha o download do projeto por aqui)
    const projetoId = typeof carga.projeto?.id === "string" ? carga.projeto.id : undefined
    const p = { id: crypto.randomBytes(8).toString("hex"), tarefa, carga, ...(projetoId ? { projetoId } : {}), ...(Array.isArray(carga.docIds) ? { total: carga.docIds.length } : {}), situacao: "pendente", pedidoEm: iso() }
    pedidos.push(p)
    while (pedidos.length > MAX_PEDIDOS) {
      const i = pedidos.findIndex(x => !vivo(x))
      if (i < 0) break
      pedidos.splice(i, 1)
    }
    salvarFila()
    tocarPc()
    return { id: p.id }
  }

  /**
   * Espera a ação terminar (ok ou erro) por até ms. Devolve { situacao, erro?, resultado? } e tira da fila os dados e
   * o resultado (não ficam no disco); null se o tempo acabou (o pedido segue e o PC ainda pode terminar).
   */
  async function aguardar(id, ms, passo = 400) {
    const fim = agora() + ms
    for (;;) {
      expirar()
      const p = pedidos.find(x => x.id === id)
      if (!p) return { situacao: "erro", erro: "o pedido sumiu da fila" }
      if (!vivo(p)) {
        const { situacao, erro, resultado } = p
        delete p.carga; delete p.resultado
        salvarFila()
        return { situacao, ...(erro ? { erro } : {}), ...(resultado !== undefined ? { resultado } : {}) }
      }
      if (agora() >= fim) return null
      await new Promise(ok => setTimeout(ok, passo))
    }
  }

  /** O PC conta como vai a ação (ex.: 332 de 1.167 baixados). Só números; pedido que não está rodando é ignorado. */
  function progresso(id, { feitos, falhas, total } = {}) {
    const p = pedidos.find(x => x.id === id && x.situacao === "rodando" && ehAcao(x.tarefa))
    if (!p) return false
    const n = v => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0)
    p.progresso = { feitos: n(feitos), falhas: n(falhas), total: n(total), em: iso() }
    visto()
    salvarFila()
    return true
  }

  /**
   * Andamento da última ação deste tipo do projeto (barra da aba Arquivos, 02/12/2026):
   * { situacao, feitos, falhas, total, inicio, fim?, erro? } ou null.
   */
  function andamento(tarefa, projetoId) {
    expirar()
    const p = pedidos.filter(x => x.tarefa === tarefa && x.projetoId === projetoId).at(-1)
    if (!p) return null
    const pr = p.resumo ?? p.progresso ?? {}
    return {
      situacao: p.situacao, feitos: pr.feitos ?? 0, falhas: pr.falhas ?? 0, total: pr.total ?? p.total ?? 0,
      inicio: p.iniciadoEm ?? p.pedidoEm, ...(p.fimEm ? { fim: p.fimEm } : {}), ...(p.erro ? { erro: p.erro } : {}),
    }
  }

  /** O PC pergunta: o pedido pendente mais antigo vai para ele (rodando, com prazo); null sem nada. */
  function proximo(rodandoNoPc) {
    expirar()
    visto()
    // o PC diz o que está rodando: o "rodando" que ele não tem mais (reiniciou, ou a resposta do GET se perdeu) e
    // que foi entregue há mais de 30 s (folga para a corrida entre a entrega e a próxima consulta) cai na hora
    if (Array.isArray(rodandoNoPc)) {
      const tem = new Set(rodandoNoPc)
      let caiu = false
      for (const x of pedidos) {
        if (x.situacao === "rodando" && !tem.has(x.id) && agora() - Date.parse(x.iniciadoEm) > FOLGA_RODANDO_MS) {
          Object.assign(x, { situacao: "erro", fimEm: iso(), erro: PC_PAROU })
          caiu = true
        }
      }
      if (caiu) salvarFila()
    }
    const p = pedidos.find(x => x.situacao === "pendente")
    if (!p) {
      // só o "visto em": grava no máximo uma vez por minuto
      if (agora() - gravadoPcEm > 60000) salvarFila()
      return null
    }
    Object.assign(p, { situacao: "rodando", iniciadoEm: iso(), prazoEm: new Date(agora() + PRAZO_PEDIDO_MS).toISOString() })
    salvarFila()
    return { id: p.id, tarefa: p.tarefa, ...(ehAcao(p.tarefa) ? { carga: p.carga ?? {} } : {}) }
  }

  /** O PC terminou: ok ou erro com mensagem. Fonte que falhou fica com a falha gravada (o ultimo.json fica). */
  function concluir(id, { ok, erro, resultado } = {}) {
    expirar()
    visto()
    const p = pedidos.find(x => x.id === id && x.situacao === "rodando")
    if (!p) { salvarFila(); return null }
    // ação com resposta grande demais: erro na hora (antes ficava "ok" sem resposta e a tela esperava até o fim)
    const grande = ok === true && ehAcao(p.tarefa) && resultado !== undefined && JSON.stringify(resultado).length > LIMITE_RESULTADO
    const msg = grande ? RESPOSTA_GRANDE : ok === true ? null : String(erro || "a coleta falhou no PC").slice(0, 300)
    Object.assign(p, { situacao: msg ? "erro" : "ok", fimEm: iso(), ...(msg ? { erro: msg } : {}) })
    // a resposta da ação (só de ação, e só se couber); quem pediu lê pelo aguardar
    if (ehAcao(p.tarefa)) {
      delete p.carga
      if (!msg && resultado !== undefined) p.resultado = resultado
      // contagem final do download (a barra mostra "Concluído: N gravados"; a lista inteira sai da fila quando lida)
      if (!msg && Array.isArray(resultado?.feitos)) p.resumo = { feitos: resultado.feitos.length, falhas: resultado.falhas?.length ?? 0, total: resultado.feitos.length + (resultado.falhas?.length ?? 0) }
    }
    salvarFila()
    if (msg && FONTES.includes(p.tarefa)) emSequencia(() => armazem.gravarFalha(p.tarefa, { erro: msg, pc: "PC pela ponte" }))
    return { ...p }
  }

  /**
   * Tira da fila o pedido que o PC ainda não pegou ("tudo" = todos os pendentes). Uma tarefa só tira também a que
   * o PC já pegou (07/12/2026): o PC reiniciado no meio da coleta não avisava e o Parar respondia "não está rodando"
   * por até 2 h. Se o PC ainda estiver coletando, ele termina lá e a resposta dele é ignorada.
   */
  function cancelar(tarefa) {
    const alvos = pedidos.filter(p => (p.situacao === "pendente" || (tarefa !== "tudo" && p.situacao === "rodando")) && (tarefa === "tudo" || p.tarefa === tarefa))
    for (const p of alvos) Object.assign(p, { situacao: "cancelado", fimEm: iso() })
    if (alvos.length) salvarFila()
    return alvos.length > 0
  }

  function estado() {
    expirar()
    return {
      configurada: temChave(),
      chaveCriadaEm: chave?.criadaEm ?? null,
      pcVistoEm,
      pedidos: pedidos.slice(-20).reverse().map(({ prazoEm: _p, carga: _c, resultado: _r, progresso: _g, resumo: _s, ...p }) => p),
    }
  }

  /** Para os botões: o pedido mais recente de cada tarefa, no formato do estado das coletas. */
  function estadosDasTarefas() {
    expirar()
    const out = {}
    let sapOk = null // o SAP completo ok mais recente, mesmo com outro rodando agora
    for (const p of pedidos) {
      if (ehAcao(p.tarefa)) continue
      if (p.tarefa === "sap" && p.situacao === "ok" && p.fimEm && (!sapOk || p.fimEm > sapOk.fimEm)) sapOk = p
      if (p.situacao === "cancelado") { delete out[p.tarefa]; continue }
      if (vivo(p)) out[p.tarefa] = { estado: "ponte", inicio: p.pedidoEm, ponte: { situacao: p.situacao, pedidoEm: p.pedidoEm, ...(p.iniciadoEm ? { iniciadoEm: p.iniciadoEm } : {}), pcVistoEm } }
      else if (p.situacao === "ok") out[p.tarefa] = { estado: "ok", inicio: p.iniciadoEm ?? p.pedidoEm, fim: p.fimEm, alertas: [] }
      else out[p.tarefa] = { estado: "erro", inicio: p.iniciadoEm ?? p.pedidoEm, fim: p.fimEm, motivo: p.erro, alertas: [p.erro] }
    }
    // 09/12/2026: erro de uma parte do SAP (sap-rcs...) que veio antes de um SAP completo ok fica superado
    // (o SAP completo relê as partes); antes o erro velho ficava na tela por dias.
    // 10/12/2026: vale o último SAP ok da fila, mesmo com um SAP novo rodando (antes, ao clicar em Atualizar,
    // o SAP passava a "rodando" e o erro velho da parte voltava à tela)
    if (sapOk) {
      for (const [t, e] of Object.entries(out)) {
        if (/^sap-/.test(t) && e.estado === "erro" && (!e.fim || e.fim < sapOk.fimEm)) out[t] = { estado: "ok", inicio: sapOk.iniciadoEm ?? sapOk.pedidoEm, fim: sapOk.fimEm, alertas: [] }
      }
    }
    return out
  }

  /**
   * Snapshot que o PC coletou: { snapshot: <ultimo.json da fonte>, alertas?: [texto] }. Tudo conferido antes de
   * gravar; grava pelo armazém (dia e ultimo, como o gravar-snapshot) e, com alertas, a parte da fonte no rotina.json.
   */
  async function receberSnapshot(fonte, corpo) {
    if (!FONTES_PONTE.includes(fonte) && !FONTES_RESERVA.includes(fonte)) throw new ErroPonte(404, "Fonte fora da ponte")
    if (!objeto(corpo) || !objeto(corpo.snapshot)) throw new ErroPonte(400, "Corpo sem o snapshot")
    const { snapshot, alertas } = corpo
    // data de calendário de verdade, de 2 dias atrás a amanhã no fuso do servidor (o PC não escolhe o dia que quiser)
    if (typeof snapshot.data !== "string" || !dataReal(snapshot.data)) throw new ErroPonte(400, "Snapshot sem data válida")
    if (snapshot.data < dataLocal(agora() - 2 * DIA_MS) || snapshot.data > dataLocal(agora() + DIA_MS)) throw new ErroPonte(400, "Snapshot com data longe de hoje")
    if (alertas !== undefined && (!Array.isArray(alertas) || alertas.length > 100 || alertas.some(a => typeof a !== "string"))) throw new ErroPonte(400, "Alertas inválidos")
    visto()
    salvarFila()
    // mais velho que o que já está aqui (envio atrasado, outro PC com o relógio errado): não volta o dado para trás
    const atual = await armazem.snapshot(fonte).catch(() => null)
    if (typeof atual?.data === "string" && snapshot.data < atual.data) throw new ErroPonte(409, "Snapshot mais velho que o atual da fonte")
    const r = await armazem.gravarSnapshot(fonte, snapshot.data, snapshot)
    if (alertas) await gravarRotinaPorFonte(armazem.raiz ?? dados, { [fonte]: alertas.map(a => a.slice(0, 500)) })
    return { gravado: r.gravado }
  }

  /** Na nuvem, a tarefa vai para o PC? Só com a chave gerada (sem ela, nada muda: roda onde está). */
  const desviar = tarefa => temChave() && ehDaPonte(tarefa)

  return { gerarChave, temChave, conferirChave, desviar, enfileirar, pedirAcao, aguardar, progresso, andamento, proximo, concluir, cancelar, estado, estadosDasTarefas, receberSnapshot, gravado: () => cadeia }
}
