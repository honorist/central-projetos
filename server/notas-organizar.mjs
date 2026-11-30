// Organizar a nota do projeto (29/11/2026): o usuário cola o que aconteceu (reunião, e-mail, conversa) e a IA da
// Central (Groq; sem chave, o Claude) separa em decisões, combinados (o quê, quem, até quando) e riscos.
// Aqui só monta o pedido e limpa a resposta: nada é gravado; o usuário revisa na tela antes de gravar.
// Regra dele: combinado sem data no texto fica sem prazo. A IA nunca inventa data.

import { semTravessao } from "./ia.mjs"
import { obterConfig } from "./config.mjs"

const MAX_TEXTO = 20000
const MAX_PESSOAS = 200

/** O texto cita alguma data ou prazo? Sem isso, nenhum prazo que a IA devolver é aceito. */
// palavra inteira com acento: o \b do JavaScript não vê "ã" como letra ("amanhã" falhava)
const palavra = s => new RegExp(`(?<![\\p{L}\\d])(?:${s})(?![\\p{L}\\d])`, "iu")
// revisão final (29/11/2026): sem falso positivo de engenharia. "3/4 pol" e "1/2\"" são bitola, não data;
// "segunda opção", "quinta caldeira" e "hoje o sistema parou" não são prazo: dia da semana e "hoje" só contam
// depois de uma palavra de prazo (até, na, próxima...).
const ANTES_DIA = "(?:at[ée]|na|no|nesta|neste|nessa|esta|essa|desta|pr[óo]xima|pr[óo]ximo|para|pra|de|toda)\\s+(?:pr[óo]xima\\s+)?"
const QUANTOS = "\\d+|um|uma|dois|duas|tr[êe]s|quatro|cinco|seis|sete|oito|nove|dez|quinze|trinta"
const DATAS = [
  new RegExp("(?<![\\p{L}\\d])\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?(?![\\p{L}\\d])(?!\\s*(?:pol|\"|”|''|mm|polegada))", "iu"),
  palavra("\\d{1,2}\\.\\d{1,2}\\.\\d{2,4}"), palavra("\\d{4}-\\d{2}-\\d{2}"), palavra("dia\\s+\\d{1,2}"),
  palavra("amanh[ãa]|depois de amanh[ãa]"),
  palavra("(?:at[ée]|para|pra|ainda)\\s+hoje|hoje\\s+(?:[àa]\\s+(?:tarde|noite)|de\\s+manh[ãa]|mesmo|at[ée])"),
  palavra(`${ANTES_DIA}(?:(?:segunda|ter[çc]a|quarta|quinta|sexta)(?:-feira)?|s[áa]bado|domingo)`),
  palavra("semana que vem|pr[óo]xima semana|m[êe]s que vem|pr[óo]ximo m[êe]s|fim do m[êe]s|fim da semana|final do m[êe]s"),
  palavra(`(?:em|prazo de|dentro de)\\s+(?:${QUANTOS})\\s+(?:dias?|semanas?|meses|m[êe]s)`),
  palavra("janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro"),
]
export function temDataNoTexto(texto) {
  return DATAS.some(r => r.test(String(texto ?? "")))
}

export function pedidoOrganizar(texto, { data, projeto, pessoas = [] }) {
  return [
    `Você organiza registros de projetos de engenharia da ${obterConfig().empresa.nome}. Leia o registro abaixo e responda SOMENTE com um JSON:`,
    '{"decisoes":["..."],"combinados":[{"texto":"o que fazer","quem":"nome ou empresa","prazo":"AAAA-MM-DD","evidencia":"trecho exato do registro que diz o prazo"}],"riscos":["..."]}',
    "Regras:",
    "- decisoes: o que foi decidido ou aprovado. combinados: tarefas que alguém ficou de fazer. riscos: o que pode atrasar ou dar errado.",
    "- Não invente nada: só o que está no registro. Se não houver itens de um tipo, devolva a lista vazia.",
    `- prazo: só quando o registro disser a data ou o prazo; converta datas relativas (amanhã, sexta, semana que vem) a partir de ${data}. Sem data no registro para aquele combinado, use null. evidencia: copie do registro, sem mudar nada, o trecho que diz o prazo daquele combinado (null quando o prazo for null).`,
    "- quem: quem ficou de fazer. Se for quem escreveu o registro, use \"eu\". Se não estiver claro, use null.",
    ...(pessoas.length ? [`- Se o nome bater com alguém deste cadastro, escreva como no cadastro: ${pessoas.slice(0, MAX_PESSOAS).join(", ")}.`] : []),
    "- Frases curtas, em português do Brasil, sem travessão.",
    "",
    `Projeto: ${projeto}`,
    `Data do registro: ${data}`,
    "Registro:",
    String(texto ?? "").slice(0, MAX_TEXTO),
  ].join("\n")
}

const limpa = v => semTravessao(String(v ?? "")).replace(/\s+/g, " ").trim()
const chave = v => v.toLowerCase().replace(/[\s.,;:!?]+/g, " ").trim()
const dataValida = v => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v // 2026-02-31 não passa
}
const semRepetir = itens => {
  const vistos = new Set()
  return itens.filter(x => { const k = chave(x.texto ?? x); if (!k || vistos.has(k)) return false; vistos.add(k); return true })
}

