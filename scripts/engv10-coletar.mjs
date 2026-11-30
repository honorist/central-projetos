// Coleta direta do EngV10 (Firestore REST, só leitura), com o mesmo login do
// MCP do EngV10: variáveis de ambiente ENGV10_EMAIL e ENGV10_PASSWORD.
// Traz os FASTs em que o usuário é consultor/autor e os ligados a projetos da
// Central, com o business case completo, no formato de entrada do
// gravar-snapshot.mjs engv10.
//
// Uso: node scripts/engv10-coletar.mjs <saida.json> [--nome FULANO]   (sem --nome: o primeiro nome de pessoas.eu da configuração)

import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { criarArmazem } from "../server/armazem.mjs"
import { projetoAtivo } from "../server/projetos-ativos.mjs"
import { alertaSumidos, conferirSumidos, listarSumidos, resumoSumidos } from "./sumidos.mjs"
import { extrair, htmlParaTexto } from "./bc-engv10.mjs"
import { obterConfig, primeiroNome } from "../server/config.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const DADOS = process.env.CENTRAL_DADOS ?? path.resolve(AQUI, "..", "dados")

// projeto, chave web pública (a mesma que o site entrega a qualquer navegador) e banco vêm de
// firebase.engv10 da configuração; ENGV10_PROJECT_ID, ENGV10_API_KEY e ENGV10_DATABASE trocam sem mexer nela.
// Um lugar só: o cofre-teste.mjs importa apiKeyEngv10 daqui.
const fbEngv10 = () => obterConfig().firebase?.engv10 ?? {}
export function apiKeyEngv10() {
  const chave = process.env.ENGV10_API_KEY || fbEngv10().apiKey
  if (!chave) throw new Error("Falta firebase.engv10.apiKey em config/central.json (veja config/central.exemplo.json)")
  return chave
}
function baseEngv10() {
  const projeto = process.env.ENGV10_PROJECT_ID || fbEngv10().projeto
  if (!projeto) throw new Error("Falta firebase.engv10.projeto em config/central.json (veja config/central.exemplo.json)")
  const banco = process.env.ENGV10_DATABASE || fbEngv10().banco || "engv10"
  return `https://firestore.googleapis.com/v1/projects/${projeto}/databases/${banco}/documents`
}

async function login() {
  const { ENGV10_EMAIL: email, ENGV10_PASSWORD: password } = process.env
  if (!email || !password) throw new Error("Sem a senha do EngV10: grave em Integrações > Senhas dos sistemas (ou defina ENGV10_EMAIL e ENGV10_PASSWORD).")
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKeyEngv10()}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(30000),
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  })
  const j = await r.json()
  if (!r.ok) throw new Error(`Login EngV10: ${j.error?.message ?? r.status}`)
  return j.idToken
}

function fromValue(v) {
  if (!v || "nullValue" in v) return null
  if ("booleanValue" in v) return v.booleanValue
  if ("integerValue" in v) return Number(v.integerValue)
  if ("doubleValue" in v) return v.doubleValue
  if ("stringValue" in v) return v.stringValue
  if ("timestampValue" in v) return v.timestampValue
  if ("referenceValue" in v) return v.referenceValue.split("/documents/").pop()
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromValue)
  if ("mapValue" in v) return fromFields(v.mapValue.fields || {})
  return null
}
const fromFields = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, fromValue(v)]))
const docOut = d => ({ __id: d.name.split("/").pop(), ...fromFields(d.fields) })

async function get(tok, caminho, query = "") {
  const r = await fetch(`${baseEngv10()}${caminho}${query}`, { headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(30000) })
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`Firestore ${caminho} -> ${r.status}`)
  return r.json()
}

async function listar(tok, colecao) {
  const out = []
  let pagina = ""
  do {
    const j = await get(tok, `/${colecao}`, `?pageSize=300${pagina ? `&pageToken=${encodeURIComponent(pagina)}` : ""}`)
    out.push(...(j?.documents ?? []).map(docOut))
    pagina = j?.nextPageToken ?? ""
  } while (pagina)
  return out
}

