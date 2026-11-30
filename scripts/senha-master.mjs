// Redefine a senha do master pelo terminal (esqueceu a senha ou foi bloqueado).
// Pergunta a senha nova duas vezes, sem mostrar o que é digitado, e encerra as sessões antigas.
// Roda no PC que guarda o segredo local (o mesmo do servidor da Central).
//
// Uso: node scripts/senha-master.mjs

import path from "node:path"
import readline from "node:readline"
import { Writable } from "node:stream"
import { fileURLToPath } from "node:url"
import { criarAcesso, segredosLocais } from "../server/acesso.mjs"

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const DADOS = process.env.CENTRAL_DADOS ?? path.join(RAIZ, "dados")

/** Lógica da troca, sem terminal. Devolve { ok, mensagem }; nunca traz a senha na mensagem. */
export function trocarSenhaMaster({ dados = DADOS, segredo, senha, repetir }) {
  try {
    const acesso = criarAcesso({ dados, segredo })
    if (!acesso.estado().temMaster) return { ok: false, mensagem: "Ainda não existe master: crie pela tela de login da Central." }
    if (senha !== repetir) return { ok: false, mensagem: "As duas senhas não são iguais" }
    acesso.redefinirMaster(senha)
    return { ok: true, mensagem: "Senha do master trocada. As sessões antigas foram encerradas." }
  } catch (e) {
    return { ok: false, mensagem: e.message }
  }
}

/** Pergunta sem ecoar: a pergunta aparece, o que é digitado não. */
function perguntarOculto(pergunta) {
  return new Promise(resolve => {
    let mudo = false
    const saida = new Writable({
      write(trecho, _enc, ok) {
        if (!mudo) process.stdout.write(trecho)
        ok()
      },
    })
    const rl = readline.createInterface({ input: process.stdin, output: saida, terminal: true })
    let respondida = false
    rl.on("close", () => {
      if (respondida) return
      process.stdout.write("\nCancelado.\n")
      process.exit(1)
    })
    rl.question(pergunta, resposta => {
      respondida = true
      rl.close()
      process.stdout.write("\n")
      resolve(resposta)
    })
    mudo = true
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let segredo
  try {
    segredo = segredosLocais().segredo
    // checa o master antes de pedir a senha, para não perguntar à toa
    if (!criarAcesso({ dados: DADOS, segredo }).estado().temMaster) {
      console.log("Ainda não existe master: crie pela tela de login da Central.")
      process.exit(1)
    }
  } catch (e) {
    console.log(e.message)
    process.exit(1)
  }
  const senha = await perguntarOculto("Senha nova do master: ")
  const repetir = await perguntarOculto("Repetir a senha: ")
  const r = trocarSenhaMaster({ dados: DADOS, segredo, senha, repetir })
  console.log(r.mensagem)
  process.exit(r.ok ? 0 : 1)
}
