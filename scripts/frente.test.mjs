import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { choques, conferirNota, proximaVersao } from "./frente.mjs"

describe("orquestrador das frentes", () => {
  it("recurso sobe o número do meio, correção sobe o último", () => {
    expect(proximaVersao("0.11.0", "recurso")).toBe("0.12.0")
    expect(proximaVersao("0.11.3", "correcao")).toBe("0.11.4")
  })
  it("nota da frente: tipo, título, 1 a 6 itens, sem travessão", () => {
    expect(conferirNota({ tipo: "correcao", titulo: "T", itens: ["a"] })).toEqual([])
    expect(conferirNota({ tipo: "x", titulo: "", itens: [] })).toHaveLength(3)
    expect(conferirNota({ tipo: "recurso", titulo: "T", itens: ["a — b"] })[0]).toMatch(/travessão/)
    expect(conferirNota(null)[0]).toMatch(/objeto/)
  })
  it("aponta o arquivo que mais de uma frente está mexendo", () => {
    expect(choques({ a: ["x.ts", "y.ts"], b: ["y.ts"], c: ["z.ts"] })).toEqual({ "y.ts": ["a", "b"] })
  })
})

describe("publicar espera a coleta do PC terminar (07/12/2026)", () => {
  it("acha coletores e o gravar-snapshot na linha de comando dos node", async () => {
    const { coletasRodando } = await import("./frente.mjs")
    expect(coletasRodando([
      String.raw`node.exe app\scripts\sap-coletar.mjs tmp\sap.json --so rcs`,
      "node scripts/gravar-snapshot.mjs sap /tmp/x.json",
      "node server/server.mjs", "node scripts/frente.mjs publicar x", "", undefined,
    ])).toEqual(["sap-coletar", "gravar-snapshot"])
    expect(coletasRodando(["node server/server.mjs"])).toEqual([])
  })
})

describe("deploy pela pasta do git archive (etapa 9)", () => {
  const criados = []
  afterEach(() => { vi.unstubAllEnvs(); for (const p of criados.splice(0)) fs.rmSync(p, { recursive: true, force: true }) })

  /** Repositório de teste: main com dois arquivos, dados e config de verdade soltos (fora do git). */
  function repo() {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "frente-deploy-"))
    criados.push(raiz)
    const g = (...a) => execFileSync("git", a, { cwd: raiz, stdio: "ignore" })
    g("init", "-q", "-b", "main")
    g("config", "user.email", "teste@exemplo.com")
    g("config", "user.name", "Teste")
    g("config", "commit.gpgsign", "false")
    const gravar = (rel, txt) => { fs.mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true }); fs.writeFileSync(path.join(raiz, rel), txt) }
    gravar(".gitignore", "dados/\nconfig/central.json\ndist-fel/\n")
    gravar("package.json", "{}\n")
    gravar("servidor-rs/ferramentas/subir.sh", "#!/usr/bin/env bash\necho oi\n")
    g("add", "-A")
    g("commit", "-q", "--no-verify", "-m", "base")
    gravar("package.json", '{"mexido":true}\n') // mudança fora do commit não vai
    gravar("dados/projetos/p1.json", "{}")
    gravar("config/central.json", "{}")
    return raiz
  }
  const arquivos = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile()).map(e => path.relative(dir, path.join(e.parentPath, e.name)).replace(/\\/g, "/")).sort()

  it("leva o main do git, sem dados nem config, e o dist-fel sem as cópias de conflito do OneDrive", async () => {
    const { pastaDeDeploy } = await import("./frente.mjs")
    vi.stubEnv("CENTRAL_PCS_ONEDRIVE", "PCX")
    const raiz = repo()
    fs.mkdirSync(path.join(raiz, "dist-fel", "assets"), { recursive: true })
    fs.writeFileSync(path.join(raiz, "dist-fel", "index.html"), "<html></html>")
    fs.writeFileSync(path.join(raiz, "dist-fel", "index-PCX.html"), "<html>conflito</html>")
    fs.writeFileSync(path.join(raiz, "dist-fel", "assets", "app-Ab12Cd.js"), "1")
    const pasta = pastaDeDeploy(raiz)
    criados.push(pasta)
    expect(path.resolve(pasta).startsWith(path.resolve(raiz))).toBe(false)
    expect(arquivos(pasta)).toEqual([".gitignore", "dist-fel/assets/app-Ab12Cd.js", "dist-fel/index.html", "package.json", "servidor-rs/ferramentas/subir.sh"])
    expect(fs.readFileSync(path.join(pasta, "package.json"), "utf8")).toBe("{}\n")
    expect(fs.readFileSync(path.join(pasta, "servidor-rs/ferramentas/subir.sh"), "utf8")).not.toMatch(/\r/)
  })

  it("sem dist-fel na pasta principal, sobe só o main", async () => {
    const { pastaDeDeploy } = await import("./frente.mjs")
    const raiz = repo()
    const pasta = pastaDeDeploy(raiz)
    criados.push(pasta)
    expect(arquivos(pasta)).toEqual([".gitignore", "package.json", "servidor-rs/ferramentas/subir.sh"])
  })

  it("railway up sobe a pasta como raiz (o .railwayignore do main já libera o dist-fel)", async () => {
    const { argsDoDeploy } = await import("./frente.mjs")
    expect(argsDoDeploy("/tmp/central-deploy-x")).toEqual(["up", "/tmp/central-deploy-x", "--path-as-root", "--ci"])
  })

  it("cópia de conflito é só nome-<PC>[-n].ext de um PC conhecido; pares legítimos e assets com hash ficam", async () => {
    const { pastaDeDeploy } = await import("./frente.mjs")
    vi.stubEnv("CENTRAL_PCS_ONEDRIVE", " PCX , OUTRO_PC ")
    const raiz = repo()
    const fel = (rel, txt = "1") => { fs.mkdirSync(path.dirname(path.join(raiz, "dist-fel", rel)), { recursive: true }); fs.writeFileSync(path.join(raiz, "dist-fel", rel), txt) }
    fel("logo.png"); fel("logo-escuro.png"); fel("icons.svg"); fel("icons-mono.svg")
    fel("index.html"); fel("index-PCX.html"); fel("index-PCX-2.html")
    fel("sozinho-OUTRO_PC.json") // sem o original ao lado: sai do mesmo jeito
    fel(`mapa-${os.hostname()}.json`) // o nome deste PC entra sem estar na variável
    fel("assets/index-DhCk_mBv.js"); fel("assets/CartesianChart-Crd-5nA1.js"); fel("assets/index.js")
    const avisos = []
    const log = vi.spyOn(console, "log").mockImplementation(m => avisos.push(String(m)))
    const pasta = pastaDeDeploy(raiz)
    log.mockRestore()
    criados.push(pasta)
    expect(arquivos(path.join(pasta, "dist-fel"))).toEqual([
      "assets/CartesianChart-Crd-5nA1.js", "assets/index-DhCk_mBv.js", "assets/index.js",
      "icons-mono.svg", "icons.svg", "index.html", "logo-escuro.png", "logo.png",
    ])
    for (const pulado of ["index-PCX.html", "index-PCX-2.html", "sozinho-OUTRO_PC.json", `mapa-${os.hostname()}.json`])
      expect(avisos.some(a => a.includes(pulado))).toBe(true)
  })
})
