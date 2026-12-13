#!/usr/bin/env node
// Claude falso dos testes do servidor em Rust, pelo CLAUDE_EXE que server/resposta.mjs já aceita: nunca chama a IA
// de verdade. Anota { args, pedido } em $CLAUDE_FALSO_DIR/pedidos.jsonl; com erro.txt na pasta, escreve o texto
// dele no stderr e sai com 1; com dorme.txt, espera os ms dele; depois escreve resposta.txt no stdout.
import fs from "node:fs"
import path from "node:path"

const dir = process.env.CLAUDE_FALSO_DIR
const ler = nome => {
  try {
    return fs.readFileSync(path.join(dir, nome), "utf8")
  } catch {
    return null
  }
}
const partes = []
for await (const p of process.stdin) partes.push(p)
const pedido = Buffer.concat(partes).toString("utf8")
fs.appendFileSync(path.join(dir, "pedidos.jsonl"), JSON.stringify({ args: process.argv.slice(2), pedido }) + "\n")
const erro = ler("erro.txt")
if (erro !== null) {
  process.stderr.write(erro)
  process.exit(1)
}
const dorme = ler("dorme.txt")
if (dorme !== null) await new Promise(ok => setTimeout(ok, Number(dorme)))
process.stdout.write(ler("resposta.txt") ?? "")
