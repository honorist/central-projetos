// "Melhorar para diretoria" (Report mensal da Gestão FEL, pedido de 09/11/2026): reescreve um texto do
// report de forma curta, direta e executiva. Usa a IA da Central (Groq ou, sem ele, o Claude sem ferramenta nenhuma).
// Só devolve a sugestão: quem decide trocar é o usuário, na tela.

import { perguntarTarefa } from "./ia-padrao.mjs"
import { obterConfig } from "./config.mjs"

const CAMPOS = {
  destaque: { nome: "destaque do mês", forma: "uma única frase, no máximo 25 palavras" },
  entregas: { nome: "entregas do mês", forma: "lista, um item por linha" },
  proximos: { nome: "próximos passos", forma: "lista, um item por linha" },
  riscos: { nome: "riscos e pontos de atenção", forma: "lista, um item por linha" },
  apoio: { nome: "apoio pedido à diretoria", forma: "lista, um item por linha, cada um começando pelo verbo da decisão ou ação pedida" },
}
const LIMITE = 4000

/** Pedido ao Claude. Exportado para teste. */
export function pedidoDiretoria({ campo, texto, contexto }) {
  const c = CAMPOS[campo]
  if (!c) throw new Error("Campo inválido")
  const t = String(texto ?? "").trim()
  if (!t) throw new Error("Escreva o texto antes de pedir a melhoria")
  if (t.length > LIMITE) throw new Error(`Texto longo demais (máximo ${LIMITE} caracteres)`)
  const { empresa } = obterConfig()
  const fabrica = empresa.local ? `fábrica de celulose de ${empresa.local}` : "fábrica de celulose"
  return [
    `Reescreva o texto abaixo, que é o campo "${c.nome}" do report mensal de um estudo de engenharia da ${empresa.nome} (${fabrica}), para ser lido pela diretoria.`,
    contexto ? `Contexto: ${String(contexto).slice(0, 300)}` : "",
    "Regras:",
    `- Formato: ${c.forma}. Sem numeração, sem aspas. Mantenha exatamente as marcações **negrito**, *itálico* e as linhas de título (#) que estiverem no texto; não crie marcações novas.`,
    "- Português do Brasil, direto e executivo: comece pelo que importa (resultado, decisão, impacto), frases curtas, voz ativa, sem rodeios e sem adjetivos vazios.",
    "- Não invente nada: nenhum fato, número, data, valor, nome ou compromisso que não esteja no texto. Mantenha siglas, TAGs e termos técnicos como estão.",
    "- Pode juntar itens repetidos e cortar o que não acrescenta, mas não perca informação relevante.",
    "- Não use travessão nem emoji.",
    "- Devolva só o texto reescrito, nada mais.",
    "",
    "Texto:",
    t,
  ].filter(l => l !== "").join("\n")
}

/** Limpa o que volta: tira marcadores e linhas vazias; o destaque vira uma linha só. */
export function limparResposta(campo, saida) {
  const linhas = String(saida).replace(/\r/g, "").split("\n").map(l => l.replace(/^\s*(?:[-•*]|\d+[.)])\s+/, "").replace(/\s*[—–]\s*/g, ", ").trim()).filter(Boolean)
  return campo === "destaque" ? linhas.join(" ") : linhas.join("\n")
}

export async function melhorarParaDiretoria(corpo) {
  const pedido = pedidoDiretoria(corpo ?? {})
  return { texto: limparResposta(corpo.campo, await perguntarTarefa("diretoria", pedido, 120000)) }
}
