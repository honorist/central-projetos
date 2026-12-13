// Checagem inversa: toda rota que o servidor sob teste atende (lida do código) está em rotas.json.
// Roda contra o servidor de CENTRAL_SERVIDOR (node lê server/, rust lê servidor-rs/src); não sobe servidor.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { faltandoEm, rotasDoArquivoRust, rotasDoNode, rotasDoRoteadorNode, rotasDoRust } from "./inverso.mjs"

const ROTAS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "rotas.json"), "utf8"))
const SERVIDOR = process.env.CENTRAL_SERVIDOR ?? "node"
const rota = (metodo, caminho) => ({ grupo: "x", metodo, caminho, acesso: "login", efeito: "le", etapa: 2 })

describe("checagem inversa: leitura do Node", () => {
  const fonte = `
    export function criar() {
      return async function rotas(req, res, url, { a, b, c }) {
        if (a !== "coisas") return false
        const m = req.method
        if (!b && m === "GET") { responder(res, 200, []); return true }
        if ((b === "um" || b === "dois") && m === "POST") { return true }
        if (b && c === "foto") {
          const nome = url.pathname.split("/").map(decodeURIComponent)[5]
          if (m === "DELETE" && nome) { return true }
        }
        if (b === "nova" && m === "PUT") { return true }
      }
    }`
  const inventario = [rota("GET", "/api/coisas"), rota("POST", "/api/coisas/um"), rota("POST", "/api/coisas/dois"), rota("DELETE", "/api/coisas/:id/foto/:nome")]

  it("acha a rota que falta e aceita as que estão no inventário", () => {
    expect(faltandoEm(inventario, rotasDoRoteadorNode(fonte))).toEqual(["PUT /api/coisas/nova"])
  })
  it("cada texto de um `||` é uma rota, e o pedaço tirado do caminho numa variável conta", () => {
    const sem = inventario.filter(r => r.caminho !== "/api/coisas/dois" && r.metodo !== "DELETE")
    expect(faltandoEm([...sem, rota("PUT", "/api/coisas/nova")], rotasDoRoteadorNode(fonte))).toEqual(["DELETE /api/coisas/:param/foto/:param", "POST /api/coisas/dois", "QUALQUER /api/coisas/:param/foto"])
  })
  it("rota da coleção genérica só vale para as coleções de verdade", () => {
    const outra = `async function r(req, res, _url, { a, b }) { if (a === "naocolecao" && b && req.method === "GET") return 1 }`
    expect(faltandoEm([rota("GET", "/api/:colecao/:id")], rotasDoRoteadorNode(outra))).toEqual(["GET /api/naocolecao/:param"])
  })
})

describe("checagem inversa: leitura do Rust", () => {
  const fonte = `
    pub fn rotas() -> Router<Estado> {
        let mut r = Router::new()
            .route("/api/coisas", get(listar).post(criar))
            .route("/api/coisas/{id}", put(alterar));
        for caminho in ["/api/outra", "/api/outra/", "/api/outra/{*resto}"] {
            r = r.route(caminho, any(atender));
        }
        r
    }`
  it("acha o caminho e o método registrados que faltam", () => {
    expect(faltandoEm([rota("GET", "/api/coisas"), rota("PUT", "/api/coisas/:id")], rotasDoArquivoRust(fonte))).toEqual(["POST /api/coisas", "QUALQUER /api/outra/..."])
    expect(faltandoEm([rota("GET", "/api/coisas"), rota("POST", "/api/coisas"), rota("PUT", "/api/coisas/:id"), rota("GET", "/api/outra/:x")], rotasDoArquivoRust(fonte))).toEqual([])
  })
})

describe("checagem inversa: Rust com assinatura genérica e arquivo não lido", () => {
  const generica = `
    pub fn rotas<S>() -> Router<S>
    where
        S: Clone + Send + Sync + 'static,
    {
        Router::new().route("/api/generica", any(atender))
    }`
  it("lê rotas<S>() -> Router<S> com where", () => {
    expect(faltandoEm([], rotasDoArquivoRust(generica))).toEqual(["QUALQUER /api/generica/..."])
  })
  it("falha alto quando um .rs registra rota e a leitura não rende candidata", () => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "inverso-"))
    try {
      fs.mkdirSync(path.join(raiz, "servidor-rs", "src"), { recursive: true })
      fs.writeFileSync(path.join(raiz, "servidor-rs", "src", "outra.rs"), `pub fn montar() -> Router { Router::new().route("/api/x", get(y)) }\n`)
      expect(() => rotasDoRust(raiz)).toThrow(/outra\.rs registra rotas/)
      // a rota só do módulo de teste (o último do arquivo) não conta
      fs.writeFileSync(path.join(raiz, "servidor-rs", "src", "outra.rs"), `fn x() {}\n#[cfg(test)]\nmod testes { fn t() { Router::new().route("/api/x", get(y)); } }\n`)
      expect(rotasDoRust(raiz)).toEqual([])
    } finally { fs.rmSync(raiz, { recursive: true, force: true }) }
  })
})

describe("checagem inversa", () => {
  it(`toda rota que o servidor ${SERVIDOR} atende está em rotas.json`, () => {
    const candidatas = SERVIDOR === "rust" ? rotasDoRust() : rotasDoNode()
    // a leitura precisa achar o servidor inteiro: um código reescrito que ela não entende daria lista vazia
    // piso perto do real (Rust: 132 candidatas em 12/12/2026; Node: 264)
    expect(candidatas.length).toBeGreaterThan(SERVIDOR === "rust" ? 118 : 200)
    expect(faltandoEm(ROTAS, candidatas)).toEqual([])
  })
})
