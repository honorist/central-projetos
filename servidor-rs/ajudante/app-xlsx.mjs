// Ajudante do Excel da APP (servidor-rs/src/rotas/apps.rs): o gerarAppXlsx de server/app-xlsx.mjs roda aqui, no mesmo
// código do Node, sem cópia.
//   { app, formato } -> { arquivo, nome }: o Excel gravado numa pasta temporária nova (o Rust lê e apaga a pasta) e o
//                       nome de download que o Node daria. O arquivo tem nome fixo: o nome de download pode ter "/".

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { atender } from "./comum.mjs"

await atender(async p => {
  const { gerarAppXlsx } = await import("../../server/app-xlsx.mjs")
  const { buffer, nome } = await gerarAppXlsx(p.app, p.formato)
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "central-app-xlsx-"))
  const arquivo = path.join(dir, "app.xlsx")
  await fs.writeFile(arquivo, buffer)
  return { arquivo, nome }
})
