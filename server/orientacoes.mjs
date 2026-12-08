// Orientações para terceiros e visitantes (07/12/2026): as páginas de Emissão de Crachá e de Visita,
// que antes ficavam no Notion. O conteúdo é editável na Central (coleção "orientacoes", um registro por página)
// e sai sem login em /orientacoes/<slug>. O formulário da página de visita grava um pedido (coleção "visitas")
// que o usuário prepara no Zeev (processo Acesso Visitantes) com um clique; nunca envia.
//
// O conteúdo real (nomes, telefones, anexos) fica só nos dados: o repositório é público.

import { ErroValidacao } from "./armazem.mjs"

/** Páginas públicas: slug da URL -> id do registro. Qualquer outro slug é 404. */
export const PAGINAS = Object.freeze({ cracha: "ori_cracha", visita: "ori_visita" })
/** Os padrões do pedido no Zeev (nome, matrícula, aprovador): registro interno, nunca sai na rota pública. */
export const ID_PADROES_ZEEV = "ori_zeev"
export const ID_ORIENTACOES = Object.freeze([...Object.values(PAGINAS), ID_PADROES_ZEEV])

export const CORES = Object.freeze(["verde", "azul", "amarelo", "vermelho", "roxo", "cinza"])
export const ESTADOS_VISITA = Object.freeze(["novo", "preparado", "liberado", "descartado"])

const RE_DATA = /^\d{4}-\d{2}-\d{2}$/
const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/
const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const texto = (v, max) => typeof v === "string" && v.length <= max
const opcional = (v, max) => v === undefined || v === null || texto(v, max)
const soChaves = (o, chaves, onde) => {
  for (const k of Object.keys(o)) if (!chaves.includes(k)) return `${onde}: campo desconhecido ${k}`
  return null
}
const lista = (v, max) => v === undefined || v === null || (Array.isArray(v) && v.length <= max)

function validarContato(c, onde) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return `${onde}: esperado um objeto`
  const fora = soChaves(c, ["nome", "email", "telefone", "obs"], onde)
  if (fora) return fora
  if (!opcional(c.nome, 200) || !opcional(c.email, 200) || !opcional(c.telefone, 60) || !opcional(c.obs, 300)) return `${onde}: nome, email, telefone e obs são texto curto`
  return null
}

function validarEtapa(e, onde) {
  if (!e || typeof e !== "object" || Array.isArray(e)) return `${onde}: esperado um objeto`
  const fora = soChaves(e, ["titulo", "texto", "prazo", "alerta", "icone", "imagens", "anexos"], onde)
  if (fora) return fora
  if (!texto(e.titulo, 200) || !e.titulo.trim()) return `${onde}: falta o título`
  if (!opcional(e.texto, 5000) || !opcional(e.prazo, 200) || !opcional(e.alerta, 1000) || !opcional(e.icone, 40)) return `${onde}: texto, prazo, alerta e ícone são texto`
  if (!lista(e.imagens, 20) || !(e.imagens ?? []).every(x => texto(x, 200))) return `${onde}: imagens é lista de nomes de anexo`
  if (!lista(e.anexos, 20) || !(e.anexos ?? []).every(x => texto(x, 200))) return `${onde}: anexos é lista de nomes de anexo`
  return null
}

function validarSecao(s, onde) {
  if (!s || typeof s !== "object" || Array.isArray(s)) return `${onde}: esperado um objeto`
  const fora = soChaves(s, ["titulo", "texto", "cor", "lista", "contatos", "imagens"], onde)
  if (fora) return fora
  if (!texto(s.titulo, 200) || !s.titulo.trim()) return `${onde}: falta o título`
  if (!opcional(s.texto, 10000)) return `${onde}: texto longo demais`
  if (s.cor !== undefined && s.cor !== null && !CORES.includes(s.cor)) return `${onde}: cor deve ser uma de ${CORES.join(", ")}`
  if (!lista(s.lista, 50) || !(s.lista ?? []).every(x => texto(x, 500))) return `${onde}: lista é lista de textos`
  if (!lista(s.imagens, 20) || !(s.imagens ?? []).every(x => texto(x, 200))) return `${onde}: imagens é lista de nomes de anexo`
  if (!lista(s.contatos, 30)) return `${onde}: contatos demais`
  for (const [i, c] of (s.contatos ?? []).entries()) { const e = validarContato(c, `${onde}, contato ${i + 1}`); if (e) return e }
  return null
}

