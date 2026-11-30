// APP (Análise de Problemas Potenciais) com a IA da Central (29/11/2026), pedido do usuário: "falar sobre a
// atividade e ela elencar riscos e medidas, ou eu colocar o risco e ela melhorar o texto e falar sobre medidas".
// Aqui só monta o pedido e limpa a resposta: nada entra na APP sem o usuário revisar e clicar Inserir/Aplicar.
// Decisões dele: a IA sugere P e G (ele confere); as medidas vão para Causa e Ação da Prevenção.

import { semTravessao } from "./ia.mjs"
import { obterConfig } from "./config.mjs"

const MAX_TEXTO = 12000
const MAX_LINHAS = 30

const contexto = ({ servico, local, etapas = [] }) => [
  ...(servico ? [`Serviço: ${servico}`] : []),
  ...(local ? [`Local: ${local}`] : []),
  ...(etapas.length ? [`Etapas que já estão na APP (não repita): ${etapas.slice(0, 40).join("; ")}`] : []),
]

const regras = () => [
  `- Contexto: fábrica de celulose (${obterConfig().empresa.nome}), obras e manutenção de engenharia. Pense em segurança das pessoas, meio ambiente, equipamento, prazo e qualidade.`,
  "- P (probabilidade) e G (gravidade): inteiros de 1 a 10 (baixa 1 a 3, média 4 a 6, alta 7 a 10). motivo: uma frase curta que justifica P e G.",
  "- acao: medidas preventivas concretas, na ordem da hierarquia de controles (eliminar, substituir, controle de engenharia, procedimento e permissão de trabalho, EPI).",
  // 29/11/2026: no teste real a IA citou NR-13 para bloqueio e NR-35/NR-12 para içamento; daí a lista do que cada uma cobre
  "- Cite NR só quando for a certa para o assunto: NR-10 eletricidade e bloqueio elétrico; NR-11 içamento, movimentação e transporte de carga (munck, guindaste, talha); NR-12 máquinas e equipamentos; NR-13 vasos de pressão, caldeiras e tubulações; NR-18 obra, andaime e escavação; NR-20 inflamáveis e combustíveis, inclusive trabalho a quente perto deles; NR-33 espaço confinado; NR-35 trabalho em altura. Na dúvida, não cite.",
  "- Use o nome do produto, do equipamento e do local exatamente como no texto (gás natural é gás natural, não troque por GLP ou outro).",
  "- causa: por que o problema pode acontecer.",
  "- Não invente dados do local ou do equipamento que não estejam no texto; escreva de forma geral quando não souber.",
  "- Frases curtas, em português do Brasil, sem travessão.",
]

/** Modo 1: o usuário descreve a atividade; a IA propõe etapas, problemas potenciais, P, G, causa e ação. */
export function pedidoRiscos(atividade, ctx = {}) {
  return [
    "Você ajuda a montar uma APP (Análise de Problemas Potenciais, P-PC-0291) de uma atividade de engenharia. Responda SOMENTE com um JSON:",
    '{"linhas":[{"etapa":"...","fase":"PREPARATIVO ou EXECUÇÃO","problema":"o que pode sair errado","p":1,"g":1,"motivo":"...","causa":"...","acao":"..."}]}',
    "Regras:",
    "- Uma linha por problema potencial; a mesma etapa pode ter várias linhas. Entre 3 e 15 linhas, as mais importantes primeiro.",
    ...regras(),
    "",
    ...contexto(ctx),
    "Atividade descrita pelo usuário:",
    String(atividade ?? "").slice(0, MAX_TEXTO),
  ].join("\n")
}

/** Modo 2: o usuário já escreveu o risco; a IA melhora o texto e sugere causa, medidas, P e G. */
export function pedidoMelhorarRisco(linha, ctx = {}) {
  return [
    "Você ajuda a revisar uma linha de APP (Análise de Problemas Potenciais, P-PC-0291). Melhore a redação do problema potencial (mantenha o sentido, deixe claro e específico) e sugira causa, medidas, P e G. Responda SOMENTE com um JSON:",
    '{"problema":"...","causa":"...","acao":"...","p":1,"g":1,"motivo":"..."}',
    "Regras:",
    "- Se a causa ou a ação já existirem, melhore o texto delas e complete o que faltar, sem perder o que o usuário escreveu.",
    ...regras(),
    "",
    ...contexto(ctx),
    `Etapa: ${String(linha?.etapa ?? "").slice(0, 2000)}`,
    `Problema potencial: ${String(linha?.problema ?? "").slice(0, 4000)}`,
    `Causa (atual): ${String(linha?.causa ?? "").slice(0, 2000)}`,
    `Ação preventiva (atual): ${String(linha?.acao ?? "").slice(0, 4000)}`,
  ].join("\n")
}

const limpa = v => { const s = semTravessao(String(v ?? "")).replace(/[ \t]+/g, " ").trim(); return s || null }
const nota = v => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 10 ? n : null }
const fase = v => { const s = String(v ?? "").trim().toUpperCase(); return s === "PREPARATIVO" ? "PREPARATIVO" : s === "EXECUÇÃO" || s === "EXECUCAO" ? "EXECUÇÃO" : null }
const json = r => {
  const s = String(r ?? ""), ini = s.indexOf("{"), fim = s.lastIndexOf("}")
  try { return ini >= 0 && fim > ini ? JSON.parse(s.slice(ini, fim + 1)) : null } catch { return null }
}

export function lerRiscos(resposta) {
  const j = json(resposta)
  const linhas = Array.isArray(j?.linhas) ? j.linhas : []
  return linhas.map(l => ({
    etapa: limpa(l?.etapa), fase: fase(l?.fase), problema: limpa(l?.problema), p: nota(l?.p), g: nota(l?.g),
    motivo: limpa(l?.motivo), causa: limpa(l?.causa), acao: limpa(l?.acao),
  })).filter(l => l.problema).slice(0, MAX_LINHAS)
}

export function lerMelhoria(resposta) {
  const j = json(resposta)
  const problema = limpa(j?.problema)
  if (!problema) return null
  return { problema, causa: limpa(j.causa), acao: limpa(j.acao), p: nota(j.p), g: nota(j.g), motivo: limpa(j.motivo) }
}
