// IA dos textos (29/11/2026): o Groq (grátis, chave na pasta de dados da Central, vale nos dois PCs) quando a
// chave está gravada; senão o Claude Code deste PC (perguntarClaude). Pedido do usuário: quem usar a Central em
// outro PC não tem o Claude dele. Se o Groq estiver configurado e falhar, o erro aparece: não cai escondido no Claude.
// (O Ollama Cloud foi tirado em 29/11/2026, a pedido do usuário: a conta tinha limite grátis de US$ 0.)

// Groq: formato OpenAI. Modelo escolhido por mim a pedido dele ("já escolhe pra mim"): o gpt-oss-120b,
// grande e bom em português.
import { regraDaTarefa } from "./ia-regras.mjs"
import { lerCabecalhos } from "./ia-uso.mjs"

const GROQ = "https://api.groq.com/openai/v1"
export const GROQ_MODELO_PADRAO = "openai/gpt-oss-120b"

/** uso (opcional, ia-uso.mjs): cada resposta conta no limite grátis; o 429 vira "qual limite acabou e quando volta". */
async function chamarGroq(fetch, chave, modelo, pedido, limiteMs, temperatura, uso) {
  const r = await fetch(`${GROQ}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${chave}` },
    body: JSON.stringify({ model: modelo, messages: [{ role: "user", content: pedido }], ...(temperatura !== undefined ? { temperature: temperatura } : {}) }),
    signal: AbortSignal.timeout(limiteMs),
  })
  const j = await r.json().catch(() => ({}))
  if (uso && r.headers) await uso.registrar({ tokens: j.usage?.total_tokens ?? 0, groq: lerCabecalhos(r.headers) })
  if (r.status === 429 && uso && r.headers) throw new Error(uso.mensagemLimite(r.headers, j.error?.message))
  if (!r.ok) throw new Error(`Groq recusou: ${j.error?.message ?? r.status}`)
  const texto = String(j.choices?.[0]?.message?.content ?? "").trim()
  if (!texto) throw new Error("O Groq respondeu vazio.")
  return texto
}

export function criarIa({ ambiente, claude, fetch = globalThis.fetch, uso }) {
  // Groq se tiver a chave, senão o Claude deste PC
  async function config() {
    const g = await ambiente("groq").catch(() => ({}))
    return g.GROQ_API_KEY ? { motor: "groq", chave: g.GROQ_API_KEY, modelo: g.GROQ_MODEL || GROQ_MODELO_PADRAO } : null
  }
  return {
    /** qual IA vai responder (a tela mostra "Groq (modelo)" ou "Claude") */
    async qual() {
      const c = await config()
      return c ? { motor: c.motor, modelo: c.modelo } : { motor: "claude" }
    },
    /** temperatura: só quem pede variar (o Melhorar texto); o resto fica no padrão do serviço */
    async perguntar(pedido, limiteMs = 180000, { temperatura } = {}) {
      const c = await config()
      if (!c) return claude(pedido, limiteMs)
      return chamarGroq(fetch, c.chave, c.modelo, pedido, limiteMs, temperatura, uso)
    },
    /**
     * A APP prefere o Claude (29/11/2026, o usuário: "é mais inteligente nas respostas"). No PC sem o Claude
     * (quem usar a Central em outro PC), cai no Groq e diz isso em "motor"; sem os dois, o erro do Claude aparece.
     */
    /**
     * Pergunta pela regra da tarefa (ia-regras.mjs, 04/12/2026) e diz quem respondeu.
     * Tarefa do Claude: o Claude no modelo da regra; sem ele (nuvem, outro PC), o Groq. Tarefa interna: o Groq
     * quando há chave (se ele falhar, o erro aparece), senão o Claude deste PC no modelo padrão dele.
     */
    async perguntarTarefa(tarefa, pedido, limiteMs = 180000, { temperatura } = {}) {
      const regra = regraDaTarefa(tarefa)
      const c = await config()
      if (regra.motor === "claude") {
        try {
          return { texto: await claude(pedido, limiteMs, { modelo: regra.modelo, esforco: regra.esforco }), motor: "claude" }
        } catch (e) {
          if (!c) throw e
          return { texto: await chamarGroq(fetch, c.chave, c.modelo, pedido, limiteMs, temperatura, uso), motor: "groq" }
        }
      }
      if (c) return { texto: await chamarGroq(fetch, c.chave, c.modelo, pedido, limiteMs, temperatura, uso), motor: "groq" }
      if (regra.soGroq) throw new Error("a chave do Groq não está gravada em Configurar")
      return { texto: await claude(pedido, limiteMs), motor: "claude" }
    },
    async perguntarPreferindoClaude(pedido, limiteMs = 180000) {
      try {
        return { texto: await claude(pedido, limiteMs), motor: "claude" }
      } catch (e) {
        const c = await config()
        if (!c) throw e
        return { texto: await chamarGroq(fetch, c.chave, c.modelo, pedido, limiteMs, undefined, uso), motor: "groq" }
      }
    },
  }
}