/** Uma página de orientação (crachá ou visita). Mensagem do primeiro problema, ou null. */
export function validarPagina(d) {
  const fora = soChaves(d, ["titulo", "subtitulo", "aviso", "capa", "logo", "etapas", "secoes", "anexos", "endereco", "contato", "formularioVisita"], "página")
  if (fora) return fora
  if (d.titulo !== undefined && (!texto(d.titulo, 200) || !d.titulo.trim())) return "título não pode ficar vazio"
  if (!opcional(d.subtitulo, 1000) || !opcional(d.aviso, 2000) || !opcional(d.capa, 200) || !opcional(d.logo, 200)) return "subtítulo, aviso, capa e logo são texto"
  if (!lista(d.etapas, 30)) return "etapas: no máximo 30"
  for (const [i, e] of (d.etapas ?? []).entries()) { const m = validarEtapa(e, `etapa ${i + 1}`); if (m) return m }
  if (!lista(d.secoes, 40)) return "seções: no máximo 40"
  for (const [i, s] of (d.secoes ?? []).entries()) { const m = validarSecao(s, `seção ${i + 1}`); if (m) return m }
  if (!lista(d.anexos, 50)) return "anexos: no máximo 50"
  for (const [i, a] of (d.anexos ?? []).entries()) {
    if (!a || typeof a !== "object" || soChaves(a, ["nome", "titulo"], "anexo") || !texto(a.nome, 200) || !a.nome || !opcional(a.titulo, 200)) return `anexo ${i + 1}: precisa de nome (arquivo) e título`
  }
  if (d.endereco !== undefined && d.endereco !== null) {
    const e = d.endereco
    if (!e || typeof e !== "object" || soChaves(e, ["texto", "mapa"], "endereço") || !opcional(e.texto, 500) || !opcional(e.mapa, 500)) return "endereço: texto e mapa (link)"
    if (e.mapa && !/^https:\/\//.test(e.mapa)) return "endereço: o mapa precisa ser um link https"
  }
  if (d.contato !== undefined && d.contato !== null) { const m = validarContato(d.contato, "contato"); if (m) return m }
  if (d.formularioVisita !== undefined && d.formularioVisita !== null && typeof d.formularioVisita !== "boolean") return "formularioVisita: verdadeiro ou falso"
  return null
}

/** Padrões do pedido no Zeev: quem abre (nome, matrícula), aprovadores e tipo da EPI. */
export function validarPadroesZeev(d) {
  const fora = soChaves(d, ["nomeSolicitante", "matricula", "aprovador1", "aprovador2", "tipoEpi", "centroCusto", "ultimoCentroCusto", "opcoesEpi"], "padrões do Zeev")
  if (fora) return fora
  for (const k of ["nomeSolicitante", "matricula", "aprovador1", "aprovador2", "tipoEpi", "centroCusto", "ultimoCentroCusto"]) if (!opcional(d[k], 400)) return `${k}: texto curto`
  // 08/12/2026: opções do tipo da EPI (o Zeev não deixa ler a lista): até 20, texto curto
  if (d.opcoesEpi !== undefined && (!Array.isArray(d.opcoesEpi) || d.opcoesEpi.length > 20 || d.opcoesEpi.some(o => typeof o !== "string" || o.length > 200))) return "opcoesEpi: lista de até 20 textos curtos"
  return null
}

/** As opções do tipo da EPI que a página pública pode mostrar (só elas dos padrões): sem vazias nem repetidas. */
export const opcoesEpiPublicas = padroes =>
  [...new Set((Array.isArray(padroes?.opcoesEpi) ? padroes.opcoesEpi : []).filter(o => typeof o === "string").map(o => o.trim()).filter(Boolean))]

/** Os centros de custo dos padrões: um ou vários, separados por ponto e vírgula, vírgula ou linha. */
export const listaCentrosCusto = texto => String(texto ?? "").split(/[;,\n]/).map(s => s.trim()).filter(Boolean)

/**
 * Centro de custo do pedido (só com refeição): o que o pedido já usou, senão o próximo da lista depois do último
 * usado. Com dois na lista, os pedidos alternam entre eles. "" se a lista está vazia.
 */
export function centroDoPedido(pedido, padroes) {
  if (!pedido?.refeicao) return undefined
  if (pedido.centroCusto) return pedido.centroCusto
  const lista = listaCentrosCusto(padroes?.centroCusto)
  if (!lista.length) return ""
  return lista[(lista.indexOf(padroes?.ultimoCentroCusto ?? "") + 1) % lista.length]
}

/** Validador da coleção "orientacoes": o id decide o formato (página ou padrões do Zeev). */
export function validarOrientacao(dados, id) {
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) return "esperado um objeto"
  const { id: _id, criadoEm: _c, atualizadoEm: _a, ...resto } = dados
  const alvo = id ?? _id
  if (alvo !== undefined && !ID_ORIENTACOES.includes(alvo)) return "Só existem as páginas de crachá e de visita"
  return alvo === ID_PADROES_ZEEV ? validarPadroesZeev(resto) : validarPagina(resto)
}

