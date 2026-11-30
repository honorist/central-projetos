// Pessoas do GreenDocs no organograma do projeto (29/11/2026). Pedido do usuário: "toda pessoa que está com um
// desenho de um projeto entra no organograma do projeto". Decisões dele: quem está com documento pendente E quem já
// mexeu (aprovou, comentou, emitiu), da empresa e do fornecedor; entra sozinha, marcada "via GreenDocs", sem chefe; se não
// estiver no cadastro, é criada. Nunca tira ninguém e não põe de volta quem ele tirou (equipeRecusados).
// Roda no servidor depois da rodada do GreenDocs (só o PC que coleta).

import { casarProjetos } from "../scripts/greendocs-projetos.mjs"
import { ehDaEmpresa, obterConfig, regexPrimeiroNome } from "./config.mjs"

// ---- achar a pessoa no cadastro: a MESMA regra de src/lib/pessoas.ts (acharPessoa); o teste compara as duas ----
const chaveNome = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()
export function limparNome(s) {
  return String(s ?? "")
    .replace(/<[^>]*>/g, " ").replace(/\([^)]*\)/g, " ")
    .replace(/^\s*(?:[A-Z]{2,3}\s+)?com\s+/i, "")
    .replace(/\s+/g, " ").replace(/^[\s,;.-]+|[\s,;.-]+$/g, "").trim()
}
function casaNome(curto, completo) {
  const w = chaveNome(completo).replace(/[_,.]/g, " ").split(" ").filter(Boolean)
  const toks = chaveNome(curto).replace(/[_,.]/g, " ").split(" ").filter(Boolean)
  if (toks.length < 2) return false
  return toks.every(k => w.some(x => x === k || (k.length > 4 && x.startsWith(k.slice(0, 5)))))
}
const RE_EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/
/** { pessoa } achada, { ambiguo: true } quando o nome casa com mais de uma, {} quando não há ninguém */
function procurar(texto, pessoas) {
  const bruto = String(texto ?? "")
  const email = RE_EMAIL.exec(bruto)?.[0]?.toLowerCase()
  if (email) {
    const p = pessoas.find(x => x.email?.toLowerCase() === email)
    if (p) return { pessoa: p }
  }
  const nome = limparNome(bruto.replace(new RegExp(RE_EMAIL.source, "g"), " "))
  if (!nome) return {}
  const k = chaveNome(nome)
  const nomes = x => [x.nome, ...(x.outrosNomes ?? [])]
  const exato = pessoas.find(x => nomes(x).some(n => chaveNome(n) === k))
  if (exato) return { pessoa: exato }
  const candidatos = pessoas.filter(x => nomes(x).some(n => casaNome(nome, n) || casaNome(n, nome)))
  return candidatos.length === 1 ? { pessoa: candidatos[0] } : candidatos.length > 1 ? { ambiguo: true } : {}
}
export const acharPessoa = (texto, pessoas) => procurar(texto, pessoas).pessoa

// o próprio usuário: o primeiro nome de pessoas.eu, com ou sem acento
const eu = () => regexPrimeiroNome(obterConfig().pessoas.eu)
// contas do próprio GreenDocs não são gente (29/11/2026: "Serviço Greendocs" entrou no organograma do Queima de H2)
const NAO_E_PESSOA = /^(\?|notificador|sistema)$|^servi[cç]o\s+green\s?docs$/i

/** Nomes (com a empresa) de quem está com documento do projeto ou já mexeu, nos projetos do GreenDocs ligados a ele. */
export function pessoasDoProjetoGd(projeto, snapGd) {
  const doProjeto = nome => casarProjetos([nome ?? ""], [projeto]).length > 0
  const m = new Map()
  const EU = eu(), sigla = obterConfig().empresa.sigla
  const add = (nome, empresa) => {
    const n = limparNome(nome)
    if (!n || NAO_E_PESSOA.test(n) || EU.test(n) || n.split(" ").length < 2) return
    const k = chaveNome(n)
    if (!m.has(k)) m.set(k, { nome: n, empresa: String(empresa || sigla).trim() })
  }
  for (const i of snapGd?.itens ?? []) {
    if (i.bloco !== "C" || !doProjeto(i.projeto)) continue
    for (const n of String(i.comQuem ?? "").split(/[,;]/)) add(n, i.empresa)
    for (const p of i.participantes ?? []) add(p.nome, p.empresa)
  }
  for (const [gd, lista] of Object.entries(snapGd?.participantesConcluidos ?? {})) {
    if (!doProjeto(gd)) continue
    for (const p of lista) add(p.nome, p.empresa)
  }
  // decisão do usuário (29/11/2026): da empresa cada pessoa; do fornecedor UM cartão com o nome da empresa dele (no
  // GreenDocs a etapa do fornecedor fica com a equipe inteira dele, e todos os projetistas entrariam em todo projeto)
  const daEmpresa = [...m.values()].filter(x => ehDaEmpresa(x.empresa))
  const empresas = [...new Set([...m.values()].map(x => x.empresa).filter(e => !ehDaEmpresa(e) && !/^fornecedor$/i.test(e.trim())))]
  return [
    ...daEmpresa.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    ...empresas.sort((a, b) => a.localeCompare(b, "pt-BR")).map(e => ({ nome: e, empresa: e, fornecedor: true })),
  ]
}

