// Ajudante do GreenDocs (servidor-rs/src/rotas/greendocs.rs), no PC: o módulo de scripts/greendocs-projetos.mjs logado
// com a senha do cofre, como o entrarGreendocs de server/server.mjs (tenta; se falhar, entra de novo e tenta outra vez).
//   { acao: "termo", texto }    -> documentosPorNumero(texto)
//   { acao: "arquivo", docId }  -> { arquivo, tipo, nome }: o arquivo do documento gravado numa pasta temporária nova
//                                  (o Rust lê e apaga a pasta), o tipo que o GreenDocs mandou e o nome de download.
// Abre o cofre: o stderr não leva nada de quem importamos (um aviso poderia citar um valor).

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { atender } from "./comum.mjs"

console.error = console.warn = () => {}

/** O entrarGreendocs de server/server.mjs: login uma vez; novo=true força login de novo. */
async function entrar(novo = false) {
  const gd = await import("../../scripts/greendocs-projetos.mjs")
  const { criarCofre } = await import("../../server/cofre.mjs")
  const env = await criarCofre().ambiente("greendocs")
  const cred = env.GD_EMAIL ? { email: env.GD_EMAIL, senha: env.GD_PASSWORD } : undefined
  if (novo || !gd.logado()) await gd.login(1, cred)
  return gd
}

/** A rota do Node: tenta com a sessão que houver; se falhar, entra de novo e tenta outra vez. */
async function comRelogin(fazer) {
  try {
    return await fazer(await entrar())
  } catch {
    return fazer(await entrar(true))
  }
}

await atender(async p => {
  switch (p.acao) {
    case "termo":
      return comRelogin(gd => gd.documentosPorNumero(p.texto))
    case "arquivo": {
      const { nome, tipo, corpo } = await comRelogin(gd => gd.baixarArquivo(Number(p.docId)))
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), "central-greendocs-"))
      const arquivo = path.join(dir, "arquivo")
      await fs.writeFile(arquivo, corpo)
      return { arquivo, tipo, nome }
    }
    default:
      throw new Error(`ação desconhecida: ${p.acao}`)
  }
})
