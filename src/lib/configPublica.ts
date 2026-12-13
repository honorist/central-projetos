// Nomes que a tela mostra (empresa, contratada, fornecedor das demandas, pessoas) e as regras que
// dependem deles. Vêm de GET /api/config (config/central.json no servidor), carregada logo depois do
// login e antes do store (App.tsx): daí em diante a leitura é síncrona, sem rótulo piscando vazio.
// Os testes carregam a configuração de exemplo (vitest.setup.mjs).

import type { Fonte } from "@/lib/tipos"

export interface ConfigPublica {
  empresa: { nome: string; sigla: string; local: string; padrao: string; divisoes: string[]; codigoDocumento: string }
  contratada: { nome: string }
  demandas: { nome: string }
  fornecedores: string[]
  sistemas: Record<string, string>
  pessoas: { eu: string; prioridadeEmail: string[]; empresasEngenharia: string[] }
  gestaoFel: { numero: number; titulo: string; rotulo: string; slug: string } | null
  /** sites do menu Link rápido do topo (linksRapidos da configuração) */
  linksRapidos?: { rotulo: string; url: string; icone?: string; cor?: string }[]
  /** a Central está rodando no PC com Windows (na nuvem não vem ou vem false): libera "Abrir SAP" */
  noPc?: boolean
  /** na nuvem: "Abrir SAP" pede ao PC do trabalho pela ponte */
  sapPelaPonte?: boolean
}

let atual: ConfigPublica | null = null

/** Guarda a configuração lida do servidor (o App chama depois do login). */
export function definirConfigPublica(cfg: ConfigPublica) {
  atual = cfg
}

/** A configuração carregada; antes do login não existe (a tela de login não usa nomes). */
export function config(): ConfigPublica {
  if (!atual) throw new Error("Configuração da Central ainda não carregada (GET /api/config)")
  return atual
}

/** Sites do menu Link rápido, na ordem da configuração (sem o campo, lista vazia). */
export const linksRapidos = (cfg: ConfigPublica = config()) => cfg.linksRapidos ?? []

/** "Abrir SAP" só aparece na Central do PC: a nuvem não tem SAP GUI. */
export const podeAbrirSap = (cfg: ConfigPublica = config()) => cfg.noPc === true || cfg.sapPelaPonte === true

const ROTULOS = {
  empresa: c => c.empresa.nome,
  sigla: c => c.empresa.sigla,
  contratada: c => c.contratada.nome,
  demandas: c => c.demandas.nome,
  alocados: c => `Alocados ${c.contratada.nome}`,
  comEmpresa: c => `Com a ${c.empresa.nome}`,
  comContratada: c => `Com a ${c.contratada.nome}`,
  portalContratada: c => `portal da ${c.contratada.nome}`,
} satisfies Record<string, (c: ConfigPublica) => string>

export type Rotulo = keyof typeof ROTULOS

/** Texto de tela montado pelos nomes da configuração ("comEmpresa" -> "Com a Empresa Exemplo"). */
export function rotulo(chave: Rotulo, cfg: ConfigPublica = config()): string {
  return ROTULOS[chave](cfg)
}

const regexInicio = new Map<string, RegExp>()
/** O texto começa com o nome da empresa (empresa.padrao), sem diferença de maiúsculas. Vazio não é. */
export function daEmpresa(texto: string | undefined | null, cfg: ConfigPublica = config()): boolean {
  const p = cfg.empresa.padrao
  if (!regexInicio.has(p)) regexInicio.set(p, new RegExp(`^(?:${p})`, "i"))
  return regexInicio.get(p)!.test(String(texto ?? "").trim())
}

/** O texto cita a empresa em qualquer ponto (empresa.padrao). */
export function citaEmpresa(texto: string | undefined | null, cfg: ConfigPublica = config()): boolean {
  return new RegExp(cfg.empresa.padrao, "i").test(String(texto ?? ""))
}

/** Divisão da empresa como nos dados gravados: sigla, traço longo (U+2013) e o nome. */
export function divisaoDaEmpresa(nome: string, cfg: ConfigPublica = config()): string {
  return `${cfg.empresa.sigla} ${String.fromCharCode(0x2013)} ${nome}`
}

/** A divisão é uma das da empresa (começa com a sigla e o traço longo). */
export function ehDivisaoDaEmpresa(divisao: string | undefined, cfg: ConfigPublica = config()): boolean {
  return !!divisao?.startsWith(divisaoDaEmpresa("", cfg).trimEnd())
}

/** Primeiro nome de quem usa a Central (pessoas.eu). */
export function primeiroNomeEu(cfg: ConfigPublica = config()): string {
  return cfg.pessoas.eu.trim().split(/\s+/)[0] ?? ""
}

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "")
export const escaparRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * Primeiro nome como expressão regular que aceita a letra com ou sem o acento que ela tem no nome
 * ("José Silva" -> /jos[eé]/i), a mesma regra do servidor (server/config.mjs).
 */
export function regexPrimeiroNome(nome: string): RegExp {
  const primeiro = nome.trim().split(/\s+/)[0] ?? ""
  const partes = [...primeiro.normalize("NFC")].map(c => {
    const base = semAcento(c)
    return base !== c ? `[${escaparRegex(base)}${escaparRegex(c)}]` : escaparRegex(c)
  })
  return new RegExp(partes.join(""), "i")
}

/** Nome palavra por palavra, sem acento ("Bruno Quintanilha" -> /bruno.*costa/i): a regra da prioridade de e-mails. */
export function regexNomeSolto(nome: string): RegExp {
  return new RegExp(semAcento(nome).trim().toLowerCase().split(/\s+/).map(escaparRegex).join(".*"), "i")
}

/** Como a Central assina as mudanças no portal dos alocados: o primeiro nome de pessoas.eu, sem acento (o mesmo do servidor). */
export function assinaturaPortal(cfg: ConfigPublica = config()): string {
  return `${semAcento(primeiroNomeEu(cfg))} (via Central de Projetos)`
}

/** Nome de cada fonte de dado como aparece na tela. */
export function nomesFonte(cfg: ConfigPublica = config()): Record<Fonte, string> {
  return { sap: "SAP", zeev: "Zeev", greendocs: "GreenDocs", alocados: rotulo("alocados", cfg), engv10: "EngV10", outlook: "Outlook", rainbow: "Rainbow", demandas: rotulo("demandas", cfg), cronogramas: "Cronogramas" }
}

/** Número de documento do GreenDocs de exemplo, com o código da entidade da configuração (000-U-<código>-0001). */
export function exemploDocumento(cfg: ConfigPublica = config()): string {
  return `000-U-${cfg.empresa.codigoDocumento}-0001`
}

/** Endereço de um sistema (sistemas.<id>), sem a barra do fim; vazio se não estiver na configuração. */
export function urlSistema(id: string, cfg: ConfigPublica = config()): string {
  return (cfg.sistemas[id] ?? "").replace(/\/+$/, "")
}
