// Coletor falso dos testes do orquestrador (servidor-rs/src/coleta): o teste copia este arquivo com o nome de cada
// coletor e passo de scripts/. Nunca toca sistema nenhum.
// COLETOR_FALSO: ok (grava a saída e sai 0), falhar (alerta de rede, sai 1), login (falha de login, sai 1), travar
// (abre um neto num grupo próprio, ignora o SIGTERM e não sai), neto (abre um neto que segura a saída e sai 0).
// COLETOR_SAIDA: texto escrito antes de tudo. COLETOR_ESPERA: arquivo que precisa existir antes de terminar.
// Cada execução anota { script, pid, args, modo } em execucoes.jsonl, ao lado do arquivo.

import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const modo = process.env.COLETOR_FALSO ?? "ok"
const script = path.basename(process.argv[1])
fs.appendFileSync(path.join(import.meta.dirname, "execucoes.jsonl"), JSON.stringify({ script, pid: process.pid, args: process.argv.slice(2), modo }) + "\n")
if (process.env.COLETOR_SAIDA) process.stdout.write(process.env.COLETOR_SAIDA)
const dorme = ["-e", "setTimeout(() => {}, 60000)"]

async function esperar() {
  const arq = process.env.COLETOR_ESPERA
  while (arq && !fs.existsSync(arq)) await new Promise(ok => setTimeout(ok, 20))
}

if (modo === "ok") {
  await esperar()
  if (process.argv[2] && /-direto\.json$/.test(process.argv[2])) fs.writeFileSync(process.argv[2], "{}")
  process.exit(0)
} else if (modo === "falhar") {
  await esperar()
  console.log("ALERTA: rede caiu")
  process.exit(1)
} else if (modo === "login") {
  console.log("Falhou: sem login no sistema")
  process.exit(1)
} else if (modo === "travar") {
  const n = spawn(process.execPath, dorme, { stdio: "ignore", detached: true })
  process.on("SIGTERM", () => {})
  console.log(`NETO ${n.pid}`)
  setInterval(() => {}, 1000)
} else if (modo === "neto") {
  const n = spawn(process.execPath, dorme, { stdio: ["ignore", "inherit", "inherit"] })
  console.log(`NETO ${n.pid}`)
  process.exit(0)
}