/**
 * Jeitos de escrever (29/11/2026): o usuário pediu "cada hora faz um texto para não ficar muito artificial",
 * "mas sempre ético e cortês". Cada pedido sorteia um; todos são educados, a regra de cortesia vale para todos.
 */
export const JEITOS = [
  "comece com um cumprimento simples e vá direto ao assunto, como um colega de trabalho escreveria",
  "abra agradecendo a parceria e depois explique o que precisa, em tom leve",
  "use frases curtas e objetivas, com um fechamento cordial oferecendo ajuda",
  "escreva de forma próxima e gentil, como quem conversa, sem formalidade excessiva",
  "explique em uma frase por que isso importa para o projeto e peça o retorno com educação",
]

/** Pedido para melhorar o corpo de um e-mail (HTML), sem mexer em fatos nem na formatação. */
export function pedidoMelhorar(html, jeito = Math.floor(Math.random() * JEITOS.length)) {
  return [
    "Melhore a redação do corpo de e-mail abaixo, em português do Brasil, para ficar claro, natural e humano (nada de texto engessado ou de robô).",
    `Jeito desta vez: ${JEITOS[jeito % JEITOS.length]}.`,
    "Regras:",
    "- Sempre ético, cortês e respeitoso: nunca ríspido, irônico, acusatório, ameaçador ou de cobrança agressiva; trate a pessoa com consideração.",
    "- Evite clichês e fórmulas prontas (\"venho por meio deste\", \"constatamos\", \"solicito\"); varie as palavras.",
    "- Não invente nada e não tire informação: mantenha todos os números, datas, nomes, códigos de documento, RCs, valores e links exatamente como estão.",
    "- Mantenha o HTML: as mesmas tabelas, linhas e células, na mesma ordem. Mude só as frases fora das tabelas.",
    "- Não use travessão (— ou –).",
    "- Responda só com o HTML final, sem explicação e sem cercas de código.",
    "",
    html,
  ].join("\n")
}

const conta = (html, tag) => (html.match(new RegExp(`<${tag}[\\s>]`, "gi")) ?? []).length

/** A resposta manteve as tabelas, linhas e células? (senão a Central fica com o texto original) */
export function mesmaEstrutura(antes, depois) {
  return ["table", "tr", "td", "th"].every(t => conta(antes, t) === conta(depois, t)) && /<[a-z]/i.test(depois)
}

/** Regra do usuário: nunca travessão. Também tira ```html ... ``` que alguns modelos põem em volta. */
export function semTravessao(texto) {
  return texto.replace(/^```[a-z]*\s*/i, "").replace(/\s*```\s*$/, "").replace(/\s*[—–]\s*/g, ", ").trim()
}

/** "Testar" do Groq: a chave lista os modelos e uma pergunta curta tem que responder (só a lista não prova que dá para usar). */
export async function testarGroq(env, fetch = globalThis.fetch) {
  if (!env.GROQ_API_KEY) return { ok: false, mensagem: "Falta a chave de API (crie em console.groq.com, menu API Keys)." }
  const modelo = env.GROQ_MODEL || GROQ_MODELO_PADRAO
  const r = await fetch(`${GROQ}/models`, { headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` }, signal: AbortSignal.timeout(20000) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) return { ok: false, mensagem: `Groq recusou a chave: ${j.error?.message ?? r.status}` }
  const nomes = (j.data ?? []).map(m => m.id).filter(Boolean)
  if (nomes.length && !nomes.includes(modelo)) return { ok: false, mensagem: `Chave ok, mas o modelo "${modelo}" não existe. Disponíveis: ${nomes.join(", ")}` }
  try {
    await chamarGroq(fetch, env.GROQ_API_KEY, modelo, "Responda só: ok", 30000)
  } catch (e) {
    return { ok: false, mensagem: `Chave ok, mas o Groq recusou responder: ${e.message.replace(/^Groq recusou: /, "")}` }
  }
  return { ok: true, mensagem: `Chave ok e respondendo. Modelo ${modelo}: a Central passa a usar o Groq nos textos.` }
}
