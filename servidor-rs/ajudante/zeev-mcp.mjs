// O preencher.mjs do MCP do Zeev (ZEEV_MCP_DIR ou mcps.zeev da configuração), guardando a etapa da resposta. Sem o
// arquivo, a mensagem fixa (14/12/2026: a validação passou a rodar na nuvem, que lê o MCP do volume; o "Cannot find
// module" do Node trazia o caminho da pasta).
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { obterConfig } from "../../server/config.mjs"

export const SEM_MCP_ZEEV = "O código do MCP do Zeev não está nesta Central: falta o preencher.mjs na pasta do MCP (ZEEV_MCP_DIR)"

/** importarMcp para criarZeevCompra e criarZeevVisita; aoResponder(etapa) recebe a etapa de cada resposta. */
export function importarMcpZeev(aoResponder) {
  return async () => {
    const arq = path.join(process.env.ZEEV_MCP_DIR ?? obterConfig().mcps.zeev, "preencher.mjs")
    if (!fs.existsSync(arq)) throw new Error(SEM_MCP_ZEEV)
    const mcp = await import(pathToFileURL(arq).href)
    return { prepararOuPreencher: async args => { const r = await mcp.prepararOuPreencher(args); aoResponder(r?.etapa); return r } }
  }
}
