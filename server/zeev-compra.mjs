// Nova compra no Zeev pela Central (03/12/2026). Pedido do usuário: "eu escrever apenas qual ou quais itens
// comprar, qtd e valor, e vc fazer o resto", com a justificativa no padrão combinado, "de forma toda
// independente do Claude". Aqui: a parte determinística da RC-CAPEX (campos fixos, bloco final, preço, datas),
// os textos pela IA da Central (Groq, com texto modelo se ela falhar) e a validação e o preenchimento pelo
// código do MCP do Zeev (preencher.mjs), que abre o Chrome visível e PARA antes do envio. Nunca envia.

import crypto from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { ErroConflito, ErroValidacao, gravarAtomico } from "./armazem.mjs"
import { obterConfig } from "./config.mjs"
import { semTravessao } from "./ia.mjs"

// --- partes puras -------------------------------------------------------------------------------------

/** "1.500,50", "1500.5", "R$ 2.000" ou número: o valor; null se não for número maior que zero. */
export function lerValorBR(v) {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null
  let t = String(v ?? "").replace(/R\$/gi, "").replace(/\s/g, "")
  if (!t) return null
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".")
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "")
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null
  const n = Number(t)
  return n > 0 ? n : null
}

const fmtPreco = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtQtd = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3, useGrouping: false })
/** Quantidade no formato do formulário (pt-BR): 1,5 e não 1.5. */
export const qtdZeev = n => fmtQtd.format(n)
/** Preço no formato do formulário do Zeev: 500.000,00. */
export const precoZeev = n => fmtPreco.format(n)

/** Até 40 caracteres, cortando na última palavra inteira (descrição da linha de serviço no Zeev). */
export function cortar40(s) {
  const t = String(s ?? "").replace(/\s+/g, " ").trim()
  if (t.length <= 40) return t
  const espaco = t.slice(0, 41).lastIndexOf(" ")
  return (espaco > 0 ? t.slice(0, espaco) : t.slice(0, 40)).replace(/[\s,;:.-]+$/, "")
}

/** O bloco que fecha toda justificativa (combinado com o usuário em 02/12/2026): nunca "Solicitante". */
export const blocoFinal = ({ projeto, pep, consultor }) => `Projeto : ${projeto}\nPEP : ${pep}\nConsultor : ${consultor}`

/** PEP até o último nível (o robô do SAP recusa sem ele), ex.: 000-X.00.0.00000.000.00. */
export const pepCompleto = pep => String(pep ?? "").trim().split(".").length >= 6

/** Mesma normalização de src/lib/vinculos.ts (normalizarPep). */
const normalizarPep = pep => String(pep ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "")

/**
 * O PEP da compra (revisão de 03/12/2026): o projeto fica cadastrado com o PEP raiz (é por ele que o financeiro
 * acha os PEPs e as RCs no SAP), e a compra vai num PEP folha, até o último nível, debaixo dessa raiz.
 */
export function pepDaCompra(projeto, pep) {
  const t = String(pep ?? "").trim()
  if (!pepCompleto(t)) throw new ErroValidacao("Informe o PEP completo da compra, até o último nível (ex.: 000-X.00.0.00000.000.00)")
  const raizes = [projeto?.pep, ...(projeto?.pepsFilhos ?? [])].map(normalizarPep).filter(Boolean)
  if (!raizes.some(r => normalizarPep(t).startsWith(r))) throw new ErroValidacao(`O PEP ${t} não é deste projeto`)
  return t
}

/** Final do PEP folha (estrutura do SAP): 01 Engenharia, 02 Materiais, 03 Equipamentos, 04 Serviços, 05 Gerenciamento. */
export const FINAIS_SERVICO = ["01", "04", "05"]

const CHAVES_DATAS = ["data_remessa", "inicio_servico", "termino_servico"]
/** Só as três datas, em dd/mm/aaaa (o resto dos valores é da Central). */
export function conferirDatas(datas) {
  const ok = {}
  for (const [k, v] of Object.entries(datas ?? {})) {
    if (!CHAVES_DATAS.includes(k)) throw new ErroValidacao(`Data desconhecida: ${k}`)
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(String(v))) throw new ErroValidacao(`Data inválida em ${k}: use dd/mm/aaaa`)
    ok[k] = String(v)
  }
  return ok
}

