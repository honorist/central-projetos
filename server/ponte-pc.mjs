// Ponte PC e nuvem, lado do PC (30/11/2026). Só no Windows e só com url, chave e tópico da ponte no
// cofre (sistema "ponte"): sem eles nada muda. Decisão do usuário: nenhuma consulta de rotina. O PC
// assina o tópico secreto no ntfy (a campainha); quando a nuvem enfileira um pedido, ela toca, e o PC
// pergunta à nuvem na hora e a cada 15 s por até 10 min, pegando e rodando os pedidos (coleta local de
// sempre). Fora isso, o PC só fala com a nuvem para mandar o resultado das próprias rodadas. A assinatura
// que cai reconecta com espera crescente; uma linha de log por mudança de estado. A chave e o tópico
// nunca vão para log, estado ou tela; o ntfy nunca recebe a chave.

import { logar as logarPadrao } from "./log.mjs"
import { FONTES_PONTE, FONTES_RESERVA, ehAcao, ehDaPonte, fonteDaTarefa } from "./ponte.mjs"

export const RITMO_ATIVO_MS = 15000
export const JANELA_ATIVA_MS = 600000
const TEMPO_CONSULTA_MS = 20000
const TEMPO_ENVIO_MS = 120000
const ESPERA_INICIAL_MS = 5000
const ESPERA_MAX_MS = 300000
const MAX_POR_CONSULTA = 30
/** Sem nenhum byte do ntfy (ele manda keepalive a cada 45 s) por este tempo, a assinatura é derrubada e refeita. */
export const SILENCIO_MAX_MS = 120000
/** Linha do ntfy sem quebra passando disto: derruba e reconecta (não deixa o buffer crescer sem fim). */
const RESTO_MAX = 64 * 1024
/** since= na reassinatura: no máximo 2 min para trás. */
const SINCE_MAX_MS = 120000

const LOCAIS = new Set(["localhost", "127.0.0.1", "[::1]"])
/**
 * { url, chave, topico } do cofre (CENTRAL_PONTE_URL, CENTRAL_PONTE_CHAVE e CENTRAL_PONTE_TOPICO); null se falta
 * algum; { erro } se o endereço não é https (http só no próprio PC) ou a chave ou o tópico não têm o formato.
 */
export function lerCredenciais(env) {
  const texto = String(env?.CENTRAL_PONTE_URL ?? "").trim()
  const chave = String(env?.CENTRAL_PONTE_CHAVE ?? "").trim()
  const topico = String(env?.CENTRAL_PONTE_TOPICO ?? "").trim()
  if (!texto || !chave || !topico) return null
  let u
  try { u = new URL(texto) } catch { return { erro: "Endereço da Central na nuvem inválido (use https://...)" } }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOCAIS.has(u.hostname))) return { erro: "O endereço da Central na nuvem precisa ser https://" }
  if (!/^[A-Za-z0-9_-]{43}$/.test(chave)) return { erro: "Chave da ponte com formato errado: copie de novo a chave inteira" }
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(topico)) return { erro: "Tópico da campainha com formato errado: copie de novo o tópico inteiro" }
  return { url: `${u.origin}${u.pathname.replace(/\/+$/, "")}`, chave, topico }
}

/** Rodadas nunca vêm pela ponte (cada fonte é um pedido). */
const RODADAS = new Set(["tudo", "rapido", "web", "sap-rodada"])

const TEXTOS = {
  conectada: ["info", "ponte com a nuvem conectada"],
  "fora-do-ar": ["aviso", "nuvem fora do ar ou dormindo"],
  "chave-recusada": ["aviso", "a nuvem recusou a chave da ponte; gere outra na nuvem e grave aqui em Senhas dos sistemas"],
  bloqueada: ["aviso", "a nuvem bloqueou este PC por tentativas erradas; tenta de novo em 15 min"],
  "credencial-invalida": ["aviso", "url, chave ou tópico da ponte inválido no cofre"],
  "sem-chave": ["info", "ponte com a nuvem desligada (sem url, chave e tópico no cofre)"],
}
const TEXTOS_CAMPAINHA = {
  ouvindo: ["info", "campainha da ponte ouvindo"],
  caiu: ["aviso", "campainha da ponte caiu (sem internet ou serviço fora); tentando de novo"],
}

