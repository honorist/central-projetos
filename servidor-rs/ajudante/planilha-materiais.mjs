// Ajudante das planilhas do técnico de materiais: o servidor em Rust não lê nem escreve .xlsx, então pede aqui
// ao mesmo código do Node (server/materiais.mjs, sem cópia). Só lê a pasta de dados; quem grava é o Rust.
//   { acao: "modelos", dados }                                  -> as abas e colunas de cada modelo (ou null)
//   { acao: "validarModelo", tipo, base64 }                     -> { base64 } do arquivo que o Node gravaria
//   { acao: "planilha", dados, tipo, projeto, itens, hoje }     -> { nome, base64 } da planilha do pedido

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { criarMateriais } from "../../server/materiais.mjs"
import { atender } from "./comum.mjs"

/** gravarModelo do Node numa pasta de rascunho: as mesmas conferências e mensagens; o arquivo volta ao Rust. */
async function validarModelo({ tipo, base64 }) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "central-modelo-"))
  try {
    await criarMateriais({ dados: tmp }).gravarModelo(tipo, base64)
    const buf = await fs.readFile(path.join(tmp, "materiais", "modelos", `${tipo}.xlsx`))
    return { base64: buf.toString("base64") }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
}

await atender(async p => {
  if (p.acao === "modelos") return criarMateriais({ dados: p.dados }).modelos()
  if (p.acao === "validarModelo") return validarModelo(p)
  if (p.acao === "planilha") {
    const { nome, buffer } = await criarMateriais({ dados: p.dados }).gerarPlanilha({ tipo: p.tipo, projeto: p.projeto, itens: p.itens, hoje: p.hoje })
    return { nome, base64: buffer.toString("base64") }
  }
  throw new Error(`ação desconhecida: ${p.acao}`)
})