const TIPO_REQ = { servico: "ZRSV", equipamento: "ZRDT" }
/** Campos do formulário que vêm da tela Padrões, por tipo: [cabeçalho, linha]. No serviço, por empresa (contrato). */
const DOS_PADROES = {
  servico: [["gestor_tecnico", "conta_contabil", "grupo_mercadoria", "gestor_contrato", "orgao", "atividade", "processo_area", "organizacao_compra"], ["codigo_servico", "contrato_sap", "projeto"]],
  equipamento: [["gestor_tecnico", "conta_contabil", "organizacao_compra"], ["projeto"]],
}

function maisDias(iso, dias) {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}
const br = iso => iso.split("-").reverse().join("/")
/** Datas padrão: remessa e início em hoje + 30 dias, término 90 dias depois do início. */
export function datasPadrao(hoje) {
  const inicio = maisDias(hoje, 30)
  return { data_remessa: br(inicio), inicio_servico: br(inicio), termino_servico: br(maisDias(inicio, 90)) }
}

const soPreenchidos = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ""))

/** A RC-CAPEX pronta para o zeev_preencher (valores e linhas pelas chaves do processos/rc-capex.json). */
/** Os padrões do serviço vêm da empresa escolhida; com uma empresa só, ela vale sem escolher. */
export function padroesDoTipo(padroes, tipo, contrato) {
  if (tipo !== "servico") return padroes?.equipamento ?? {}
  const lista = padroes?.servicos ?? []
  const nome = String(contrato ?? "").trim().toLowerCase()
  const achada = nome ? lista.find(c => c.nome.toLowerCase() === nome) : lista.length === 1 ? lista[0] : undefined
  if (!achada) throw new ErroValidacao(lista.length ? "Escolha a empresa do serviço" : "Cadastre a empresa do serviço em Padrões da compra")
  return achada
}

export function montarRc({ tipo, contrato, itens, projeto, padroes, textos, consultor, hoje, datas }) {
  const pad = padroesDoTipo(padroes, tipo, contrato)
  const [cab, lin] = DOS_PADROES[tipo]
  const valores = soPreenchidos({
    tipo_requisicao: TIPO_REQ[tipo],
    tipo_projeto: "Carteira de engenharia",
    centro: "4901",
    grupo_compradores: "G31",
    ...Object.fromEntries(cab.map(k => [k, pad[k]])),
    ...(tipo === "servico" ? { organizacao_compra: pad.organizacao_compra || "CR11" } : {}),
    ...datasPadrao(hoje),
    ...(datas ?? {}),
    justificativa: `${textos.justificativa.trim()}\n\n${blocoFinal({ projeto: projeto.nome, pep: projeto.pep, consultor })}`,
  })
  const linhas = itens.map((it, i) => soPreenchidos({
    ...(tipo === "servico" ? { codigo_servico: pad.codigo_servico, descricao: textos.descricoes[i] ?? cortar40(it.descricao) } : { codigo_material: it.codigoMaterial }),
    quantidade: qtdZeev(it.quantidade),
    preco: precoZeev(it.valor),
    moeda: "BRL",
    ...Object.fromEntries(lin.filter(k => k !== "codigo_servico").map(k => [k, pad[k]])),
    elemento_pep: projeto.pep,
  }))
  return { processo: "rc-capex", valores, linhas }
}

/** Pedido à IA da Central: só JSON com a justificativa e uma descrição curta por item. */
export function pedidoTextos({ tipo, itens, projeto, observacao }) {
  const oQue = tipo === "servico" ? "contratação de serviço" : "compra de equipamento ou material"
  return [
    `Escreva o texto de uma requisição de compra (${oQue}) de uma fábrica de celulose, para o sistema de compras. Responda SOMENTE com um JSON:`,
    '{"justificativa":"...","descricoes":["...", "..."]}',
    "Regras:",
    "- Português do Brasil, técnico e objetivo, sem gírias. A justificativa tem de 3 a 6 frases: o que é, para que serve no projeto e por que é necessário agora.",
    "- Não invente fornecedor, norma, tag, quantidade, prazo ou dado que não esteja nos itens ou na observação.",
    "- Não invente motivo (falha, defeito, substituição, equipamento indisponível, risco, urgência, parada): use só o motivo da observação. Se não houver observação, diga apenas o que é e para que serve no projeto.",
    "- Não repita valores nem quantidades (já vão nas linhas da requisição).",
    "- Não escreva nome do projeto, PEP, consultor nem solicitante: isso é acrescentado depois.",
    "- descricoes: uma por item, na mesma ordem, com no máximo 40 caracteres cada, sem ponto final.",
    "- Sem travessão e sem emoji.",
    "",
    `Projeto: ${projeto.nome}`,
    "Itens:",
    ...itens.map((it, i) => `${i + 1}. ${it.descricao}`),
    ...(observacao ? ["", `Observação do usuário: ${observacao}`] : []),
  ].join("\n")
}