const sem = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase()
const br = iso => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "")
const txt = v => (typeof v === "string" ? htmlParaTexto(v) : v === null || v === undefined ? "" : String(v))

/** Rótulos legíveis dos campos que o site mostra no FAST. */
const CAMPOS = [
  ["programa", "Programa"], ["pilarEstrategico", "Pilar estratégico"], ["category", "Categoria"],
  ["classificacaoProjeto", "Classificação"], ["engineeringConsultant", "Consultor de engenharia"],
  ["studyCoordinator", "Coordenador de estudo"], ["coordenador", "Coordenador"], ["manager", "Gerente"],
  ["authorName", "Autor"], ["managerArea", "Área"], ["modeloContabil", "Modelo contábil"],
  ["dataAbertura", "Data de abertura"], ["gravity", "Gravidade"], ["urgency", "Urgência"], ["time", "Tendência"],
  ["gutScore", "GUT score"], ["eap", "EAP"], ["engInicio", "Início engenharia"], ["engTermino", "Término engenharia"],
  ["equTermino", "Término equipamentos"], ["hasPreviousStudy", "Estudo anterior"],
]

// campo do documento pelo nome, sem ligar para maiúscula, espaço ou acento ("unitBRL" = "Unit BRL")
const chaveN = k => sem(k).replace(/[^A-Z0-9]/g, "")
const pega = (o, ...nomes) => {
  if (!o || typeof o !== "object") return undefined
  const alvo = nomes.map(chaveN)
  const e = Object.entries(o).find(([k]) => alvo.includes(chaveN(k)))
  return e?.[1]
}
const numero = v => (typeof v === "number" ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : undefined)
const r2 = v => Math.round(v * 100) / 100

/**
 * O orçamento do FAST (coleção "orcamento" do EngV10) como o portal mostra: grupos (linha com secao: true)
 * e os itens de cada um (qtde x unitário em R$), subtotal, contingência, reserva de riscos e total,
 * mais o total em US$ pelo câmbio do próprio orçamento. Exportado para teste.
 */
export function orcamentoDetalhado(doc) {
  const linhas = pega(doc, "linhas")
  if (!Array.isArray(linhas) || !linhas.length) return undefined
  const params = pega(doc, "params") ?? {}
  const grupos = []
  const grupoDe = g => {
    let x = grupos.find(y => y.grupo === g)
    if (!x) { x = { grupo: g, codigo: String(g ?? ""), descricao: `Grupo ${g ?? ""}`.trim(), itens: [], subtotal: 0 }; grupos.push(x) }
    return x
  }
  for (const l of linhas) {
    const g = pega(l, "grupo")
    if (pega(l, "secao") === true) { const x = grupoDe(g); x.codigo = String(pega(l, "codigo") ?? x.codigo); x.descricao = txt(pega(l, "descricao")) || x.descricao; continue }
    const qtde = numero(pega(l, "qtde", "quantidade", "qtd")) ?? 0
    const unitario = numero(pega(l, "unitBRL", "unitBrl", "precoUnitario", "valorUnitario", "valorUnit")) ?? 0
    const total = r2(qtde * unitario)
    grupoDe(g).itens.push({
      codigo: String(pega(l, "codigo") ?? ""), descricao: txt(pega(l, "descricao")), disciplina: txt(pega(l, "disciplina")) || undefined,
      unidade: txt(pega(l, "unidadeMedida", "unidade")) || undefined, qtde, unitario, total,
      ...(pega(l, "moeda") && pega(l, "moeda") !== "BRL" ? { moedaOrigem: pega(l, "moeda") } : {}),
    })
  }
  for (const x of grupos) x.subtotal = r2(x.itens.reduce((s, i) => s + i.total, 0))
  const usados = grupos.filter(x => x.itens.length)
  const subtotal = r2(usados.reduce((s, x) => s + x.subtotal, 0))
  const contingenciaPct = numero(pega(params, "contingenciaPct")) ?? numero(pega(doc, "contingenciaPct")) ?? 0
  const contingencia = r2(subtotal * contingenciaPct)
  const reservaRiscos = numero(pega(doc, "reservaRiscos")) ?? numero(pega(params, "reservaRiscos")) ?? 0
  const total = r2(subtotal + contingencia + reservaRiscos)
  const cambioUsd = numero(pega(pega(params, "cambio") ?? {}, "USD"))
  return {
    grupos: usados.map(({ grupo: _g, ...x }) => x), subtotal, contingenciaPct, contingencia, reservaRiscos, total,
    ...(cambioUsd ? { cambioUsd, totalUsd: r2(total / cambioUsd) } : {}),
    ...(pega(params, "aprovacao") ? { aprovacao: String(pega(params, "aprovacao")).slice(0, 10) } : {}),
    ...(numero(pega(params, "duracaoTotalMeses")) ? { duracaoMeses: numero(pega(params, "duracaoTotalMeses")) } : {}),
  }
}

