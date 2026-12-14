// Inventário das rotas HTTP da Central: o juiz da reescrita em Rust. Toda rota que o front, o app de status
// ou os scripts chamam precisa estar em rotas.json, e cada item precisa ter os campos válidos.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { COLECOES } from "./listas.mjs"

const RAIZ = path.resolve(import.meta.dirname, "..")
const ROTAS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "rotas.json"), "utf8"))

const METODOS = ["GET", "POST", "PUT", "DELETE"]
// Atenção: POST /api/acesso/criar-master é "publico" (sem sessão), mas o servidor só o aceita vindo do loopback
// (o PC dono da Central); o servidor em Rust precisa manter essa restrição.
const ACESSOS = ["publico", "login", "master", "ponte", "interno"]
const EFEITOS = ["le", "grava", "dispara", "externo"]

/**
 * Só arquivos versionados; cópias de conflito do OneDrive (nome-NOMEDOPC.ext) não entram.
 * O app de status (status-app/ e src/status-app/) é outro servidor, fora do escopo da migração: não é varrido.
 */
function arquivosVarridos() {
  const saida = execFileSync("git", ["ls-files", "src", "scripts"], { cwd: RAIZ, encoding: "utf8" })
  return saida.split(/\r?\n/).filter(f => f && !f.startsWith("src/status-app/") && !/-[A-Za-z]+_PC\./.test(f) && /\.(mjs|js|ts|tsx|html)$/.test(f))
}

// caminho /api/... dentro de aspas ou crases; ${...} conta como um pedaço só
const REGEX_CAMINHO = /(?<=["'`])\/api\/(?:[A-Za-z0-9_.%:/-]|\$\{[^}]*\})*/g

/** Os caminhos /api chamados no código, com ${...} trocado por :id. Sem o prefixo vazio ("/api/"). */
export function caminhosChamados() {
  const achados = new Map() // caminho -> primeiro arquivo
  for (const arq of arquivosVarridos()) {
    const texto = fs.readFileSync(path.join(RAIZ, arq), "utf8")
    for (const m of texto.matchAll(REGEX_CAMINHO)) {
      const caminho = m[0].replace(/\$\{[^}]*\}/g, ":id").replace(/[./]+$/, "")
      if (caminho.split("/").length < 3) continue
      if (!achados.has(caminho)) achados.set(caminho, arq)
    }
  }
  return achados
}

/** Pedaço variável: ":id" (vindo do código) ou ":nome" (do inventário). */
const variavel = seg => seg.includes(":")

// ":colecao" só vale para as coleções de verdade (cópia de server/armazem.mjs em listas.mjs); senão a rota genérica
// engoliria qualquer caminho de dois pedaços e o teste nunca acharia rota faltando

/** O caminho chamado casa com o do inventário? Pedaço variável chamado só casa com pedaço variável do inventário. */
export function casa(chamado, inventario) {
  const a = chamado.split("/")
  const b = inventario.split("/")
  if (a.length !== b.length) return false
  return a.every((seg, i) => {
    if (b[i] === ":colecao") return variavel(seg) || COLECOES.includes(seg)
    return variavel(seg) ? variavel(b[i]) : seg === b[i] || variavel(b[i])
  })
}

describe("inventário das rotas", () => {
  it("toda rota chamada pelo front está no inventário", () => {
    const chamados = caminhosChamados()
    expect(chamados.size).toBeGreaterThan(40)
    const faltando = [...chamados].filter(([c]) => !ROTAS.some(r => casa(c, r.caminho))).map(([c, arq]) => `${c} (${arq})`)
    expect(faltando).toEqual([])
  })

  it("todo item tem grupo, método, acesso, efeito e etapa válidos", () => {
    expect(Array.isArray(ROTAS)).toBe(true)
    expect(ROTAS.length).toBeGreaterThan(0)
    for (const r of ROTAS) {
      const quem = `${r.metodo} ${r.caminho}`
      expect(Object.keys(r).sort(), quem).toEqual(["acesso", "caminho", "efeito", "etapa", "grupo", "metodo"])
      expect(typeof r.grupo === "string" && r.grupo.length > 0, `${quem}: grupo`).toBe(true)
      expect(METODOS, `${quem}: metodo`).toContain(r.metodo)
      expect(r.caminho, `${quem}: caminho`).toMatch(/^\/[A-Za-z0-9_\-/:]*$/)
      expect(ACESSOS, `${quem}: acesso`).toContain(r.acesso)
      expect(EFEITOS, `${quem}: efeito`).toContain(r.efeito)
      expect(Number.isInteger(r.etapa) && r.etapa >= 2 && r.etapa <= 10, `${quem}: etapa`).toBe(true)
    }
  })

  it("nenhuma rota repetida", () => {
    const chaves = ROTAS.map(r => `${r.metodo} ${r.caminho}`)
    expect(chaves.filter((c, i) => chaves.indexOf(c) !== i)).toEqual([])
  })
})