/** Lê a resposta da IA; lança se não houver justificativa. Descrição que faltar vem do item, cortada. */
export function lerTextos(resposta, itens) {
  const limpo = String(resposta ?? "").replace(/^\s*```[a-z]*\s*/i, "").replace(/\s*```\s*$/, "")
  const ini = limpo.indexOf("{")
  const fim = limpo.lastIndexOf("}")
  if (ini < 0 || fim < ini) throw new Error("A IA não respondeu no formato combinado")
  const j = JSON.parse(limpo.slice(ini, fim + 1))
  const justificativa = semTravessao(String(j.justificativa ?? "")).trim()
  if (!justificativa) throw new Error("A IA respondeu sem a justificativa")
  const descricoes = itens.map((it, i) => cortar40(semTravessao(String(j.descricoes?.[i] ?? "")).replace(/\.$/, "") || it.descricao))
  return { justificativa, descricoes }
}

/** Texto sem IA (a IA fora do ar ou sem chave): simples, mas no padrão. */
export function textoModelo(tipo, itens, projeto) {
  const lista = itens.map(it => it.descricao.trim()).join(", ")
  return {
    justificativa: `${tipo === "servico" ? "Contratação" : "Aquisição"} de ${lista} para o projeto ${projeto.nome}.`,
    descricoes: itens.map(it => cortar40(it.descricao)),
  }
}

// --- padrões da compra (dados/zeev/padroes-compra.json) --------------------------------------------------

const dirMcpZeev = () => process.env.ZEEV_MCP_DIR ?? obterConfig().mcps.zeev

/** Chaves do formulário rc-capex (processos/rc-capex.json do MCP): o que a tela Padrões aceita. */
async function chavesDoMcp() {
  const m = JSON.parse(await fs.readFile(path.join(dirMcpZeev(), "processos", "rc-capex.json"), "utf8"))
  const todos = [...m.campos, ...(m.quando ?? []).flatMap(q => q.campos), ...(m.tabelas ?? []).flatMap(t => t.campos)]
  return [...new Set(todos.map(c => c.chave))]
}

/** inicial: JSON dos padrões (variável ZEEV_PADROES_COMPRA; na nuvem) usado enquanto não houver o arquivo. */
export function criarPadroesCompra({ dados, chaves, inicial = process.env.ZEEV_PADROES_COMPRA }) {
  const arquivo = path.join(dados, "zeev", "padroes-compra.json")
  let lista = chaves
  const aceitas = async () => (lista ??= await chavesDoMcp())
  return {
    async ler() {
      try {
        let j
        try { j = JSON.parse(await fs.readFile(arquivo, "utf8")) } catch (e) {
          if (e.code !== "ENOENT" || !inicial) throw e
          try { j = JSON.parse(inicial) } catch { return { servicos: [], equipamento: {} } }
        }
        // o arquivo antigo tinha um serviço só: vira uma empresa
        const servicos = Array.isArray(j.servicos) ? j.servicos : j.servico ? [{ nome: "Serviço", final: "04", ...j.servico }] : []
        return { servicos, equipamento: j.equipamento ?? {} }
      } catch (e) {
        if (e.code === "ENOENT") return { servicos: [], equipamento: {} }
        throw e
      }
    },
    async gravar(p) {
      const ok = await aceitas()
      const campos = o => {
        const r = {}
        for (const [k, v] of Object.entries(o ?? {})) {
          if (!ok.includes(k)) throw new ErroValidacao(`Campo desconhecido: ${k}`)
          if (String(v ?? "").trim()) r[k] = String(v).trim()
        }
        return r
      }
      const vistos = new Set()
      const servicos = (Array.isArray(p?.servicos) ? p.servicos : []).map((c, i) => {
        const { nome, final, ...resto } = c ?? {}
        const n = String(nome ?? "").trim()
        if (!n) throw new ErroValidacao(`Dê um nome à empresa ${i + 1}`)
        if (vistos.has(n.toLowerCase())) throw new ErroValidacao(`Empresa repetida: ${n}`)
        vistos.add(n.toLowerCase())
        if (!FINAIS_SERVICO.includes(String(final))) throw new ErroValidacao(`Final do PEP inválido em ${n}`)
        return { nome: n, final: String(final), ...campos(resto) }
      })
      const limpo = { servicos, equipamento: campos(p?.equipamento) }
      await gravarAtomico(arquivo, limpo)
      return limpo
    },
  }
}