// ---- a conta da data é da Central, não da IA (29/11/2026: o modelo pôs "na sexta" numa quarta) ----
const iso = d => d.toISOString().slice(0, 10)
const dia0 = s => new Date(`${s}T12:00:00Z`)
const soma = (s, n) => { const d = dia0(s); d.setUTCDate(d.getUTCDate() + n); return iso(d) }
const NUM = { um: 1, uma: 1, dois: 2, duas: 2, "três": 3, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, quinze: 15, trinta: 30 }
const DIAS_SEMANA = [["domingo"], ["segunda"], ["terça", "terca"], ["quarta"], ["quinta"], ["sexta"], ["sábado", "sabado"]]
const montaData = (a, m, d) => { const s = `${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`; return dataValida(s) ? s : null }

/**
 * O prazo do combinado a partir do trecho (evidencia) e da data do registro. Datas e expressões que dá para contar
 * (dia da semana, amanhã, em 15 dias, dia 5, 05/12, fim do mês) a Central calcula; a data da IA só fica nos casos
 * vagos ("semana que vem", nome do mês) e quando cabe no que o trecho diz.
 */
export function resolverPrazo(evidencia, registro, prazoIa) {
  const e = String(evidencia ?? "").toLowerCase()
  const ano = Number(registro.slice(0, 4)), mes = Number(registro.slice(5, 7)), hoje = Number(registro.slice(8, 10))
  let m
  if ((m = /(\d{4})-(\d{2})-(\d{2})/.exec(e))) return montaData(m[1], m[2], m[3])
  if ((m = /(?<!\d)(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})(?!\d)/.exec(e))) return montaData(m[3].length === 2 ? `20${m[3]}` : m[3], m[2], m[1])
  if ((m = /(?<!\d)(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(e))) {
    const neste = montaData(ano, m[2], m[1])
    // dd/mm sem ano: o ano do registro; se ficar mais de 60 dias para trás, é o ano que vem
    return neste && dia0(neste) < dia0(soma(registro, -60)) ? montaData(ano + 1, m[2], m[1]) : neste
  }
  if ((m = /dia\s+(\d{1,2})(?!\d)/.exec(e))) {
    const d = Number(m[1])
    return d >= hoje ? montaData(ano, mes, d) : montaData(mes === 12 ? ano + 1 : ano, mes === 12 ? 1 : mes + 1, d)
  }
  if (/depois de amanh[ãa]/.test(e)) return soma(registro, 2)
  if (/amanh[ãa]/.test(e)) return soma(registro, 1)
  if (/hoje/.test(e)) return registro
  if ((m = new RegExp(`(\\d+|${Object.keys(NUM).join("|")})\\s+(dias?|semanas?)`).exec(e))) {
    const n = Number(m[1]) || NUM[m[1]]
    return soma(registro, /semana/.test(m[2]) ? n * 7 : n)
  }
  const ds = DIAS_SEMANA.findIndex(nomes => nomes.some(n => new RegExp(`(?<![\\p{L}])${n}`, "u").test(e)))
  if (ds >= 0 && !/semana que vem|pr[óo]xima semana/.test(e)) {
    const atual = dia0(registro).getUTCDay()
    return soma(registro, ((ds - atual + 7) % 7) || 7) // o próximo, nunca o próprio dia do registro
  }
  if (/f(?:im|inal) do m[êe]s/.test(e)) return iso(new Date(Date.UTC(ano, mes, 0, 12)))
  if (!dataValida(prazoIa)) return null
  if (/semana que vem|pr[óo]xima semana/.test(e)) {
    const dias = (dia0(prazoIa) - dia0(registro)) / 86400000
    return dias >= 1 && dias <= 13 ? prazoIa : null
  }
  return prazoIa
}

/**
 * A resposta da IA em listas limpas; resposta sem JSON vira listas vazias (o usuário escreve à mão na revisão).
 * dataRegistro: a data do registro, para a Central fazer a conta do prazo (sem ela, fica a data da IA conferida).
 */
export function lerOrganizacao(resposta, textoOriginal, dataRegistro) {
  const r = String(resposta ?? "")
  const ini = r.indexOf("{"), fim = r.lastIndexOf("}")
  let j = {}
  try { j = ini >= 0 && fim > ini ? JSON.parse(r.slice(ini, fim + 1)) : {} } catch { j = {} }
  const lista = v => (Array.isArray(v) ? v : [])
  // revisão final (29/11/2026): o prazo vale por combinado, não pelo texto inteiro. A IA tem que citar o trecho
  // (evidencia); o trecho tem que estar no registro e ter data. Senão o prazo some ("sem prazo").
  const norm = s => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim()
  const original = norm(textoOriginal)
  const temEvidencia = ev => { const e = norm(ev); return e.length >= 3 && original.includes(e) && temDataNoTexto(e) }
  return {
    decisoes: semRepetir(lista(j.decisoes).map(limpa)),
    combinados: semRepetir(lista(j.combinados).map(c => {
      const quem = limpa(c?.quem)
      return { texto: limpa(c?.texto), quem: !quem || /^[-?]+$/.test(quem) || /^null$/i.test(quem) ? null : quem, prazo: !temEvidencia(c?.evidencia) ? null : dataValida(dataRegistro) ? resolverPrazo(c.evidencia, dataRegistro, c.prazo) : dataValida(c?.prazo) ? c.prazo : null }
    })),
    riscos: semRepetir(lista(j.riscos).map(limpa)),
  }
}
