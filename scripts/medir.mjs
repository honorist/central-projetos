// Medição por etapa das coletas lentas (C1, 13/12/2026). Só mede: não muda o que a coleta lê, a ordem
// nem as esperas. No fim o coletor imprime UMA linha "MEDICAO {json}"; o orquestrador
// (server/atualizacao.mjs, lerLinhas) guarda o objeto no campo "medicao" do execucoes-*.jsonl.
//
// O que entra no resumo:
//  - etapas: tempo de cada etapa (soma, quando a mesma etapa roda várias vezes ou em paralelo) e quantas vezes;
//  - rede: número de pedidos, tempo somado deles, tempo com pelo menos um pedido no ar e a divisão por tipo
//    (método e caminho, sem endereço nem parâmetros);
//  - esperas: pausas fixas (sleep, nova tentativa, waitForTimeout), quantas e quanto tempo somado;
//  - contagens: números soltos da coleta (históricos lidos, relatórios, logins).
// Pedidos e esperas feitos dentro dos MCPs (fora do repositório) são medidos por fora: envolverFetch troca o
// fetch global por um que conta, envolverTimers conta os setTimeout longos que dispararam e envolverMetodo
// envolve um método de um objeto (página do Playwright). Nada disso muda argumento nem resultado.

const MAX_TIPOS = 25

const novoAcumulador = () => new Map() // nome -> { ms, n }
function somar(mapa, nome, ms, n = 1) {
  const a = mapa.get(nome) ?? { ms: 0, n: 0 }
  a.ms += ms
  a.n += n
  mapa.set(nome, a)
}
const arred = ms => Math.round(ms)
/** Mapa para objeto, os maiores primeiro, no máximo `max` (o resto vira "outros"). */
function objeto(mapa, max = MAX_TIPOS) {
  const lista = [...mapa].sort((a, b) => b[1].ms - a[1].ms)
  const out = Object.fromEntries(lista.slice(0, max).map(([k, v]) => [k, { ms: arred(v.ms), n: v.n }]))
  const resto = lista.slice(max)
  if (resto.length) out.outros = { ms: arred(resto.reduce((s, [, v]) => s + v.ms, 0)), n: resto.reduce((s, [, v]) => s + v.n, 0) }
  return out
}

/**
 * Rótulo de um pedido de rede: método e caminho, sem o endereço do sistema nem os parâmetros (podem ter nome
 * ou número de documento). Pedaço só de dígitos vira ":n" e pedaço longo de letras e dígitos (id cifrado) vira ":id".
 */
