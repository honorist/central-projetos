// Cadastro único de pessoas: casar os nomes que aparecem nos sistemas (GreenDocs, SAP, Zeev,
// Alocados, EngV10, Outlook) com quem está no cadastro e no organograma de cada projeto.

import type { Divisao, MembroEquipe, Pessoa, Projeto, Snapshots } from "./tipos"
import { chaveNome } from "./rede"
import { alocadosDoProjeto, docsDoProjeto, fastDoProjeto, financeiroDoProjeto, zeevDoProjeto } from "./vinculos"
import { config, divisaoDaEmpresa, primeiroNomeEu, rotulo } from "@/lib/configPublica"

/** Funções do organograma do projeto (as da ata de implantação), sugeridas ao editar. */
export const FUNCOES_EQUIPE: { funcao: string }[] = [
  "Consultor (coordenador do projeto)", "Coordenador de Implantação", "Líder de Implantação", "Planejamento",
  "Técnico de Segurança do Trabalho", "Técnico de Materiais", "Controle de documentação", "Projetista", "Especialista",
  "Cliente interno – Operação", "Cliente interno – Manutenção", "Cliente interno – Segurança",
].map(funcao => ({ funcao }))

/** Empresas cujas pessoas, sem outra pista, ficam na Engenharia: a empresa, a contratada, PJ e pessoas.empresasEngenharia. */
const empresasEngenharia = () => {
  const c = config()
  return [c.empresa.sigla, c.contratada.nome, "PJ", ...c.pessoas.empresasEngenharia].map(e => e.toUpperCase())
}

/**
 * Divisão sugerida para quem ainda não tem uma no cadastro (o usuário confirma na tela Pessoas):
 * pela área antiga, pelo cargo (implantação/obra, compras) e pela empresa. Sem pista: nenhuma.
 */
export function sugerirDivisao(p: Pick<Pessoa, "area" | "cargo" | "empresa">): Divisao | undefined {
  const cargo = chaveNome(p.cargo ?? ""), empresa = String(p.empresa ?? "").toUpperCase()
  if (p.area === "Operação") return divisaoDaEmpresa("Área")
  if (p.area === "Manutenção") return divisaoDaEmpresa("Manutenção")
  if (p.area === "Suprimentos" || /compra|suprimento/.test(cargo)) return divisaoDaEmpresa("Suprimentos")
  if (p.area === "Segurança" || /implant|supervisor|seguranca|obra|andaime|meio ambiente|materiais|campo/.test(cargo)) return "Implantação"
  if (empresasEngenharia().includes(empresa)) return "Engenharia"
  return undefined
}

/** A divisão da pessoa: a do cadastro; sem ela, a sugerida. */
export const divisaoDe = (p: Pessoa) => p.divisao ?? sugerirDivisao(p)

/** Tira o que não é nome: "(Empresa Brasil)", "<email>", "GE com ", espaços e pontuação nas pontas. */
export function limparNome(s?: string) {
  return String(s ?? "")
    .replace(/<[^>]*>/g, " ").replace(/\([^)]*\)/g, " ")
    .replace(/^\s*(?:[A-Z]{2,3}\s+)?com\s+/i, "")
    .replace(/\s+/g, " ").replace(/^[\s,;.-]+|[\s,;.-]+$/g, "").trim()
}

/** Cada palavra do nome curto bate com uma do completo (ou com as 5 primeiras letras); 1 palavra não casa. */
export function casaNome(curto: string, completo: string) {
  const w = chaveNome(completo).replace(/[_,.]/g, " ").split(" ").filter(Boolean)
  const toks = chaveNome(curto).replace(/[_,.]/g, " ").split(" ").filter(Boolean)
  if (toks.length < 2) return false
  return toks.every(k => w.some(x => x === k || (k.length > 4 && x.startsWith(k.slice(0, 5)))))
}

const RE_EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/

/**
 * Quem é este nome (ou e-mail) no cadastro: e-mail exato; nome ou outro nome igual (sem acento e
 * caixa); nome curto contra completo nos dois sentidos ("Ana Souza" ↔ "Ana Maria
 * Souza"). Nome de uma palavra só casa se for exato. Mais de um candidato no último passo = nenhum.
 */
export function acharPessoa(texto: string | undefined, pessoas: Pessoa[]): Pessoa | undefined {
  const bruto = String(texto ?? "")
  const email = RE_EMAIL.exec(bruto)?.[0]?.toLowerCase()
  if (email) {
    const p = pessoas.find(x => x.email?.toLowerCase() === email)
    if (p) return p
  }
  const nome = limparNome(bruto.replace(new RegExp(RE_EMAIL.source, "g"), " "))
  if (!nome) return undefined
  const k = chaveNome(nome)
  const nomes = (x: Pessoa) => [x.nome, ...(x.outrosNomes ?? [])]
  const exato = pessoas.find(x => nomes(x).some(n => chaveNome(n) === k))
  if (exato) return exato
  const candidatos = pessoas.filter(x => nomes(x).some(n => casaNome(nome, n) || casaNome(n, nome)))
  return candidatos.length === 1 ? candidatos[0] : undefined
}

/** Nome visto num sistema, ainda sem cadastro (para sugerir). */
export interface NomeVisto { nome: string; fonte: string; email?: string }