/**
 * O que muda no organograma: pessoas do cadastro que entram (entram: pessoaIds), quem criar no cadastro (criar) e
 * nomes que casam com mais de uma pessoa (duvida: não cria duplicata, o usuário resolve na tela Pessoas).
 * Nunca tira; quem já está ou foi tirado pelo usuário (equipeRecusados) não entra.
 */
export function novosNaEquipe(projeto, pessoas, nomes) {
  const ja = new Set([...(projeto.equipe ?? []).map(m => m.pessoaId), ...(projeto.equipeRecusados ?? [])])
  const entram = [], criar = [], duvida = []
  for (const { nome, empresa, fornecedor } of nomes) {
    // cartão de fornecedor: só o nome exato da empresa (nome de uma palavra não casa por aproximação)
    const r = fornecedor ? { pessoa: pessoas.find(x => [x.nome, ...(x.outrosNomes ?? [])].some(n => chaveNome(n) === chaveNome(nome))) } : procurar(nome, pessoas)
    if (r.pessoa) { if (!ja.has(r.pessoa.id)) { ja.add(r.pessoa.id); entram.push(r.pessoa.id) } }
    else if (r.ambiguo) duvida.push(nome)
    else criar.push({ nome, empresa, ...(fornecedor ? { fornecedor: true } : {}) })
  }
  return { entram, criar, duvida }
}

/**
 * Aplica em todos os projetos ativos (armazem: listar e salvar; salvar sem id cria, como em server/armazem.mjs). Devolve o resumo para o log e a auditoria.
 * A pessoa criada entra com origem "greendocs" e a empresa da etapa; o membro entra com origem "greendocs", sem chefe.
 */
export async function sincronizarEquipesGd(armazem, snapGd, { ativo, auditar = () => {} } = {}) {
  const { registros: projetos } = await armazem.listar("projetos")
  let { registros: pessoas } = await armazem.listar("pessoas")
  const resumo = { projetos: 0, entraram: 0, criadas: 0, duvida: [] }
  for (const p of projetos.filter(x => !ativo || ativo(x))) {
    const nomes = pessoasDoProjetoGd(p, snapGd)
    if (!nomes.length) continue
    const { entram, criar, duvida } = novosNaEquipe(p, pessoas, nomes)
    for (const c of criar) {
      // outro projeto da mesma rodada pode ter criado a mesma pessoa
      const ja = c.fornecedor ? pessoas.find(x => chaveNome(x.nome) === chaveNome(c.nome)) : acharPessoa(c.nome, pessoas)
      const nova = ja ?? await armazem.salvar("pessoas", { nome: c.nome, empresa: c.empresa, origem: "greendocs", ...(c.fornecedor ? { cargo: "Fornecedor (equipe no GreenDocs)" } : {}) })
      if (!ja) { pessoas = [...pessoas, nova]; resumo.criadas++ }
      if (!(p.equipe ?? []).some(m => m.pessoaId === nova.id) && !(p.equipeRecusados ?? []).includes(nova.id) && !entram.includes(nova.id)) entram.push(nova.id)
    }
    resumo.duvida.push(...duvida.map(n => `${n} (${p.nome})`))
    if (!entram.length) continue
    await armazem.salvar("projetos", { ...p, equipe: [...(p.equipe ?? []), ...entram.map(pessoaId => ({ pessoaId, origem: "greendocs" }))] }, p.atualizadoEm)
    resumo.projetos++
    resumo.entraram += entram.length
    auditar("equipe-greendocs", { projeto: p.id, entraram: entram.length })
  }
  return resumo
}
