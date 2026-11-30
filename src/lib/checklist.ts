// Checklist do gate: o que precisa estar pronto para o projeto passar à próxima fase (FEL 1, 2, 3,
// passagem para a implantação, comissionamento, encerramento). Parte a Central confere sozinha (PEP,
// TAP, orçamento, cronograma, pasta, objetivos, equipe); o resto o usuário marca (fica em p.checklist).
// Não bloqueia nada: mostra o que falta e acende o botão da passagem quando está tudo pronto. Puro.

import type { Projeto, TermoProjeto } from "./tipos"

export interface ItemChecklist { id: string; texto: string; ok: boolean; auto: boolean }
export interface Gate { id: string; titulo: string; itens: ItemChecklist[]; pronto: boolean; faltam: number }

interface Contexto { termos: TermoProjeto[]; orcamento: number }

type Regra = { id: string; texto: string } & ({ auto: (p: Projeto, c: Contexto) => boolean } | { manual: true })

const temFuncao = (p: Projeto, re: RegExp) => (p.equipe ?? []).some(m => re.test(m.funcao ?? ""))
const termo = (c: Contexto, tipo: TermoProjeto["tipo"]) => c.termos.some(t => t.tipo === tipo)

const R = {
  objetivos: { id: "objetivos", texto: "Objetivos do projeto escritos", auto: (p: Projeto) => !!p.objetivos?.trim() },
  responsavel: { id: "responsavel", texto: "Responsável definido", auto: (p: Projeto) => !!p.responsavel?.trim() },
  fast: { id: "fast", texto: "FAST do EngV10 ligado", auto: (p: Projeto) => !!p.fast },
  pep: { id: "pep", texto: "PEP cadastrado", auto: (p: Projeto) => !!p.pep },
  tapEmitido: { id: "tap-emitido", texto: "TAP emitido no GreenDocs", auto: (_: Projeto, c: Contexto) => termo(c, "TAP") },
  tapAprovado: { id: "tap-aprovado", texto: "TAP aprovado", auto: (_: Projeto, c: Contexto) => c.termos.some(t => t.tipo === "TAP" && t.concluido) },
  orcamento: { id: "orcamento", texto: "Orçamento definido (Central ou PEP no SAP)", auto: (_: Projeto, c: Contexto) => c.orcamento > 0 },
  cronograma: { id: "cronograma", texto: "Cronograma ligado", auto: (p: Projeto) => !!p.cronograma },
  pasta: { id: "pasta", texto: "Pasta do projeto ligada (OneDrive)", auto: (p: Projeto) => !!p.pasta },
  consultor: { id: "consultor", texto: "Consultor na equipe", auto: (p: Projeto) => temFuncao(p, /^Consultor/i) },
  lider: { id: "lider-implantacao", texto: "Líder ou coordenador de implantação na equipe", auto: (p: Projeto) => temFuncao(p, /Implanta/i) },
  cliente: { id: "cliente-interno", texto: "Cliente interno (Operação, Manutenção ou Segurança) na equipe", auto: (p: Projeto) => temFuncao(p, /^Cliente interno/i) },
  passagemFeita: { id: "passagem-feita", texto: "Ata de passagem para a implantação gerada", auto: (p: Projeto) => !!p.passagemImplantacao },
  trp: { id: "trp", texto: "Termo de recebimento (TRP/TRD) emitido", auto: (_: Projeto, c: Contexto) => termo(c, "TRP") || termo(c, "TRD") },
  tep: { id: "tep", texto: "Termo de encerramento (TEP) emitido", auto: (_: Projeto, c: Contexto) => termo(c, "TEP") },
} satisfies Record<string, Regra>
const manual = (id: string, texto: string): Regra => ({ id, texto, manual: true })

/** O gate da passagem para a implantação (também usado pelo botão "Passagem para implantação"). */
export const REGRAS_PASSAGEM: Regra[] = [
  R.pep, R.tapAprovado, R.orcamento, R.cronograma, R.pasta, R.objetivos, R.consultor, R.lider, R.cliente,
  manual("escopo-validado", "Escopo validado com o cliente interno"),
  manual("riscos", "Riscos e APR levantados"),
  manual("montadora", "Contratada de montagem definida"),
  manual("materiais", "Materiais críticos comprados ou com RC"),
]

/** Próximo gate de cada fase. */
const GATES: Record<string, { id: string; titulo: string; regras: Regra[] }> = {
  Ideia: { id: "fel1", titulo: "Para entrar em FEL 1", regras: [R.objetivos, R.responsavel, R.fast, manual("problema", "Problema e oportunidade descritos")] },
  "FEL 1": { id: "fel2", titulo: "Para passar a FEL 2", regras: [R.pep, R.tapEmitido, R.orcamento, manual("alternativas", "Alternativas avaliadas")] },
  "FEL 2": { id: "fel3", titulo: "Para passar a FEL 3", regras: [R.tapAprovado, R.orcamento, R.cronograma, R.pasta, manual("eng-basica", "Engenharia básica concluída")] },
  "FEL 3": { id: "passagem", titulo: "Para a passagem para a implantação", regras: REGRAS_PASSAGEM },
  "Execução": { id: "comissionamento", titulo: "Para o comissionamento", regras: [R.passagemFeita, manual("punch-list", "Pendências de montagem (punch list) tratadas"), manual("data-book", "Data book em andamento"), manual("treinamento", "Treinamento da operação feito")] },
  Comissionamento: { id: "encerramento", titulo: "Para o encerramento", regras: [R.trp, R.tep, manual("as-built", "As built entregue")] },
}

/** Chave do item marcado à mão em p.checklist: "<gate>:<item>". */
export const chaveItem = (gate: string, item: string) => `${gate}:${item}`

function montar(p: Projeto, c: Contexto, id: string, titulo: string, regras: Regra[]): Gate {
  const marcados = p.checklist ?? {}
  const itens = regras.map(r => ("auto" in r
    ? { id: r.id, texto: r.texto, ok: r.auto(p, c), auto: true }
    : { id: r.id, texto: r.texto, ok: !!marcados[chaveItem(id, r.id)], auto: false }))
  const faltam = itens.filter(i => !i.ok).length
  return { id, titulo, itens, pronto: faltam === 0, faltam }
}

/** O gate da fase atual do projeto (sem fase conta como Ideia; Encerrado não tem próximo). */
export function gateDoProjeto(p: Projeto, c: Contexto): Gate | null {
  const g = GATES[p.fase ?? "Ideia"]
  return g ? montar(p, c, g.id, g.titulo, g.regras) : null
}

/** O gate da passagem, qualquer que seja a fase (o botão "Passagem para implantação" usa). */
export const gatePassagem = (p: Projeto, c: Contexto): Gate => montar(p, c, "passagem", "Para a passagem para a implantação", REGRAS_PASSAGEM)