// --- o serviço: textos, validar e preencher -------------------------------------------------------------

/** O preencher repetido em 2 min abriria outra janela com a mesma compra. */
export const REPETIR_MS = 120000
export const SESSAO_VENCIDA = 'A sessão do Zeev venceu: no PC do trabalho rode "node login-manual.mjs" na pasta do MCP do Zeev e tente de novo'

class ErroRepetido extends ErroConflito {
  constructor() {
    super(undefined)
    this.message = "Esta compra acabou de ser aberta no Zeev. Confira a janela do Chrome no PC antes de abrir de novo."
  }
}

const importarPadrao = () => import(pathToFileURL(path.join(dirMcpZeev(), "preencher.mjs")).href)

/** Itens conferidos e com números (lança ErroValidacao citando a linha). */
function conferirItens(tipo, itens) {
  if (!TIPO_REQ[tipo]) throw new ErroValidacao("Tipo de compra inválido")
  if (!Array.isArray(itens) || !itens.length) throw new ErroValidacao("Informe pelo menos um item")
  return itens.map((it, i) => {
    const n = `Item ${i + 1}`
    const descricao = String(it?.descricao ?? "").replace(/\s+/g, " ").trim()
    if (!descricao) throw new ErroValidacao(`${n}: falta a descrição`)
    const quantidade = lerValorBR(it?.quantidade)
    if (quantidade === null) throw new ErroValidacao(`${n}: quantidade inválida`)
    const valor = lerValorBR(it?.valor)
    if (valor === null) throw new ErroValidacao(`${n}: valor inválido`)
    const codigoMaterial = String(it?.codigoMaterial ?? "").trim()
    if (tipo === "equipamento" && !codigoMaterial) throw new ErroValidacao(`${n}: falta o código do material SAP`)
    return { descricao, quantidade, valor, ...(codigoMaterial ? { codigoMaterial } : {}) }
  })
}

const traduzirErro = e => (/sess[aã]o|login|captcha/i.test(e?.message ?? "") ? new Error(SESSAO_VENCIDA) : e)
const conferirRc = rc => { if (rc?.processo !== "rc-capex") throw new ErroValidacao("Só RC-CAPEX passa por aqui") }

/**
 * perguntar: a IA da Central (só o Groq: a compra não usa o Claude). importarMcp: o preencher.mjs do MCP do Zeev.
 * padroes: criarPadroesCompra. consultor: o nome do bloco final.
 */