/** Os nomes de pessoas que aparecem nos dados do projeto e ainda não estão no cadastro. */
export function nomesVistosNoProjeto(p: Projeto, snaps: Snapshots, pessoas: Pessoa[]): NomeVisto[] {
  const vistos: NomeVisto[] = []
  const add = (nome: string | undefined, fonte: string, email?: string) => {
    const n = limparNome(nome)
    if (n && n.split(" ").length >= 2 && !chaveNome(n).startsWith(chaveNome(primeiroNomeEu()))) vistos.push({ nome: n, fonte, ...(email ? { email } : {}) })
  }
  for (const d of docsDoProjeto(p, snaps.greendocs)) {
    for (const n of (d.comQuem ?? "").split(/[,;]/)) add(n, "GreenDocs")
    add(d.criador, "GreenDocs")
  }
  const fin = financeiroDoProjeto(p, snaps.sap)
  for (const r of fin.rcs) add(r.aguardando, "SAP (liberação de RC)")
  for (const z of zeevDoProjeto(p, snaps.zeev, fin.rcs)) {
    add(z.comQuem, "Zeev")
    for (const e of z.etapasZeev ?? []) {
      const emails = (e.emails ?? "").split(/[,;]\s*/)
      ;(e.quem ?? "").split(/[,;]/).forEach((q, i) => add(q, "Zeev", emails[i]?.trim() || undefined))
    }
  }
  for (const a of alocadosDoProjeto(p, snaps.alocados)) add(a.responsavelEmpresa, rotulo("alocados"))
  add(fastDoProjeto(p, snaps.engv10)?.responsavel, "EngV10")
  // um por nome; fica o que tem e-mail
  const porChave = new Map<string, NomeVisto>()
  for (const v of vistos) {
    if (acharPessoa(v.nome, pessoas)) continue
    const k = chaveNome(v.nome), atual = porChave.get(k)
    if (!atual || (!atual.email && v.email)) porChave.set(k, v)
  }
  return [...porChave.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
}

/** Pessoa vinda de fora (Organograma, Status Engenharia), antes de entrar no cadastro. */
export interface PessoaImportada { nome: string; cargo?: string; empresa?: string; area?: Pessoa["area"]; divisao?: Divisao; outrosNomes?: string[]; origem: Pessoa["origem"] }

/**
 * O que a importação muda no cadastro: quem é novo e, de quem já existe (mesmo nome ou outro
 * nome), só o que falta (cargo, empresa, área) e os outros nomes novos. Nada é apagado.
 */
export function juntarImportacao(cadastro: Pessoa[], vindos: PessoaImportada[]) {
  const novos: PessoaImportada[] = []
  const atualizados = new Map<string, Pessoa>()
  for (const v of vindos) {
    const base = [...cadastro.map(c => atualizados.get(c.id) ?? c)]
    const ja = acharPessoa(v.nome, base)
    if (ja) {
      const outros = [...new Set([...(ja.outrosNomes ?? []), ...(v.outrosNomes ?? []), v.nome])].filter(n => chaveNome(n) !== chaveNome(ja.nome))
      const novo: Pessoa = { ...ja, cargo: ja.cargo ?? v.cargo, empresa: ja.empresa ?? v.empresa, area: ja.area ?? v.area, divisao: ja.divisao ?? v.divisao, ...(outros.length ? { outrosNomes: outros } : {}) }
      if (JSON.stringify(novo) !== JSON.stringify(ja)) atualizados.set(ja.id, novo)
      continue
    }
    // a mesma pessoa vinda de duas fontes ("Ana Souza" no Organograma, "Ana Maria Souza" no da empresa)
    const mesma = (a: string, b: string) => chaveNome(a) === chaveNome(b) || casaNome(a, b) || casaNome(b, a)
    const doIgual = novos.filter(n => [n.nome, ...(n.outrosNomes ?? [])].some(o => mesma(o, v.nome)))
    const igual = doIgual.length === 1 ? doIgual[0] : doIgual.find(n => chaveNome(n.nome) === chaveNome(v.nome))
    if (igual) {
      igual.outrosNomes = [...new Set([...(igual.outrosNomes ?? []), ...(v.outrosNomes ?? []), ...(chaveNome(v.nome) !== chaveNome(igual.nome) ? [v.nome] : [])])]
      igual.cargo ??= v.cargo; igual.empresa ??= v.empresa; igual.area ??= v.area; igual.divisao ??= v.divisao
    } else novos.push({ ...v, outrosNomes: [...new Set(v.outrosNomes ?? [])] })
  }
  return { novos, atualizar: [...atualizados.values()] }
}

/** A equipe do projeto com a pessoa de cada membro (quem saiu do cadastro fica de fora). */
export function equipeDoProjeto(p: Projeto, pessoas: Pessoa[]): (MembroEquipe & { pessoa: Pessoa })[] {
  const porId = new Map(pessoas.map(x => [x.id, x]))
  return (p.equipe ?? []).flatMap(m => (porId.has(m.pessoaId) ? [{ ...m, pessoa: porId.get(m.pessoaId)! }] : []))
}

/** Os membros da equipe com a função (comparando sem acento e caixa). */
export function membrosComFuncao(p: Projeto, pessoas: Pessoa[], re: RegExp) {
  return equipeDoProjeto(p, pessoas).filter(m => re.test(chaveNome(m.funcao ?? "")))
}

/** Os e-mails do cadastro de uma lista de nomes; quem não tem e-mail volta em "sem". */
export function emailsDe(nomes: string[], pessoas: Pessoa[]) {
  const emails: string[] = [], sem: string[] = []
  for (const n of nomes) {
    const p = acharPessoa(n, pessoas)
    if (p?.email) { if (!emails.includes(p.email)) emails.push(p.email) } else sem.push(n)
  }
  return { emails, sem }
}
