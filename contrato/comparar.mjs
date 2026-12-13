// Comparador da suíte de contrato: normaliza valores que mudam a cada execução (ids e datas)
// e confere a resposta contra a referência gravada em referencias/<grupo>.json.
import fs from "node:fs"
import path from "node:path"
import { expect } from "vitest"

const PASTA_REFERENCIAS = path.join(import.meta.dirname, "referencias")

// String ISO de data COM hora (2026-12-12T10:00:00.000Z, com ou sem fuso). Data pura (AAAA-MM-DD) é conteúdo e fica como está.
const ISO_COM_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/

function chaveDeId(chave) {
  return chave === "id" || (chave.length > 2 && chave.endsWith("Id"))
}

function chaveDeLista(chave) {
  return chave === "ids" || (chave.length > 3 && chave.endsWith("Ids"))
}

function chaveDeData(chave) {
  return chave === "criadoEm" || chave === "atualizadoEm" || chave === "inicio" || chave === "fim" || chave.startsWith("expira")
}

/**
 * Troca valores instáveis por marcadores, recursivamente.
 * Ids viram "<id1>", "<id2>"... na ordem de percurso (chaves ordenadas, arrays na ordem original; o mesmo valor sempre recebe o mesmo marcador),
 * assim a ligação entre projetoId e id continua sendo conferida. Só vale para string não vazia.
 * Datas: string ISO com hora vira "<data>"; número sob chave de data vira "<data-num>"; o resto fica como está.
 * `incorporados` (opcional): expressão global cujos trechos dentro de qualquer texto (um id no nome de arquivo, por exemplo)
 * entram no MESMO mapa de marcadores dos ids, então o mesmo id vale o mesmo marcador onde aparecer. Sem ela, nada muda.
 * `sorteado` (opcional): função que diz se um id (em campo de id ou lista de ids) foi sorteado pelo servidor. Com ela, só
 * esses viram marcador; os outros (ids da semente, ids fixos dos casos) ficam literais e são comparados como estão.
 */
export function normalizar(valor, { incorporados, sorteado } = {}) {
  const marcadores = new Map()
  const marcar = (v) => {
    if (typeof v !== "string" || v === "") return v
    if (!marcadores.has(v)) marcadores.set(v, `<id${marcadores.size + 1}>`)
    return marcadores.get(v)
  }
  // campo de id: marca só o sorteado quando a opção existe (o texto incorporado usa a própria expressão)
  const marcarId = v => (sorteado && typeof v === "string" && !sorteado(v) ? v : marcar(v))
  const andar = (v) => {
    if (Array.isArray(v)) return v.map(andar)
    if (typeof v === "string") return ISO_COM_HORA.test(v) ? "<data>" : incorporados ? v.replace(incorporados, m => marcar(m)) : v
    if (v === null || typeof v !== "object") return v
    const saida = {}
    // Chaves em ordem alfabética: os marcadores não dependem da ordem em que o servidor emite os campos.
    for (const chave of Object.keys(v).sort()) {
      const x = v[chave]
      if (chaveDeId(chave) && typeof x === "string") saida[chave] = marcarId(x)
      else if (chaveDeLista(chave) && Array.isArray(x)) saida[chave] = x.map(marcarId)
      else if (chaveDeData(chave) && typeof x === "number") saida[chave] = "<data-num>"
      else saida[chave] = andar(x)
    }
    return saida
  }
  return andar(valor)
}

function ordenar(obj) {
  return Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]))
}

/** Com CONTRATO_GRAVAR=1 grava a referência; senão compara com a gravada. */
export function conferir(grupo, nome, resposta, opcoes) {
  const atual = { status: resposta.status, corpo: normalizar(resposta.corpo, opcoes) }
  const arquivo = path.join(PASTA_REFERENCIAS, `${grupo}.json`)
  const existe = fs.existsSync(arquivo)
  const todas = existe ? JSON.parse(fs.readFileSync(arquivo, "utf8")) : {}

  if (process.env.CONTRATO_GRAVAR === "1") {
    // a referência descreve o Node; gravar contra o Rust apagaria a diferença que a suíte existe para achar
    const servidor = process.env.CENTRAL_SERVIDOR ?? "node"
    if (servidor !== "node") throw new Error(`CONTRATO_GRAVAR=1 com CENTRAL_SERVIDOR=${servidor}: a referência só se grava contra o Node.`)
    todas[nome] = atual
    fs.mkdirSync(PASTA_REFERENCIAS, { recursive: true })
    // traço longo e travessão saem escapados (o arquivo nunca tem o caractere); ler de volta dá o mesmo texto
    const texto = JSON.stringify(ordenar(todas), null, 2).replace(/\u2013/g, "\\u2013").replace(/\u2014/g, "\\u2014")
    fs.writeFileSync(arquivo, texto + "\n", "utf8")
    return
  }

  if (!Object.hasOwn(todas, nome)) throw new Error(`sem referência: ${grupo}/${nome}`)
  expect(atual).toEqual(todas[nome])
}