const agendarPadrao = (fn, ms) => {
  const t = setTimeout(fn, ms)
  t.unref?.()
  return { cancelar: () => clearTimeout(t) }
}
const esperarPadrao = ms => new Promise(r => setTimeout(r, ms).unref?.())

/**
 * credenciais: async () => variáveis do cofre "ponte". iniciar: a tarefa local (atualizacao.mjs). lerSnapshot:
 * async fonte => ultimo.json. alertasDe: tarefa => linhas do rotina.json. ntfy: endereço base do serviço da
 * campainha (config ponte.ntfy). agendar: (fn, ms) => { cancelar }. esperar: ms => Promise (espera da reconexão).
 */
export function criarPontePc({ credenciais, iniciar, lerSnapshot, alertasDe, acoes = null, ntfy = "https://ntfy.sh", fetch = globalThis.fetch, agora = Date.now, logar = logarPadrao, agendar = agendarPadrao, esperar = esperarPadrao, silencioMs = SILENCIO_MAX_MS }) {
  let conectouEm = null // última assinatura que abriu bem (para o since= da próxima)
  let acordar = null // termina a espera da reconexão antes da hora (desligar, recarregar)
  /** A espera da reconexão, que desligar e recarregar interrompem. */
  const dormir = ms => new Promise(ok => { acordar = ok; esperar(ms).then(ok, ok) }).finally(() => { acordar = null })
  let cred // undefined = ler do cofre; null = sem ponte; { erro } ou { url, chave, topico }
  let situacao = "sem-chave"
  let detalhe = ""
  let campainha = "desligada"
  let janelaAte = 0
  let ultimaConsultaEm = null
  let ultimoContatoEm = null
  let ultimoEnvio = null
  let ligado = false
  let ouvindo = null // promessa do laço da assinatura
  let assinatura = null // AbortController da assinatura atual
  let reiniciar = false
  let timerRonda = null
  let rondando = false
  const pendentes = new Map() // tarefa -> id do pedido na nuvem
  const acoesRodando = new Set() // ids das ações (demanda nova...) que este PC está fazendo agora
  const iso = () => new Date(agora()).toISOString()

  function mudar(nova, info = "") {
    detalhe = info
    if (nova === situacao) return
    situacao = nova
    const [nivel, texto] = TEXTOS[nova] ?? ["info", nova]
    logar(nivel, "ponte", info ? `${texto} (${info})` : texto)
  }
  function mudarCampainha(nova) {
    if (nova === campainha) return
    campainha = nova
    const [nivel, texto] = TEXTOS_CAMPAINHA[nova] ?? ["info", `campainha da ponte: ${nova}`]
    logar(nivel, "ponte", texto)
  }

  async function obterCred() {
    if (cred === undefined) {
      try { cred = lerCredenciais(await credenciais()) } catch (e) { cred = { erro: `cofre: ${e.message}` } }
    }
    if (!cred) { mudar("sem-chave"); return null }
    if (cred.erro) { mudar("credencial-invalida", cred.erro); return null }
    return cred
  }

  const cabecalho = c => ({ Authorization: `Bearer ${c.chave}` })
  const postar = (c, rota, corpo, tempo = TEMPO_CONSULTA_MS) => fetch(`${c.url}${rota}`, {
    method: "POST", headers: { ...cabecalho(c), "Content-Type": "application/json", "X-Central": "1" }, body: JSON.stringify(corpo),
    redirect: "error", signal: AbortSignal.timeout(tempo),
  })

  /** Uma pergunta à fila. true = pegou um pedido; false = nada (ou falhou); null = sem ponte. */
  async function consultar() {
    const c = await obterCred()
    if (!c) return null
    ultimaConsultaEm = iso()
    try {
      // os ids que este PC está rodando: a nuvem derruba o "rodando" que o PC não tem mais (reiniciou, resposta perdida)
      const rodando = [...pendentes.values(), ...acoesRodando].map(encodeURIComponent).join(",")
      const r = await fetch(`${c.url}/api/ponte/pedido?rodando=${rodando}`, { headers: cabecalho(c), redirect: "error", signal: AbortSignal.timeout(TEMPO_CONSULTA_MS) })
      if (r.status === 401) mudar("chave-recusada")
      else if (r.status === 429) mudar("bloqueada")
      else if (!r.ok) mudar("fora-do-ar", `HTTP ${r.status}`)
      else {
        const { pedido } = await r.json()
        mudar("conectada")
        ultimoContatoEm = iso()
        if (pedido?.id && pedido?.tarefa) { await atender(c, pedido); return true }
      }
    } catch (e) {
      mudar("fora-do-ar", e?.name === "TimeoutError" ? "sem resposta em 20 s" : "sem conexão")
    }
    return false
  }

  async function atender(c, pedido) {
    // ação com dados (criar demanda...): roda aqui pelo código de sempre e devolve o resultado (02/12/2026)
    if (ehAcao(pedido.tarefa)) {
      if (!acoes) { await concluir(c, pedido.id, "este PC não atende ações da nuvem"); return }
      logar("info", "ponte", `ação da nuvem: ${pedido.tarefa}`)
      acoesRodando.add(pedido.id)
      // não segura a fila: criar demanda pode levar minutos (renovação da Cloudflare pelo Outlook)
      Promise.resolve()
        .then(() => acoes(pedido.tarefa, pedido.carga && typeof pedido.carga === "object" ? pedido.carga : {}, { progresso: avisoDeProgresso(c, pedido.id) }))
        .then(r => concluir(c, pedido.id, null, r), e => concluir(c, pedido.id, String(e?.message ?? e).slice(0, 300) || "a ação falhou no PC"))
        .finally(() => acoesRodando.delete(pedido.id))
      return
    }
    // só tarefa da lista, nunca rodada: a nuvem não manda rodar outra coisa neste PC
    if (typeof pedido.tarefa !== "string" || RODADAS.has(pedido.tarefa) || !ehDaPonte(pedido.tarefa)) {
      logar("aviso", "ponte", "pedido da nuvem recusado: tarefa fora da ponte")
      await concluir(c, pedido.id, "tarefa fora da ponte")
      return
    }
    logar("info", "ponte", `pedido da nuvem: ${pedido.tarefa}`)
    pendentes.set(pedido.tarefa, pedido.id)
    try {
      iniciar(pedido.tarefa)
    } catch (e) {
      pendentes.delete(pedido.tarefa)
      await concluir(c, pedido.id, String(e.message ?? e))
    }
  }

  /**
   * Andamento de uma ação longa para a barra da nuvem (02/12/2026): no máximo a cada 3 s, e sempre o último
   * (feitos + falhas = total). Falha ao mandar não atrapalha a ação.
   */
  function avisoDeProgresso(c, id, intervalo = 3000) {
    let ultimo = 0
    return dados => {
      const fim = (dados.feitos ?? 0) + (dados.falhas ?? 0) >= (dados.total ?? 0)
      if (!fim && agora() - ultimo < intervalo) return
      ultimo = agora()
      postar(c, `/api/ponte/progresso/${encodeURIComponent(id)}`, { feitos: dados.feitos, falhas: dados.falhas, total: dados.total }).catch(() => {})
    }
  }

  async function concluir(c, id, erro, resultado) {
    try {
      const r = await postar(c, `/api/ponte/pedido/${encodeURIComponent(id)}`, erro ? { ok: false, erro } : { ok: true, ...(resultado !== undefined ? { resultado } : {}) })
      if (!r.ok) {
        logar("aviso", "ponte", `a nuvem não aceitou a conclusão do pedido (HTTP ${r.status})`)
        // a resposta não entrou (grande demais, por exemplo): avisa o erro, senão a tela da nuvem espera até o fim
        if (!erro && r.status !== 404) await concluir(c, id, r.status === 413 ? "a resposta do PC ficou grande demais para a nuvem" : `a nuvem recusou a resposta do PC (HTTP ${r.status})`)
      }
    } catch {
      logar("aviso", "ponte", "não deu para concluir o pedido na nuvem (sem conexão); ele expira lá em 2 h")
    }
  }

  async function enviar(c, tarefa) {
    const fonte = fonteDaTarefa(tarefa)
    const snapshot = await lerSnapshot(fonte)
    if (!snapshot) throw new Error(`sem o ultimo.json de ${fonte} neste PC`)
    // os alertas da fonte vão só com a fonte inteira (a parte do SAP não troca os alertas do SAP)
    const alertas = FONTES_PONTE.includes(tarefa) || FONTES_RESERVA.includes(tarefa) ? alertasDe(tarefa) : undefined
    const r = await postar(c, `/api/ponte/snapshot/${fonte}`, { snapshot, ...(alertas ? { alertas } : {}) }, TEMPO_ENVIO_MS)
    if (!r.ok) throw new Error(`a nuvem recusou o snapshot (HTTP ${r.status})`)
    return fonte
  }

  /** Fim de uma tarefa local (atualizacao.quandoTarefaTerminar): manda o snapshot e conclui o pedido, se houver. */
  async function aoTerminar(tarefa, info = {}) {
    if (!ehDaPonte(tarefa)) return
    const c = await obterCred()
    if (!c) return
    const id = pendentes.get(tarefa)
    pendentes.delete(tarefa)
    let erro = info.estado === "ok" ? null
      : info.estado === "erro" ? (info.motivo ?? info.alertas?.at(-1) ?? "a coleta falhou no PC")
        : info.estado === "pulado" ? (info.motivo ?? "pulada no PC")
          : info.estado === "interrompido" ? "coleta interrompida no PC" : `a coleta terminou como ${info.estado}`
    if (!erro) {
      try {
        const fonte = await enviar(c, tarefa)
        ultimoEnvio = { fonte, tarefa, em: iso(), ok: true }
      } catch (e) {
        erro = `não enviou o resultado: ${e?.name === "TimeoutError" ? "sem resposta da nuvem" : e.message}`
        ultimoEnvio = { fonte: fonteDaTarefa(tarefa), tarefa, em: iso(), ok: false, erro }
        logar("aviso", "ponte", `${tarefa}: ${erro}`)
      }
    }
    if (id) await concluir(c, id, erro)
  }

  // ---- ronda: depois da campainha, pergunta na hora e a cada 15 s até a janela de 10 min acabar
  function tocou() {
    janelaAte = agora() + JANELA_ATIVA_MS
    if (!timerRonda && !rondando) rondar().catch(() => {})
  }
  async function rondar() {
    timerRonda = null
    if (agora() >= janelaAte) return
    rondando = true
    try {
      // pega a fila inteira de uma vez: cada pedido não pego em 60 s é cancelado na nuvem
      for (let i = 0; i < MAX_POR_CONSULTA; i++) if (!(await consultar())) break
    } finally { rondando = false }
    if (agora() < janelaAte && cred && !cred.erro) timerRonda = agendar(rondar, RITMO_ATIVO_MS)
  }

  /**
   * Uma assinatura do tópico: lê as linhas até o ntfy fechar. false = sem ponte; erro = caiu (inclusive silêncio
   * longo e linha grande demais). A reassinatura pede o que tocou desde a última conexão boa (since=, no máximo
   * 2 min para trás); um toque repetido só abre ou estende a janela, então não faz mal.
   */
  async function ouvirUmaVez() {
    const c = await obterCred()
    if (!c) return false
    const since = conectouEm === null ? "" : `?since=${Math.floor(Math.max(conectouEm, agora() - SINCE_MAX_MS) / 1000)}`
    assinatura = new AbortController()
    const minha = assinatura
    const r = await fetch(`${ntfy}/${c.topico}/json${since}`, { redirect: "error", signal: minha.signal })
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`)
    conectouEm = agora()
    mudarCampainha("ouvindo")
    const leitor = r.body.getReader()
    const dec = new TextDecoder()
    let resto = ""
    let calado = false
    let vigia = null
    const derrubar = () => { minha.abort(); leitor.cancel().catch(() => {}) }
    const vigiar = () => {
      clearTimeout(vigia)
      vigia = setTimeout(() => { calado = true; derrubar() }, silencioMs)
      vigia.unref?.()
    }
    try {
      vigiar()
      for (;;) {
        const { done, value } = await leitor.read()
        if (calado) throw new Error("campainha em silêncio")
        if (done) break
        vigiar()
        resto += dec.decode(value, { stream: true })
        const linhas = resto.split("\n")
        resto = linhas.pop()
        if (resto.length > RESTO_MAX) { derrubar(); throw new Error("linha da campainha passou de 64 KB") }
        for (const l of linhas) {
          let ev = null
          try { ev = JSON.parse(l) } catch { /* linha que não é JSON */ }
          if (ev?.event === "message") tocou()
        }
      }
    } catch (e) {
      if (calado) throw new Error("campainha em silêncio", { cause: e })
      throw e
    } finally {
      clearTimeout(vigia)
    }
    return true
  }

  async function ouvir() {
    let espera = ESPERA_INICIAL_MS
    while (ligado) {
      try {
        if (!(await ouvirUmaVez())) break
        espera = ESPERA_INICIAL_MS // fechou normalmente: reconecta logo
      } catch {
        if (!ligado) break
        if (!reiniciar) mudarCampainha("caiu")
      }
      if (!ligado) break
      if (reiniciar) { reiniciar = false; continue }
      await dormir(espera)
      if (reiniciar) { reiniciar = false; espera = ESPERA_INICIAL_MS; continue }
      espera = Math.min(espera * 2, ESPERA_MAX_MS)
    }
    if (!ligado || !cred || cred.erro) campainha = "desligada"
  }

  function comecar() {
    if (!ouvindo) ouvindo = ouvir().finally(() => { ouvindo = null })
  }

  async function ligar() {
    ligado = true
    if (await obterCred()) {
      comecar()
      // ao subir (07/12/2026): pergunta à nuvem na hora. Sem isso, a coleta que morreu com o reinício do PC
      // ficava "rodando" na nuvem até o prazo de 2 h, e o pedido que chegou com o PC fora esperava a campainha
      tocou()
    }
  }

  function desligar() {
    ligado = false
    acordar?.()
    assinatura?.abort()
    timerRonda?.cancelar()
    timerRonda = null
  }

  /** O cofre mudou (url, chave ou tópico gravado ou apagado): lê de novo e reassina. */
  async function recarregar() {
    cred = undefined
    timerRonda?.cancelar()
    timerRonda = null
    janelaAte = 0
    const c = await obterCred()
    if (!ligado || !c) { assinatura?.abort(); acordar?.(); return }
    if (ouvindo) { reiniciar = true; assinatura?.abort(); acordar?.() } else comecar()
  }

  function estado() {
    return {
      configurada: !!cred && !cred.erro,
      url: cred?.url ?? null,
      situacao,
      ...(detalhe ? { detalhe } : {}),
      campainha,
      atentoAte: agora() < janelaAte ? new Date(janelaAte).toISOString() : null,
      ultimaConsultaEm, ultimoContatoEm, ultimoEnvio,
      pedidos: [...pendentes.keys()],
    }
  }

  return { ligar, desligar, recarregar, consultar, ouvirUmaVez, aoTerminar, estado, parado: () => ouvindo ?? Promise.resolve() }
}
