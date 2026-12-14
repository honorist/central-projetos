// Ajudas comuns dos casos do contrato: lê a resposta (JSON, texto ou vazia) e confere contra a referência do grupo.
import fs from "node:fs"
import path from "node:path"
import { conferir } from "./comparar.mjs"

const ROTAS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "rotas.json"), "utf8"))

/**
 * Etapa até a qual a suíte roda (CONTRATO_ETAPA, padrão 10 = tudo). Um servidor Rust ainda na etapa 5 roda a suíte com
 * CONTRATO_ETAPA=5: os grupos das etapas seguintes e os casos que dependem de rota de etapa posterior ficam de fora.
 */
export const etapaLimite = (env = process.env) => {
  const n = Number(env.CONTRATO_ETAPA)
  return Number.isInteger(n) && n >= 1 ? n : 10
}

/** Etapa de um grupo de rotas.json (a menor, se o grupo tivesse mais de uma). */
export const etapaDoGrupo = grupo => {
  const etapas = ROTAS.filter(r => r.grupo === grupo).map(r => r.etapa)
  if (!etapas.length) throw new Error(`Grupo "${grupo}" não existe em rotas.json: confira o nome em const G do arquivo de casos.`)
  return Math.min(...etapas)
}

/**
 * Etapa de uma rota ("METODO /caminho", o mesmo texto de `rota:` nos casos). Um grupo pode ter rotas de etapas diferentes
 * (acesso: o login mínimo que o lançador usa é da etapa 2, o resto da 3); o caso que usa rota de etapa posterior à
 * menor do grupo pula com it.skipIf(requerEtapa(etapaDaRota("..."))).
 */
export const etapaDaRota = texto => {
  const r = ROTAS.find(x => `${x.metodo} ${x.caminho}` === texto)
  if (!r) throw new Error(`Rota "${texto}" não existe em rotas.json.`)
  return r.etapa
}

/** Verdadeiro quando o grupo é de uma etapa acima de CONTRATO_ETAPA: o arquivo do grupo se pula inteiro (describe.skipIf). */
export const pularGrupo = (grupo, env = process.env) => etapaDoGrupo(grupo) > etapaLimite(env)

/** Verdadeiro quando o caso depende de uma rota da etapa `n` e ela ainda não está ligada (it.skipIf(requerEtapa(9))). */
export const requerEtapa = (n, env = process.env) => n > etapaLimite(env)

// Data com hifens no lugar dos dois-pontos (nome de arquivo de versão e de lixeira): muda a cada execução.
const DATA_DE_ARQUIVO = /\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z/g

// Ids sorteados pelo servidor. Decisão de contrato: o servidor Rust gera ids com estas MESMAS formas, senão a comparação
// não os reconhece. Só eles viram marcador (<id1>, <id2>...); qualquer outro id (os da semente, como p_exemplo1 e
// ori_cracha, e os fixos dos casos) é comparado literalmente.
//   registro de coleção (novoId em server/armazem.mjs): prefixo minúsculo, "_", Date.now() em base 36 (8 caracteres)
//     e 3 bytes aleatórios em hexadecimal (6 caracteres)
//   usuário do acesso: UUID v4 (crypto.randomUUID)
//   pedido da ponte: 8 bytes em hexadecimal (16 caracteres)
//   prévia dos reports e consulta avulsa: 6 bytes em hexadecimal (12 caracteres)
export const ID_SORTEADO = /\b([a-z]+)_[a-z0-9]{8}[0-9a-f]{6}\b/g
const FORMAS_SORTEADAS = [
  /^[a-z]+_[a-z0-9]{8}[0-9a-f]{6}$/,
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  /^[0-9a-f]{16}$/,
  /^[0-9a-f]{12}$/,
]
export const idSorteado = v => FORMAS_SORTEADAS.some(re => re.test(v))

/**
 * Troca nomes de arquivo com data por marcador. Os ids sorteados são marcados depois, por normalizar, no mesmo mapa dos ids.
 * Decisão de contrato: o nome de arquivo da lixeira (`arquivo`, visível ao front) é "<id>.<data ISO com hifens>.json"
 * (ex.: p_excluido1.2026-01-11T12-00-00-000Z.json) e o da versão é a data ISO com hifens; o Rust gera os mesmos formatos.
 */
export function limpar(valor) {
  const andar = v => {
    if (typeof v === "string") return v.replace(DATA_DE_ARQUIVO, "<data-arquivo>")
    if (Array.isArray(v)) return v.map(andar)
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, andar(x)]))
    return v
  }
  return andar(valor)
}

/**
 * Opções de normalizar: o id sorteado dentro de um texto (nome de arquivo da lixeira) vale o mesmo <idN> do campo id, e
 * só id sorteado vira marcador (o resto é literal).
 */
export const OPCOES_NORMALIZAR = { incorporados: ID_SORTEADO, sorteado: idSorteado }

/** { status, tipo, corpo } de uma Response: JSON vira objeto, outro texto fica texto, corpo vazio vira null. */
export async function ler(r) {
  const tipo = r.headers.get("content-type") ?? ""
  const texto = await r.text()
  let corpo = null
  if (texto) {
    if (/json/i.test(tipo)) { try { corpo = JSON.parse(texto) } catch { corpo = texto } } else corpo = texto
  }
  return { status: r.status, tipo, corpo: limpar(corpo) }
}

/**
 * Confere uma resposta com a referência: `rota` é o texto de metodo + " " + caminho do rotas.json (a cobertura procura
 * esse literal em `rota: "..."`), `variante` diz qual situação do caso. Devolve { status, tipo, corpo } para o teste seguir.
 */
export async function caso(grupo, { rota }, variante, r) {
  const lida = await ler(r)
  conferir(grupo, `${rota} | ${variante}`, { status: lida.status, corpo: lida.corpo }, OPCOES_NORMALIZAR)
  return lida
}

/** Como `caso`, mas confere também o tipo de conteúdo (respostas que não são JSON). */
export async function casoComTipo(grupo, { rota }, variante, r) {
  const lida = await ler(r)
  conferir(grupo, `${rota} | ${variante}`, { status: lida.status, corpo: { tipo: lida.tipo, corpo: lida.corpo } }, OPCOES_NORMALIZAR)
  return lida
}

/** Entra com e-mail e senha e devolve o pedido com o cookie da sessão (mais o cookie, para quem quiser reusar). */
export async function entrarComo(central, email, senha, extra = {}) {
  const r = await fetch(`${central.url}/api/acesso/entrar`, { method: "POST", headers: { "Content-Type": "application/json", "X-Central": "1" }, body: JSON.stringify({ email, senha, ...extra }) })
  const cookie = (r.headers.getSetCookie().find(c => c.startsWith("central_sessao=")) ?? "").split(";")[0]
  const pedir = (metodo, rota, corpo) => fetch(central.url + rota, {
    method: metodo,
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
    headers: { "Content-Type": "application/json", "X-Central": "1", ...(cookie ? { Cookie: cookie } : {}) },
  })
  return { status: r.status, cookie, pedir }
}

/**
 * Resposta a um corpo que não é JSON: a mensagem do erro vem do analisador de JSON de cada linguagem (a do Node é a do V8),
 * então a referência guarda só o status e um marcador no lugar do texto.
 */
export async function comMensagemGenerica(r) {
  const lida = await ler(r)
  const corpo = lida.corpo && typeof lida.corpo === "object" && "erro" in lida.corpo ? { ...lida.corpo, erro: "<mensagem do analisador de JSON>" } : lida.corpo
  return new Response(JSON.stringify(corpo), { status: lida.status, headers: { "content-type": "application/json" } })
}
