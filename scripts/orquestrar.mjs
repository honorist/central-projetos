// Orquestrador pela linha de comando (o mesmo do botão "Atualizar tudo" da Central).
// Uso: node scripts/orquestrar.mjs [tudo|web|sap|zeev|greendocs|alocados|engv10|outlook ...]
// Sistemas diferentes rodam ao mesmo tempo; cada um grava o snapshot assim que termina
// e, na rodada "tudo", os alertas de todos vão juntos para o rotina.json.
// Use com o servidor da Central parado ou em outra hora: os dois não sabem um do outro.

import path from "node:path"
import { fileURLToPath } from "node:url"
import { DO_PC_DO_TRABALHO, FONTES, estado, iniciar } from "../server/atualizacao.mjs"

const espera = ms => new Promise(r => setTimeout(r, ms))
const dur = ms => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}min ${String(s % 60).padStart(2, "0")}s` }

async function main(args) {
  const pedidas = args.length && !args.includes("tudo") ? args : ["tudo"]
  // "web" = tudo menos o SAP (PC sem SAP GUI, 29/11/2026)
  const alvo = pedidas[0] === "tudo" ? FONTES : pedidas[0] === "web" ? FONTES.filter(f => !DO_PC_DO_TRABALHO.includes(f)) : pedidas[0] === "sap-rodada" ? DO_PC_DO_TRABALHO : pedidas
  for (const f of pedidas) iniciar(f)
  const inicio = Date.now()
  const antes = {}
  for (;;) {
    await espera(2000)
    const e = estado()
    for (const f of alvo) {
      const x = e[f]
      const linha = x.estado === "rodando" && x.progresso ? `${x.progresso.feito}/${x.progresso.total} ${x.progresso.texto}` : x.estado
      if (antes[f] !== linha) { console.log(`${x.rotulo.padEnd(13)} ${linha}${x.estado === "ok" || x.estado === "erro" ? ` (${dur(Date.parse(x.fim) - Date.parse(x.inicio))})` : ""}`); antes[f] = linha }
    }
    if (alvo.every(f => ["ok", "erro", "pulado", "interrompido"].includes(e[f].estado))) break
  }
  await espera(1500) // dá tempo de gravar o rotina.json
  const e = estado()
  console.log(`\nPronto em ${dur(Date.now() - inicio)}. ${alvo.filter(f => e[f].estado === "ok").length} de ${alvo.length} sistemas ok.`)
  for (const f of alvo) for (const a of e[f].alertas ?? []) console.log(`  alerta ${e[f].rotulo}: ${a}`)
  if (alvo.some(f => e[f].estado === "erro")) {
    for (const f of alvo.filter(f => e[f].estado === "erro")) console.log(`\n--- ${e[f].rotulo} falhou ---\n${e[f].log.slice(-1500)}`)
    process.exitCode = 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
