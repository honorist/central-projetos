// De onde o cadastro de pessoas é semeado (só leitura): a equipe do app Organograma
// (Apps/Organograma/organograma.html), a lista da Status Engenharia (dados/equipe-status.json)
// e os apelidos do GreenDocs (equipe_apelidos.json do MCP). A tela mostra e o usuário confirma.

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { obterConfig } from "./config.mjs"

const AQUI = path.dirname(fileURLToPath(import.meta.url))
export const ARQ_ORGANOGRAMA = process.env.CENTRAL_ORGANOGRAMA ?? path.resolve(AQUI, "..", "..", "Organograma", "organograma.html")
export const ARQ_APELIDOS = path.join(process.env.GD_MCP_DIR ?? obterConfig().mcps.greendocs, "equipe_apelidos.json")
// a divisão de Suprimentos da empresa: sigla, traço longo (U+2013) e o nome, como nas divisões gravadas
const SUPRIMENTOS = () => `${obterConfig().empresa.sigla} ${String.fromCharCode(0x2013)} Suprimentos`

/** Nomes que no Organograma são vaga, não pessoa. */
const SEM_TITULAR = /^(a definir|vaga|vaga aberta|-)$/i

/**
 * Pessoas do Organograma: cada registro {"id":...} embutido no HTML (o mesmo jeito do MCP do
 * GreenDocs ler a equipe). A equipe de segurança do trabalho vai para a coluna Segurança; o resto, Engenharia.
 */
export function pessoasDoOrganograma(html) {
  const texto = String(html)
  const registros = []
  for (const m of texto.matchAll(/\{"id":"[^}]*\}/g)) {
    try { registros.push(JSON.parse(m[0].replace(/,\s*"carteira"\s*:\s*\[[^\]]*\]/, ""))) } catch { /* registro que não é de pessoa */ }
  }
  // divisão pela árvore: abaixo da moldura "Equipe de obras" = Implantação; Compras = Suprimentos da empresa
  const obras = /titulo:\s*'Equipe de obras',\s*raizes:\s*\[([^\]]*)\]/.exec(texto)?.[1].match(/'([^']+)'/g)?.map(s => s.slice(1, -1)) ?? []
  const chefeDe = new Map(registros.map(p => [p.id, p.reportaA]))
  const abaixoDeObras = id => { for (let a = id, n = 0; a && n < 50; a = chefeDe.get(a), n++) if (obras.includes(a)) return true; return false }
  const divisao = p => (/compra/i.test(`${p.grupo ?? ""} ${p.cargo ?? ""}`) ? SUPRIMENTOS() : abaixoDeObras(p.id) || p.papel === "implantacao" ? "Implantação" : "Engenharia")
  const vistos = new Map()
  for (const p of registros) {
    const nome = String(p.nome ?? "").trim()
    if (!nome || SEM_TITULAR.test(nome) || p.temporario || vistos.has(nome)) continue
    vistos.set(nome, { nome, cargo: p.cargo || undefined, empresa: p.empresa || undefined, divisao: divisao(p), origem: "organograma" })
  }
  return [...vistos.values()]
}

const lerJson = arq => { try { return JSON.parse(fs.readFileSync(arq, "utf8")) } catch { return null } }

/** Tudo o que pode semear o cadastro, já com os outros nomes (GreenDocs) de cada um. */
export function candidatosImportacao({ organograma = ARQ_ORGANOGRAMA, equipeStatus, apelidos = ARQ_APELIDOS, preCadastro } = {}) {
  const fontes = []
  let lista = []
  try { lista = pessoasDoOrganograma(fs.readFileSync(organograma, "utf8")); fontes.push({ fonte: organograma, pessoas: lista.length }) } catch (e) { fontes.push({ fonte: organograma, erro: e.message }) }
  const status = (equipeStatus && lerJson(equipeStatus)) || []
  for (const s of status) {
    if (!s?.nome) continue
    const ja = lista.find(p => p.nome.toLowerCase() === s.nome.toLowerCase())
    const outros = (s.nomesGreenDocs ?? []).filter(Boolean)
    if (ja) ja.outrosNomes = [...new Set([...(ja.outrosNomes ?? []), ...outros])]
    else lista.push({ nome: s.nome, cargo: s.cargo || undefined, outrosNomes: outros, origem: "greendocs" })
  }
  if (equipeStatus) fontes.push({ fonte: equipeStatus, pessoas: status.length })
  const ap = lerJson(apelidos) ?? {}
  for (const [nome, outros] of Object.entries(ap)) {
    const ja = lista.find(p => p.nome.toLowerCase() === nome.toLowerCase())
    if (ja) ja.outrosNomes = [...new Set([...(ja.outrosNomes ?? []), ...(outros ?? [])])]
  }
  fontes.push({ fonte: apelidos, pessoas: Object.keys(ap).length })
  // pré-cadastro tirado do organograma do sistema da empresa (nome completo, cargo e divisão já classificados)
  const pre = (preCadastro && lerJson(preCadastro)) || []
  for (const p of pre) if (p?.nome) lista.push({ nome: p.nome, cargo: p.cargo || undefined, empresa: p.empresa || undefined, divisao: p.divisao || undefined, origem: "orgchart" })
  if (preCadastro) fontes.push({ fonte: preCadastro, pessoas: pre.length })
  return { fontes, pessoas: lista }
}