/** O que a página pública mostra: só os campos de conteúdo, nunca carimbos internos. */
export function paginaPublica(reg) {
  if (!reg) return null
  const { titulo, subtitulo, aviso, capa, logo, etapas, secoes, anexos, endereco, contato, formularioVisita, atualizadoEm } = reg
  return { titulo, subtitulo, aviso, capa, logo, etapas: etapas ?? [], secoes: secoes ?? [], anexos: anexos ?? [], endereco, contato, formularioVisita: !!formularioVisita, atualizadoEm }
}

// --- pedido de visita (formulário público) ---------------------------------------------------------------

const limpo = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max)

/** Data AAAA-MM-DD válida no calendário. */
function dataValida(s) {
  if (!RE_DATA.test(s)) return false
  const d = new Date(`${s}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** CPF com os dois dígitos verificadores certos: devolve só os 11 números, ou "" se não vale. */
export function cpfValido(texto) {
  const d = String(texto ?? "").replace(/\D/g, "")
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return ""
  const dv = n => {
    let soma = 0
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i)
    const r = (soma * 10) % 11
    return r === 10 ? 0 : r
  }
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]) ? d : ""
}
export const cpfFormatado = d => `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`

/**
 * Confere e normaliza o que veio do formulário público. Lança ErroValidacao com a mensagem para o visitante.
 * hoje: AAAA-MM-DD (a visita não pode ser no passado). opcoesEpi: as dos padrões; com opções, o tipo da EPI é obrigatório.
 * Desde 08/12/2026 não há dados de quem pede: o contato são os emails dos visitantes.
 */
export function normalizarPedidoVisita(corpo, { hoje, opcoesEpi = [] }) {
  const c = corpo && typeof corpo === "object" ? corpo : {}
  const empresa = limpo(c.empresa, 200)
  if (!empresa) throw new ErroValidacao("Informe a empresa ou instituição")
  const tipoEpi = limpo(c.tipoEpi, 200)
  if (opcoesEpi.length && !opcoesEpi.includes(tipoEpi)) throw new ErroValidacao("Escolha o tipo da EPI")
  const dataInicio = limpo(c.dataInicio, 10)
  const dataFim = limpo(c.dataFim, 10) || dataInicio
  if (!dataValida(dataInicio)) throw new ErroValidacao("Informe a data da visita")
  if (!dataValida(dataFim) || dataFim < dataInicio) throw new ErroValidacao("A data de fim não pode ser antes da de início")
  if (dataInicio < hoje) throw new ErroValidacao("A data da visita já passou")
  const horarioEntrada = limpo(c.horarioEntrada, 5)
  const horarioSaida = limpo(c.horarioSaida, 5)
  if (!RE_HORA.test(horarioEntrada) || !RE_HORA.test(horarioSaida)) throw new ErroValidacao("Informe os horários de entrada e de saída (HH:MM)")
  if (horarioSaida <= horarioEntrada && dataFim === dataInicio) throw new ErroValidacao("O horário de saída precisa ser depois do de entrada")
  const motivo = String(c.motivo ?? "").trim().slice(0, 1500)
  if (!motivo) throw new ErroValidacao("Conte o motivo da visita")
  if (!Array.isArray(c.visitantes) || !c.visitantes.length) throw new ErroValidacao("Inclua pelo menos um visitante")
  if (c.visitantes.length > 20) throw new ErroValidacao("No máximo 20 visitantes por pedido")
  const visitantes = c.visitantes.map((v, i) => {
    const n = `Visitante ${i + 1}`
    const nome = limpo(v?.nome, 200)
    if (nome.split(" ").length < 2) throw new ErroValidacao(`${n}: informe o nome completo`)
    const nascimento = limpo(v?.nascimento, 10)
    if (!dataValida(nascimento) || nascimento >= hoje || nascimento < "1900-01-01") throw new ErroValidacao(`${n}: data de nascimento inválida`)
    const email = limpo(v?.email, 200).toLowerCase()
    if (!RE_EMAIL.test(email)) throw new ErroValidacao(`${n}: email inválido`)
    const estrangeiro = v?.estrangeiro === true
    // o Acesso Visitantes do Zeev pede CPF de brasileiro e passaporte ou RNE de estrangeiro
    const documento = estrangeiro ? limpo(v?.documento, 30).toUpperCase() : cpfValido(v?.documento)
    if (!estrangeiro && !documento) throw new ErroValidacao(`${n}: CPF inválido`)
    if (estrangeiro && !/^[A-Z0-9.\- ]{4,30}$/.test(documento)) throw new ErroValidacao(`${n}: informe o número do passaporte ou do RNE`)
    return { nome, nascimento, estrangeiro, documento, email }
  })
  return { empresa, ...(opcoesEpi.length ? { tipoEpi } : {}), dataInicio, dataFim, horarioEntrada, horarioSaida, refeicao: c.refeicao === true, internet: c.internet === true, motivo, visitantes, estado: "novo" }
}

/** Validador da coleção "visitas" (edição pela tela interna: estado, observação e correções). */
export function validarVisita(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return "esperado um objeto"
  const fora = soChaves(d, ["id", "criadoEm", "atualizadoEm", "empresa", "solicitante", "suspeito", "tipoEpi", "dataInicio", "dataFim", "horarioEntrada", "horarioSaida", "refeicao", "internet", "motivo", "visitantes", "estado", "obs", "zeev", "centroCusto"], "pedido de visita")
  if (fora) return fora
  if (d.estado !== undefined && !ESTADOS_VISITA.includes(d.estado)) return `estado deve ser um de ${ESTADOS_VISITA.join(", ")}`
  if (!opcional(d.obs, 2000)) return "obs: texto"
  // preparado = aberto no Zeev, aguardando envio e liberação; liberado = o gestor liberou (08/12/2026)
  if (d.zeev !== undefined && d.zeev !== null) {
    const z = d.zeev
    if (typeof z !== "object" || Array.isArray(z) || soChaves(z, ["preparadoEm", "liberadoEm"], "zeev") || !opcional(z.preparadoEm, 40) || !opcional(z.liberadoEm, 40)) return "zeev: preparadoEm e liberadoEm são datas em texto"
  }
  if (d.suspeito !== undefined && typeof d.suspeito !== "boolean") return "suspeito: verdadeiro ou falso"
  if (!opcional(d.tipoEpi, 200)) return "tipoEpi: texto curto"
  return null
}

const br = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

/** O pedido de visita no formato do zeev_preencher (processo visitantes). Lança ErroValidacao se faltar padrão. */
export function montarVisitaZeev(pedido, padroes) {
  const p = padroes ?? {}
  for (const [k, rotulo] of [["nomeSolicitante", "seu nome"], ["matricula", "sua matrícula"], ["aprovador1", "o aprovador"], ["tipoEpi", "o tipo da EPI"]])
    if (!String(k === "tipoEpi" ? pedido.tipoEpi || p.tipoEpi : p[k] ?? "").trim()) throw new ErroValidacao(`Preencha ${rotulo} nos padrões do Zeev (aba Orientações, Pedidos de visita)`)
  const centro = centroDoPedido(pedido, p)
  if (pedido.refeicao && !centro) throw new ErroValidacao("Com refeição o Zeev pede o centro de custo: preencha nos padrões do Zeev (aba Orientações, Pedidos de visita)")
  // pedido novo: emails dos visitantes; pedido antigo (com solicitante) mantém o contato dele
  const contato = pedido.solicitante
    ? [pedido.solicitante.nome, pedido.solicitante.email, pedido.solicitante.telefone].filter(Boolean).join(", ")
    : [...new Set((pedido.visitantes ?? []).map(v => v.email).filter(Boolean))].join(", ")
  const motivo = `${pedido.motivo}\n\nEmpresa: ${pedido.empresa}\nContato: ${contato}`
  const valores = {
    nome_solicitante: p.nomeSolicitante.trim(),
    matricula: p.matricula.trim(),
    aprovador1: p.aprovador1.trim(),
    ...(String(p.aprovador2 ?? "").trim() ? { aprovador2: p.aprovador2.trim() } : {}),
    tipo_acesso: "Visitantes",
    data_inicio: br(pedido.dataInicio),
    data_fim: br(pedido.dataFim),
    horario_entrada: pedido.horarioEntrada,
    horario_saida: pedido.horarioSaida,
    refeicao: pedido.refeicao ? "Sim" : "Não",
    ...(pedido.refeicao ? { centro_custo: centro } : {}),
    internet: pedido.internet ? "Internet Visitante" : "Não",
    tipo_epi: String(pedido.tipoEpi || p.tipoEpi).trim(),
    motivo,
  }
  const linhas = (pedido.visitantes ?? []).map(v => ({
    nome: v.nome, nascimento: br(v.nascimento), estrangeiro: v.estrangeiro ? "Sim" : "Não",
    ...(v.estrangeiro ? { passaporte: v.documento ?? "" } : { cpf: v.documento ? cpfFormatado(v.documento) : "" }),
    email: v.email,
  }))
  return { processo: "visitantes", valores, linhas }
}

// --- limite do formulário público ----------------------------------------------------------------------

/**
 * Limite de pedidos por origem (IP) e no total, em janela deslizante. Guardado em memória: some no reinício,
 * o que basta contra abuso casual (o formulário só grava um pedido para o usuário conferir).
 */
export function criarLimite({ porOrigem = 5, total = 60, janelaMs = 3600000, agora = Date.now } = {}) {
  const vezes = new Map()
  let todas = []
  return {
    /** true = pode; false = passou do limite. Só conta quando pode. */
    tentar(origem) {
      const t = agora()
      todas = todas.filter(x => t - x < janelaMs)
      const daOrigem = (vezes.get(origem) ?? []).filter(x => t - x < janelaMs)
      if (daOrigem.length >= porOrigem || todas.length >= total) { vezes.set(origem, daOrigem); return false }
      daOrigem.push(t)
      todas.push(t)
      vezes.set(origem, daOrigem)
      if (vezes.size > 5000) for (const [k, v] of vezes) if (!v.some(x => t - x < janelaMs)) vezes.delete(k)
      return true
    },
  }
}

/** IP de quem pediu: atrás do proxy da nuvem, o primeiro do X-Forwarded-For; no PC, o do socket. */
export function origemDoPedido(req, { atrasDeProxy }) {
  const xff = atrasDeProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() : ""
  return xff || req.socket?.remoteAddress || "?"
}