const brl = v => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })

/** O mesmo orçamento em poucas linhas de texto (o que a busca e o resumo leem). */
function textoDoOrcamento(o) {
  return [
    ...o.grupos.map(g => `${g.codigo} ${g.descricao}: ${brl(g.subtotal)}`),
    `Subtotal: ${brl(o.subtotal)}`,
    ...(o.contingencia ? [`Contingência (${Math.round(o.contingenciaPct * 100)}%): ${brl(o.contingencia)}`] : []),
    ...(o.reservaRiscos ? [`Reserva de riscos: ${brl(o.reservaRiscos)}`] : []),
    `Total: ${brl(o.total)}${o.totalUsd ? ` (US$ ${o.totalUsd.toLocaleString("pt-BR", { maximumFractionDigits: 0 })} a R$ ${o.cambioUsd})` : ""}`,
  ].join("\n")
}

function orcamentoDe(det) {
  if (!det) return undefined
  return { valor: det.total, moeda: "BRL", status: det.contingencia ? `linhas + contingência de ${Math.round(det.contingenciaPct * 100)}%` : "soma das linhas do orçamento" }
}

export function montarFast(d, orc, nome) {
  const campos = {}
  for (const [k, rotulo] of CAMPOS) {
    const v = d[k]
    if (v === null || v === undefined || v === "" || v === false) continue
    campos[rotulo] = k === "dataAbertura" ? br(v) : v === true ? "sim" : txt(v)
  }
  const bc = extrair(d)
  // o orçamento vira tabela na tela (seção com "orcamento"); antes ia como o documento cru em texto
  const det = orcamentoDetalhado(orc)
  if (det) bc.secoes.push({ titulo: "Orçamento cadastrado (EngV10)", texto: textoDoOrcamento(det), orcamento: det })
  const ehMeu = [d.consultant, d.engineeringConsultant, d.estudoConsultor, d.bcAutores].some(x => sem(x).includes(nome))
  return {
    id: d.__id,
    numero: Number(d.code),
    titulo: txt(d.title),
    status: d.status,
    fase: d.bcEtapa || d.status,
    responsavel: d.manager ? `${d.manager} (gerente)` : d.responsavel,
    papelDoUsuario: ehMeu ? "Consultor de engenharia" : "vinculado a projeto da Central",
    area: txt(d.managerArea || d.area),
    criadoEm: br(d.dataAbertura || d.createdAt),
    atualizadoEm: br(d.updatedAt || d.lastUpdated),
    descricao: txt(d.resumoObjetivo || d.bcResumoObjetivo || d.synthesis),
    nota: typeof d.gut === "number" ? d.gut : undefined,
    orcamento: orcamentoDe(det),
    campos,
    businessCase: bc.secoes.length ? { status: d.bcEtapa || d.status, secoes: bc.secoes } : { status: "sem business case", secoes: [] },
  }
}

