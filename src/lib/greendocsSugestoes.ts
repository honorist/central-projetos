// Projetos do GreenDocs sem o PEP no nome (29/11/2026). Pedido do usuário: "além do PEP, busque o projeto, porque
// talvez não tenha o PEP salvo no nome". Decisão dele: a Central SUGERE e ele confirma (Ligar ou Não é).
// Ex.: um projeto casa pelo PEP com "504 - E.99.9.00001 - AX-9001-..." mas o "AX-9001-Sistema de Queima de
// Hidrogênio" (153 itens) não tem PEP: o código AX do nome já ligado leva até ele.

import type { Projeto } from "./tipos"
import { textoTemPep } from "./vinculos"
import { config } from "@/lib/configPublica"

export interface ProjetoGd { nome: string; itens: number }
export interface SugestaoGd extends ProjetoGd { motivo: string }

const chave = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim()
const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()

/** nomes do GreenDocs que são balaio de muita coisa: nunca sugeridos */
const GENERICOS = /^(n[aã]o foram revisados|not filled|projeto engenharia|multi projetos|termo de (abertura|encerramento)|supply|teste fluxo|projeto manuten[cç][aã]o|nr-?\d+)$/i
/** palavras que não identificam projeto (aparecem em todo nome) */
const VAZIAS = new Set(["projeto", "projetos", "sistema", "sistemas", "adequacao", "adequacoes", "fase", "programa", "instalacao", "implantacao",
  "melhoria", "melhorias", "nova", "novo", "novos", "novas", "engenharia", "para", "com", "das", "dos", "area", "planta", "revamp",
  "linha", "unidade", "estudo", "servicos", "projeto", "geral", "gerais", "parte"])

/** o nome, a sigla e a cidade da empresa também aparecem em todo nome (configuração) */
const daEmpresaVazias = () => { const c = config(); return new Set(semAcento(`${c.empresa.nome} ${c.empresa.sigla} ${c.empresa.local}`).split(/[^a-z0-9]+/).filter(Boolean)) }
/** nome do GreenDocs que é só o nome da empresa: genérico como os de GENERICOS */
const generico = (nome: string) => GENERICOS.test(nome.trim()) || new RegExp(`^(?:${config().empresa.padrao})$`, "i").test(nome.trim())
const palavras = (s: string, vazias = daEmpresaVazias()) => new Set(semAcento(s).split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !VAZIAS.has(w) && !vazias.has(w) && !/^(g|ug)\d$/.test(w) && !/^\d+$/.test(w)))
const codigosAx = (s: string) => [...s.matchAll(/\bAX[-\s]?(\d{3,5})\b/gi)].map(m => `AX-${m[1]}`)

/** Os projetos do GreenDocs ligados: pelo PEP no nome (fixos) e os que o usuário ligou. */
export function ligadosDoProjeto(p: Projeto, catalogo: ProjetoGd[]): (ProjetoGd & { porPep: boolean })[] {
  const meus = new Set((p.greendocsProjetos ?? []).map(chave))
  return catalogo
    .map(c => ({ ...c, porPep: textoTemPep(c.nome, p) }))
    .filter(c => c.porPep || meus.has(chave(c.nome)))
}

/** Sugestões de ligar: mesmo código AX de um nome já ligado, ou 2 ou mais palavras que importam iguais às do nome do projeto. */
export function sugerirProjetosGd(p: Projeto, catalogo: ProjetoGd[]): SugestaoGd[] {
  const ligados = ligadosDoProjeto(p, catalogo)
  const fora = new Set([...ligados.map(l => chave(l.nome)), ...(p.greendocsRecusados ?? []).map(chave)])
  const axs = new Set(ligados.flatMap(l => codigosAx(l.nome)))
  const minhas = palavras(p.nome)
  const out: (SugestaoGd & { peso: number })[] = []
  for (const c of catalogo) {
    if (fora.has(chave(c.nome)) || generico(c.nome)) continue
    const ax = codigosAx(c.nome).find(a => axs.has(a))
    const iguais = [...palavras(c.nome)].filter(w => minhas.has(w))
    if (ax) out.push({ ...c, motivo: `mesmo código ${ax} do que já está ligado`, peso: 100 + iguais.length })
    else if (iguais.length >= 2) out.push({ ...c, motivo: `nome parecido (${iguais.join(", ")})`, peso: iguais.length })
  }
  return out.sort((a, b) => b.peso - a.peso || b.itens - a.itens).map(s => ({ nome: s.nome, itens: s.itens, motivo: s.motivo }))
}