export function criarZeevCompra({ perguntar, importarMcp = importarPadrao, padroes, consultor, agora = Date.now, hoje = () => new Date().toISOString().slice(0, 10) }) {
  const abertas = new Map() // hash da RC -> quando foi aberta no Zeev
  const mcp = async () => (await importarMcp()).prepararOuPreencher
  return {
    /** Monta a RC: itens conferidos, textos pela IA (ou o modelo) e os campos fixos e dos padrões. */
    async gerar({ projeto: cadastro, pep, tipo, contrato, itens, observacao, datas }) {
      if (!cadastro?.nome) throw new ErroValidacao("Projeto não encontrado")
      // o PEP do bloco e das linhas é o folha escolhido; o cadastro do projeto fica com a raiz
      const projeto = { ...cadastro, pep: pepDaCompra(cadastro, pep ?? cadastro.pep) }
      const ok = conferirItens(tipo, itens)
      const datasOk = conferirDatas(datas)
      let textos, motorTexto = "ia", avisoTexto
      try {
        textos = lerTextos(await perguntar(pedidoTextos({ tipo, itens: ok, projeto, observacao: String(observacao ?? "").trim() })), ok)
      } catch (e) {
        textos = textoModelo(tipo, ok, projeto)
        motorTexto = "modelo"
        avisoTexto = `Texto modelo: a IA não respondeu (${String(e?.message ?? e).slice(0, 200)})`
      }
      const rc = montarRc({ tipo, itens: ok, projeto, padroes: await padroes.ler(), textos, consultor, hoje: hoje(), datas: datasOk, contrato })
      return { rc, textos, motorTexto, ...(avisoTexto ? { avisoTexto } : {}) }
    },
    /**
     * A RC que volta da tela é a que a Central montou para este projeto? (A tela só edita o texto, as descrições
     * e as datas; o PEP, o bloco final e os campos fixos são da Central.)
     */
    conferir(rc, { projeto, pep }) {
      conferirRc(rc)
      const p = pepDaCompra(projeto, pep)
      const v = rc.valores ?? {}
      const tipo = Object.keys(TIPO_REQ).find(t => TIPO_REQ[t] === v.tipo_requisicao)
      if (!tipo) throw new ErroValidacao("Tipo de compra inválido")
      const fixos = { tipo_projeto: "Carteira de engenharia", centro: "4901", grupo_compradores: "G31" }
      for (const [k, val] of Object.entries(fixos)) if (v[k] !== val) throw new ErroValidacao(`O campo ${k} é fixo da Central`)
      conferirDatas(Object.fromEntries(CHAVES_DATAS.filter(k => k in v).map(k => [k, v[k]])))
      const bloco = blocoFinal({ projeto: projeto.nome, pep: p, consultor })
      const j = String(v.justificativa ?? "")
      if (!j.endsWith(`\n\n${bloco}`) || !j.slice(0, -bloco.length).trim()) throw new ErroValidacao("A justificativa perdeu o bloco final (Projeto / PEP / Consultor)")
      if (!Array.isArray(rc.linhas) || !rc.linhas.length) throw new ErroValidacao("Informe pelo menos um item")
      rc.linhas.forEach((l, i) => { if (l?.elemento_pep !== p) throw new ErroValidacao(`Item ${i + 1}: o PEP da linha não é o da compra`) })
      return rc
    },
    /** Lê o formulário ao vivo no Zeev e confere os valores (não abre janela). */
    async validar(rc) {
      conferirRc(rc)
      try {
        const r = await (await mcp())({ processo: rc.processo, valores: rc.valores, linhas: rc.linhas, confirmado: false })
        return { ok: r.ok, erros: r.erros ?? [], avisos: [...(r.avisos ?? []), ...(r.aviso_versao ? [r.aviso_versao] : [])], resumo: r.resumo ?? [] }
      } catch (e) { throw traduzirErro(e) }
    },
    /** Abre o Chrome no PC com o formulário preenchido e PARA: quem envia é o usuário. */
    async preencher(rc) {
      conferirRc(rc)
      const chave = crypto.createHash("sha1").update(JSON.stringify(rc)).digest("hex")
      const antes = abertas.get(chave)
      if (antes !== undefined && (antes === Infinity || agora() - antes < REPETIR_MS)) throw new ErroRepetido()
      abertas.set(chave, Infinity) // em andamento: o Chrome pode levar minutos
      try {
        const r = await (await mcp())({ processo: rc.processo, valores: rc.valores, linhas: rc.linhas, confirmado: true })
        if (r.etapa !== "preenchido") { abertas.delete(chave); return { ok: false, erros: r.erros ?? ["O Zeev recusou os valores"], preenchidos: [], vazios: [] } }
        abertas.set(chave, agora())
        return { ok: r.ok, preenchidos: r.preenchidos ?? [], vazios: r.vazios ?? [], aviso_final: r.aviso_final }
      } catch (e) {
        abertas.delete(chave)
        throw traduzirErro(e)
      }
    },
  }
}
