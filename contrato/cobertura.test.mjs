// Cobertura: toda rota de rotas.json tem ao menos um caso em contrato/casos/ ({ rota: "METODO /caminho" } declarado num caso).
import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { COLECOES } from "./listas.mjs"

const PASTA_CASOS = path.join(import.meta.dirname, "casos")
const ROTAS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "rotas.json"), "utf8"))
// Só vale a rota declarada de um caso: o objeto literal { rota: "METODO /caminho" } passado a caso()/casoComTipo()
// (direto ou guardado numa constante). Comentários são tirados antes, para uma citação solta não contar.
const DECLARACAO = /\{\s*rota:\s*"([A-Z]+ [^"]+)"\s*\}/g
const semComentarios = fonte => fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")

function rotasCobertas() {
  const cobertas = new Set()
  const arquivos = fs.existsSync(PASTA_CASOS) ? fs.readdirSync(PASTA_CASOS).filter(n => n.endsWith(".test.mjs")) : []
  for (const nome of arquivos) {
    const fonte = semComentarios(fs.readFileSync(path.join(PASTA_CASOS, nome), "utf8"))
    for (const m of fonte.matchAll(DECLARACAO)) cobertas.add(m[1])
  }
  return cobertas
}

describe("cobertura das rotas", () => {
  it("toda rota de rotas.json tem ao menos um caso", () => {
    const cobertas = rotasCobertas()
    const faltando = ROTAS.filter(r => !cobertas.has(`${r.metodo} ${r.caminho}`))
    const porEtapa = new Map()
    for (const r of faltando) {
      if (!porEtapa.has(r.etapa)) porEtapa.set(r.etapa, [])
      porEtapa.get(r.etapa).push(`${r.metodo} ${r.caminho} (${r.grupo})`)
    }
    const texto = [...porEtapa.keys()].sort((a, b) => a - b)
      .map(e => `etapa ${e} (${porEtapa.get(e).length}):\n  ${porEtapa.get(e).join("\n  ")}`).join("\n")
    expect(faltando.length, `rotas sem caso: ${faltando.length} de ${ROTAS.length}\n${texto}`).toBe(0)
  })

  it("nenhum caso planta registro de coleção direto no disco (o Rust guarda as coleções no banco)", () => {
    const colecoes = COLECOES.join("|")
    // plantar("projetos/x.json") ou path.join(central.dados, "apps", ...): os dois jeitos de gravar na pasta de uma coleção
    const plantio = new RegExp(`plantar\\(\\s*["'\`](?:${colecoes})/|central\\.dados\\s*,\\s*["'](?:${colecoes})["']`)
    const arquivos = fs.readdirSync(PASTA_CASOS).filter(n => n.endsWith(".test.mjs"))
    const achados = arquivos.flatMap(nome => semComentarios(fs.readFileSync(path.join(PASTA_CASOS, nome), "utf8")).split("\n").filter(l => plantio.test(l)).map(l => `${nome}: ${l.trim()}`))
    expect(achados).toEqual([])
  })

  it("todo caso declara uma rota que existe em rotas.json", () => {
    const existentes = new Set(ROTAS.map(r => `${r.metodo} ${r.caminho}`))
    const sobrando = [...rotasCobertas()].filter(r => !existentes.has(r))
    expect(sobrando, `casos com rota desconhecida: ${sobrando.join(", ")}`).toEqual([])
  })
})