/** Lista em paralelo, com limite (os orçamentos eram lidos um a um: N+1 requisições em fila). */
async function emParalelo(lista, n, fn) {
  const out = new Array(lista.length)
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => { while (i < lista.length) { const k = i++; out[k] = await fn(lista[k]) } }))
  return out
}

/**
 * FAST que sumiu da lista (29/11/2026): lido pelo id. Não existe mais ou saiu do alvo (outro consultor,
 * projeto fora da Central): sai. Ainda é alvo: volta atualizado. Erro de leitura sobe. Exportado para teste.
 */
export function conferidorDeFastSumido(lerDoc, ehAlvo, montar) {
  return async velho => {
    const d = await lerDoc(velho.id)
    if (!d || !ehAlvo(d)) return { estado: "inexistente" }
    return { estado: "atual", item: await montar(d) }
  }
}

async function main(saida, flags) {
  const iNome = flags.indexOf("--nome")
  const nome = sem(iNome >= 0 ? flags[iNome + 1] : primeiroNome(obterConfig().pessoas.eu))
  const tok = await login()
  const fasts = await listar(tok, "fasts")
  const armazem = criarArmazem(DADOS)
  const { registros } = await armazem.listar("projetos")
  // só os FASTs de projeto ativo (29/11/2026): concluído/cancelado não roda a coleta
  const daCentral = new Set(registros.filter(projetoAtivo).map(p => p.fast).filter(Boolean).map(Number))
  const ehAlvo = d => [d.consultant, d.engineeringConsultant, d.estudoConsultor, d.bcAutores].some(x => sem(x).includes(nome)) || daCentral.has(Number(d.code))
  const alvo = fasts.filter(ehAlvo)
  const orcamento = d => get(tok, `/orcamento/${encodeURIComponent(d.__id)}`).then(x => (x ? docOut(x) : null)).catch(() => null)
  const orcamentos = await emParalelo(alvo, 5, orcamento)
  const lidos = alvo.map((d, k) => montarFast(d, orcamentos[k], nome))
  // FAST de projeto concluído/cancelado fora do alvo: fica o da coleta anterior (não some do snapshot)
  const deFechados = new Set(registros.filter(p => !p.arquivado && !projetoAtivo(p)).map(p => p.fast).filter(Boolean).map(Number))
  const anterior = await armazem.snapshot("engv10").catch(() => null)
  const mantidos = (anterior?.fasts ?? []).filter(f => deFechados.has(Number(f.numero)) && !lidos.some(l => l.numero === f.numero))
  // FAST da coleta anterior que não veio agora (e não é de projeto fechado): conferido pelo id antes de sair (29/11/2026)
  const sumidos = listarSumidos(anterior?.fasts, [...lidos, ...mantidos], f => String(f.id), f => !deFechados.has(Number(f.numero)))
  const conferidos = { atualizados: [], mantidos: [] }
  if (sumidos.length) {
    const lerDoc = id => get(tok, `/fasts/${encodeURIComponent(id)}`).then(x => (x ? docOut(x) : null))
    const r = await conferirSumidos(sumidos, conferidorDeFastSumido(lerDoc, ehAlvo, async d => montarFast(d, await orcamento(d), nome)))
    Object.assign(conferidos, r)
    console.log(`EngV10: ${resumoSumidos("FASTs", r)}`)
    const a = alertaSumidos("EngV10", r)
    if (a) console.log(`ALERTA: ${a}`)
  }
  const out = [...lidos, ...mantidos, ...conferidos.atualizados, ...conferidos.mantidos].sort((a, b) => b.numero - a.numero)
  await fs.writeFile(saida, JSON.stringify({ fasts: out }, null, 1), "utf8")
  console.log(`EngV10: ${fasts.length} FASTs lidos, ${out.length} gravados em ${saida} (${out.filter(f => f.businessCase.secoes.length).length} com business case)`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // falha vira ALERTA: a tela mostra o motivo (antes só dizia "a coleta falhou")
  main(process.argv[2], process.argv.slice(3)).catch(e => { console.log(`ALERTA: EngV10 não foi lido (${e.message})`); console.error(e.message); process.exit(1) })
}
