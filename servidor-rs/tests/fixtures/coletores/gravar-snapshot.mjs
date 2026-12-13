// gravar-snapshot falso dos testes do orquestrador: anota os argumentos em chamadas.jsonl, ao lado do arquivo (e o
// conteúdo do arquivo da rotina, que o orquestrador regrava a cada fim de rodada). Nunca grava snapshot.

import fs from "node:fs"
import path from "node:path"

const args = process.argv.slice(2)
const r = { args, pid: process.pid }
if (args[0] === "rotina") r.rotina = JSON.parse(fs.readFileSync(args[1], "utf8"))
fs.appendFileSync(path.join(import.meta.dirname, "chamadas.jsonl"), JSON.stringify(r) + "\n")
