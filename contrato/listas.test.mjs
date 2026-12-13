// As listas copiadas do servidor Node (listas.mjs) continuam iguais às dele enquanto server/ existir, e nenhum
// arquivo da suíte importa código de server/ (na etapa 9 o Node sai e a suíte tem de continuar rodando).
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"
import { COLECOES, SISTEMAS_SO_PC } from "./listas.mjs"

const RAIZ = path.resolve(import.meta.dirname, "..")
const TEM_SERVIDOR_NODE = fs.existsSync(path.join(RAIZ, "server", "armazem.mjs")) && fs.existsSync(path.join(RAIZ, "server", "cofre.mjs"))

/** Todos os .mjs da suíte (contrato/ e contrato/casos/). */
function arquivosDaSuite() {
  const pastas = [import.meta.dirname, path.join(import.meta.dirname, "casos")]
  return pastas.flatMap(p => fs.readdirSync(p).filter(n => n.endsWith(".mjs")).map(n => path.join(p, n)))
}

describe("listas copiadas do servidor", () => {
  it("nenhum arquivo da suíte importa código de server/ (só este teste confere a cópia, e pula sem server/)", () => {
    const importa = /\bfrom\s+["'](?:\.\.\/)+server\/|import\(\s*["'](?:\.\.\/)+server\//
    const achados = arquivosDaSuite().filter(a => path.basename(a) !== "listas.test.mjs" && importa.test(fs.readFileSync(a, "utf8")))
    expect(achados.map(a => path.relative(RAIZ, a))).toEqual([])
  })

  it.skipIf(!TEM_SERVIDOR_NODE)("COLECOES é a mesma de server/armazem.mjs", () => {
    const fonte = fs.readFileSync(path.join(RAIZ, "server", "armazem.mjs"), "utf8")
    expect(COLECOES).toEqual(JSON.parse(/export const COLECOES = (\[[^\]]*\])/.exec(fonte)[1]))
  })

  it.skipIf(!TEM_SERVIDOR_NODE)("SISTEMAS_SO_PC são os sistemas soPc de server/cofre.mjs", async () => {
    const { SISTEMAS_COFRE } = await import(pathToFileURL(path.join(RAIZ, "server", "cofre.mjs")).href)
    expect(SISTEMAS_SO_PC).toEqual(Object.entries(SISTEMAS_COFRE).filter(([, d]) => d.soPc).map(([id]) => id))
  })
})
