// Ajudante do "Preparar no Zeev" de um pedido de visita, no PC: o mesmo criarZeevVisita de server/zeev-visita.mjs
// (que chama o preencher.mjs do MCP do Zeev, abre o Chrome visível e PARA antes do envio). O controle de "acabou
// de abrir" fica no Rust, que vive entre um pedido e outro; por isso a etapa que o MCP devolveu volta junto.
//   { acao: "validar" | "preencher", form } -> { resultado, etapa }

import path from "node:path"
import { pathToFileURL } from "node:url"
import { obterConfig } from "../../server/config.mjs"
import { criarZeevVisita } from "../../server/zeev-visita.mjs"
import { atender } from "./comum.mjs"

let etapa
// o mesmo endereço do importarPadrao de server/zeev-visita.mjs, guardando a etapa da resposta do MCP
const importarMcp = async () => {
  const mcp = await import(pathToFileURL(path.join(process.env.ZEEV_MCP_DIR ?? obterConfig().mcps.zeev, "preencher.mjs")).href)
  return { prepararOuPreencher: async args => { const r = await mcp.prepararOuPreencher(args); etapa = r?.etapa; return r } }
}

await atender(async ({ acao, form }) => {
  const zeev = criarZeevVisita({ importarMcp })
  if (acao !== "validar" && acao !== "preencher") throw new Error(`ação desconhecida: ${acao}`)
  const resultado = await zeev[acao](form)
  return { resultado, etapa: etapa ?? null }
})
