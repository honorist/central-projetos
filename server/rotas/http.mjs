// Utilitários HTTP compartilhados entre server.mjs e os roteadores em server/rotas/.

import fs from "node:fs/promises"
import path from "node:path"

export const TIPOS = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  // anexos da Gestão FEL (/fel-anexos/) e das APPs
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}

export function responder(res, codigo, corpo) {
  // cabeçalho já enviado (falha no meio de um download): não dá mais para responder; só encerra
  if (res.headersSent) { res.destroy(); return }
  res.writeHead(codigo, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" })
  res.end(codigo === 204 ? undefined : JSON.stringify(corpo))
}

/** Arquivo para download: lê ANTES de enviar o cabeçalho, para uma falha de leitura ainda virar resposta de erro. */
export async function enviarArquivo(res, arquivo, tipo, { inline = false, extra = {} } = {}) {
  const conteudo = await fs.readFile(arquivo)
  res.writeHead(200, {
    "Content-Type": tipo,
    "Cache-Control": "no-store",
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(path.basename(arquivo))}`,
    ...extra,
  })
  res.end(conteudo)
}

/** Erro do pedido com o status HTTP que deve voltar (ex.: 413 corpo grande demais). */
export class ErroPedido extends Error {
  constructor(status, mensagem) {
    super(mensagem)
    this.name = "ErroPedido"
    this.status = status
  }
}

/**
 * Corpo JSON do pedido. `limite` (bytes, opcional): passou dele, lança ErroPedido 413 na hora e o resto do
 * corpo é lido e descartado (não dá para destruir o pedido sem derrubar a conexão antes da resposta).
 */
export function lerCorpo(req, { limite } = {}) {
  return new Promise((ok, falha) => {
    const partes = []
    let tamanho = 0
    let estourou = false
    req.on("data", p => {
      if (estourou) return
      tamanho += p.length
      if (limite !== undefined && tamanho > limite) {
        estourou = true
        partes.length = 0
        falha(new ErroPedido(413, "Pedido grande demais"))
        return
      }
      partes.push(p)
    })
    req.on("error", falha)
    req.on("end", () => {
      if (estourou) return
      try {
        const texto = Buffer.concat(partes).toString("utf8")
        ok(texto ? JSON.parse(texto) : {})
      } catch (e) {
        falha(e)
      }
    })
  })
}
