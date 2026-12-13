// Uso do limite grátis do Groq sem corrida entre ajudantes. O `criarUsoIa` de server/ia-uso.mjs só tem fila dentro
// de um processo, e cada pedido de IA do servidor em Rust é um processo node próprio: dois ao mesmo tempo leriam e
// gravariam dados/integracoes/ia-uso/<PC>.json juntos e perderiam conta. Aqui o `registrar` do usoIa de
// server/ia-padrao.mjs passa a gravar numa pasta temporária deste processo (o mesmo código do Node, num arquivo que
// começa do zero), e a resposta leva o que ficou lá: { pc, registro }. O Rust soma no arquivo de verdade sob trava.
// A pasta vem do Rust (CENTRAL_IA_USO_DIR): se o ajudante morrer no prazo, o Rust lê o que ficou nela e a apaga.

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { anexarUso } from "./comum.mjs"

/** Chame depois de pôr o CENTRAL_DADOS e antes de perguntar à IA. */
export async function desviarUso() {
  const { usoIa } = await import("../../server/ia-padrao.mjs")
  const { criarUsoIa } = await import("../../server/ia-uso.mjs")
  const doRust = process.env.CENTRAL_IA_USO_DIR
  const dir = doRust || (await fs.mkdtemp(path.join(os.tmpdir(), "central-ia-uso-")))
  const pc = os.hostname()
  const desvio = criarUsoIa({ dir, pc })
  usoIa.registrar = r => desvio.registrar(r)
  anexarUso(async () => {
    try {
      return { pc, registro: JSON.parse(await fs.readFile(path.join(dir, `${pc}.json`), "utf8")) }
    } catch {
      return null // nenhuma resposta do Groq: nada a contar
    } finally {
      if (!doRust) await fs.rm(dir, { recursive: true, force: true }) // a do Rust ele mesmo apaga
    }
  })
}