export function rotuloDaUrl(metodo, url) {
  let caminho = ""
  try { caminho = new URL(String(url)).pathname } catch { caminho = String(url ?? "").split(/[?#]/)[0] }
  const partes = caminho.split("/").map(p => (/^\d+$/.test(p) ? ":n" : /^[A-Za-z0-9_-]{24,}$/.test(p) ? ":id" : p))
  return `${String(metodo || "GET").toUpperCase()} ${partes.join("/") || "/"}`
}

/**
 * Timer criado por dentro do Node (o fetch embutido arma um de 4 s para fechar a conexão parada): não é espera da
 * coleta. Olha a linha da pilha de quem chamou o setTimeout. Exportado para teste.
 */
export const timerDoNode = pilha => /^\s*at .*\(?node:internal\//.test(String(pilha ?? "").split("\n")[2] ?? "")

/** Método e endereço do que foi passado ao fetch (texto, URL ou Request). */
function doFetch(entrada, opcoes) {
  if (entrada && typeof entrada === "object" && "url" in entrada) return [opcoes?.method ?? entrada.method, entrada.url]
  return [opcoes?.method, String(entrada)]
}

/**
 * Uma medição. agora() devolve milissegundos (troca nos testes). Todas as funções aceitam ser chamadas
 * de vários lugares ao mesmo tempo.
 */
export function criarMedicao({ agora = () => performance.now() } = {}) {
  const inicio = agora()
  const etapas = novoAcumulador()
  const pedidos = novoAcumulador()
  const esperas = novoAcumulador()
  const contagens = {}
  // tempo com pelo menos um pedido no ar (a soma passa do relógio quando há pedidos em paralelo)
  let noAr = 0, desde = 0, emVooMs = 0
  const restaurar = []
  // setTimeout original: as esperas medidas aqui não são contadas duas vezes pelo envolverTimers
  const setTimeoutOriginal = globalThis.setTimeout

  const m = {
    /** Roda fn (síncrona ou não) e soma o tempo dela na etapa. Devolve o que fn devolver. */
    async etapa(nome, fn) {
      const t = agora()
      try { return await fn() } finally { somar(etapas, nome, agora() - t) }
    },
    /** Para quem não cabe num fn: inicio("x") devolve a função que fecha a etapa. */
    inicio(nome) {
      const t = agora()
      let fechada = false
      return () => { if (!fechada) { fechada = true; somar(etapas, nome, agora() - t) } }
    },
    /** Soma um tempo já medido por outro relógio (as linhas ETAPA que o coletor já imprime). */
    marcar(nome, ms) { somar(etapas, nome, Number(ms) || 0) },
    /** Um pedido de rede: conta, soma o tempo e o tempo no ar. Erro conta igual e sobe. */
    async pedido(tipo, fn) {
      const t = agora()
      if (noAr++ === 0) desde = t
      try { return await fn() } finally {
        const fim = agora()
        somar(pedidos, tipo, fim - t)
        if (--noAr === 0) emVooMs += fim - desde
      }
    },
    /** Uma espera fixa (já feita ou que vai ser feita por quem chama). */
    espera(tipo, ms) { somar(esperas, tipo, Number(ms) || 0) },
    /** Espera fixa feita aqui (sleep de ms), contada como `tipo`. */
    dormir(tipo, ms) {
      m.espera(tipo, ms)
      return new Promise(ok => setTimeoutOriginal(ok, ms))
    },
    contar(nome, n = 1) { contagens[nome] = (contagens[nome] ?? 0) + n },
    /** Valor solto (sobrescreve): logins feitos, tamanho de uma lista. */
    anotar(nome, valor) { contagens[nome] = valor },

    /** Troca alvo.fetch por um que conta cada pedido (rótulo: rotuloDaUrl). Devolve a função que desfaz. */
    envolverFetch(alvo = globalThis) {
      const original = alvo.fetch
      if (typeof original !== "function") return () => {}
      const novo = function (entrada, opcoes) {
        const [metodo, url] = doFetch(entrada, opcoes)
        return m.pedido(rotuloDaUrl(metodo, url), () => original.call(this, entrada, opcoes))
      }
      alvo.fetch = novo
      const desfazer = () => { if (alvo.fetch === novo) alvo.fetch = original }
      restaurar.push(desfazer)
      return desfazer
    },

    /**
     * Conta como espera os setTimeout de minimoMs ou mais que chegaram a disparar (os cancelados, como os
     * prazos de um pedido que respondeu, não contam; os do próprio Node, como o de fechar a conexão do fetch,
     * também não). O timer, os argumentos e o retorno ficam os mesmos.
     */
    envolverTimers(alvo = globalThis, minimoMs = 1000, tipo = "timer", { doNode = timerDoNode } = {}) {
      const original = alvo.setTimeout
      if (typeof original !== "function") return () => {}
      const novo = function (fn, ms, ...args) {
        const atraso = Number(ms) || 0
        if (typeof fn !== "function" || atraso < minimoMs || doNode(new Error().stack)) return original.call(this, fn, ms, ...args)
        return original.call(this, function (...a) { m.espera(tipo, atraso); return fn.apply(this, a) }, ms, ...args)
      }
      // util.promisify(setTimeout) e afins continuam iguais
      Object.defineProperties(novo, Object.getOwnPropertyDescriptors(original))
      alvo.setTimeout = novo
      const desfazer = () => { if (alvo.setTimeout === novo) alvo.setTimeout = original }
      restaurar.push(desfazer)
      return desfazer
    },

    /**
     * Envolve obj[metodo]: cada chamada vira um pedido (ou uma espera, comoEspera) do tipo tipo(...args).
     * Devolve a função que desfaz. Objeto sem o método: nada muda.
     */
    envolverMetodo(obj, metodo, { tipo = () => metodo, comoEspera = false } = {}) {
      const original = obj?.[metodo]
      if (typeof original !== "function") return () => {}
      const novo = function (...args) {
        const rotulo = tipo(...args)
        if (!comoEspera) return m.pedido(rotulo, () => original.apply(this, args))
        const t = agora()
        return Promise.resolve(original.apply(this, args)).finally(() => m.espera(rotulo, agora() - t))
      }
      obj[metodo] = novo
      const desfazer = () => { if (obj[metodo] === novo) obj[metodo] = original }
      restaurar.push(desfazer)
      return desfazer
    },

    /** Desfaz todos os envolver*. */
    desfazer() { while (restaurar.length) restaurar.pop()() },

    resumo() {
      const somaRede = [...pedidos.values()].reduce((s, v) => s + v.ms, 0)
      const somaEsperas = [...esperas.values()].reduce((s, v) => s + v.ms, 0)
      return {
        v: 1,
        totalMs: arred(agora() - inicio),
        etapas: objeto(etapas, 60),
        rede: {
          pedidos: [...pedidos.values()].reduce((s, v) => s + v.n, 0),
          somaMs: arred(somaRede),
          emVooMs: arred(emVooMs + (noAr > 0 ? agora() - desde : 0)),
          porTipo: objeto(pedidos),
        },
        esperas: { n: [...esperas.values()].reduce((s, v) => s + v.n, 0), ms: arred(somaEsperas), porTipo: objeto(esperas) },
        contagens: { ...contagens },
      }
    },
    /** A linha que o orquestrador lê. */
    linha() { return `MEDICAO ${JSON.stringify(m.resumo())}` },
    imprimir(log = console.log) { log(m.linha()) },
  }
  return m
}

/** A medição do processo (uma por coletor), para os módulos do mesmo coletor somarem no mesmo lugar. */
let doProcesso = null
export const medicao = () => (doProcesso ??= criarMedicao())

/** "MEDICAO {json}" -> o objeto; outra linha ou JSON quebrado -> null. Exportado para o orquestrador. */
export function lerLinhaMedicao(linha) {
  const m = /^MEDICAO\s+(\{.*\})\s*$/.exec(String(linha ?? "").trim())
  if (!m) return null
  try { return JSON.parse(m[1]) } catch { return null }
}
