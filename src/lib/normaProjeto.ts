// Etapas da norma de gestão de projetos de engenharia e as pastas que cada uma deve ter preenchidas (04/12/2026).
// Toda pasta de projeto tem a mesma estrutura numerada (01 Estudo ... 17 Lições Aprendidas); a conta é pelo número
// no começo do nome, porque o traço e os acentos variam. "Existe" quer dizer: há arquivo na pasta. O conteúdo não é lido.

import type { Projeto } from "./tipos"

export const ETAPAS_NORMA = ["Estudo", "Planejamento", "Suprimentos", "Engenharia", "Implantação", "Comissionamento", "Encerramento"] as const
export type EtapaNorma = (typeof ETAPAS_NORMA)[number]

const DA_FASE: Record<string, EtapaNorma> = { "Ideia": "Estudo", "FEL 1": "Estudo", "FEL 2": "Estudo", "FEL 3": "Estudo", "Execução": "Implantação", "Comissionamento": "Comissionamento", "Encerrado": "Encerramento" }

/** A etapa gravada no projeto; sem ela, a que corresponde à fase do cadastro. */
export function etapaDoProjeto(p: Pick<Projeto, "fase" | "etapaNorma">): EtapaNorma {
  return p.etapaNorma ?? DA_FASE[p.fase ?? ""] ?? "Estudo"
}

/** chave = número da pasta ("02") ou pasta/subpasta ("13/06"). */
export const PASTAS_NORMA: { chave: string; rotulo: string; etapa: EtapaNorma }[] = [
  { chave: "01", rotulo: "Estudo", etapa: "Estudo" },
  { chave: "02", rotulo: "Termo de Abertura", etapa: "Planejamento" },
  { chave: "03", rotulo: "Cronogramas", etapa: "Planejamento" },
  { chave: "06", rotulo: "Especificações Técnicas", etapa: "Suprimentos" },
  { chave: "07", rotulo: "Propostas técnicas", etapa: "Suprimentos" },
  { chave: "08", rotulo: "Análises Técnicas", etapa: "Suprimentos" },
  { chave: "09", rotulo: "Contratos", etapa: "Suprimentos" },
  { chave: "04", rotulo: "Documentos de Apoio", etapa: "Engenharia" },
  { chave: "05", rotulo: "Desenhos e Projetos", etapa: "Engenharia" },
  { chave: "11", rotulo: "SMs (mudanças)", etapa: "Engenharia" },
  { chave: "10", rotulo: "Medições", etapa: "Implantação" },
  { chave: "12", rotulo: "Atas de Reunião", etapa: "Implantação" },
  { chave: "13", rotulo: "Implantação (segurança, RDOs, qualidade)", etapa: "Implantação" },
  { chave: "13/06", rotulo: "Comissionamento", etapa: "Comissionamento" },
  { chave: "13/07", rotulo: "Lista de verificação", etapa: "Comissionamento" },
  { chave: "13/08", rotulo: "Lista de pendências", etapa: "Comissionamento" },
  { chave: "14", rotulo: "Termo de Recebimento Provisório", etapa: "Encerramento" },
  { chave: "15", rotulo: "Termo de Recebimento Definitivo", etapa: "Encerramento" },
  { chave: "16", rotulo: "Termo de Encerramento", etapa: "Encerramento" },
  { chave: "17", rotulo: "Lições Aprendidas", etapa: "Encerramento" },
]
const CHAVES = new Set(PASTAS_NORMA.map(x => x.chave))

export type SituacaoPasta = "ok" | "falta" | "pendente" | "futuro" | "nsa"
export interface LinhaNorma {
  chave: string; rotulo: string; etapa: EtapaNorma; arquivos: number
  /** Data do arquivo mais recente da pasta. */
  ultimo?: string
  situacao: SituacaoPasta
  origem?: "EngV10"
}

const numero = (nome: string) => /^\s*(\d{2})(?!\d)/.exec(nome)?.[1]

/** A chave da pasta da norma em que um arquivo está, pelo caminho relativo da pasta dele ("13 – Implantação\\04 - RDOs"). */
function chaveDe(dir: string): string | undefined {
  const [a, b] = dir.split(/[\\/]/)
  const n = numero(a ?? "")
  if (!n) return undefined
  const sub = b ? numero(b) : undefined
  if (sub && CHAVES.has(`${n}/${sub}`)) return `${n}/${sub}`
  return CHAVES.has(n) ? n : undefined
}

/** Uma linha por pasta da norma: quantos arquivos tem e como ela está diante da etapa atual do projeto. */
export function documentosDaNorma(
  arquivos: { dir: string; modificado?: string | null }[], etapa: EtapaNorma,
  { naoSeAplica = [], estudoNoEngV10 = false }: { naoSeAplica?: string[]; estudoNoEngV10?: boolean } = {},
): LinhaNorma[] {
  const conta = new Map<string, { n: number; ultimo?: string }>()
  for (const a of arquivos) {
    const k = chaveDe(a.dir)
    if (!k) continue
    const c = conta.get(k) ?? { n: 0 }
    c.n++
    if (a.modificado && (!c.ultimo || a.modificado > c.ultimo)) c.ultimo = a.modificado
    conta.set(k, c)
  }
  const atual = ETAPAS_NORMA.indexOf(etapa)
  return PASTAS_NORMA.map(pasta => {
    const c = conta.get(pasta.chave)
    const i = ETAPAS_NORMA.indexOf(pasta.etapa)
    const peloEng = pasta.chave === "01" && estudoNoEngV10
    const situacao: SituacaoPasta = naoSeAplica.includes(pasta.chave) ? "nsa" : c?.n || peloEng ? "ok" : i < atual ? "falta" : i === atual ? "pendente" : "futuro"
    return { ...pasta, arquivos: c?.n ?? 0, ...(c?.ultimo ? { ultimo: c.ultimo } : {}), situacao, ...(peloEng ? { origem: "EngV10" as const } : {}) }
  })
}

/** Os números da frente: só as pastas das etapas até a atual, sem as marcadas como "não se aplica". */
export function resumoDocumentos(linhas: LinhaNorma[], etapa: EtapaNorma) {
  const atual = ETAPAS_NORMA.indexOf(etapa)
  const ate = linhas.filter(l => l.situacao !== "nsa" && ETAPAS_NORMA.indexOf(l.etapa) <= atual)
  const conta = (s: SituacaoPasta) => ate.filter(l => l.situacao === s).length
  return { esperadas: ate.length, comArquivo: conta("ok"), faltam: conta("falta"), pendentes: conta("pendente") }
}
