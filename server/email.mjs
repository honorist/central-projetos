// Email completo e anexos para o pop-up da tela Hoje. Lê no Outlook aberto (sem
// marcar como lido). Anexo é salvo numa pasta temporária fora do OneDrive e
// entregue ao navegador para abrir; nada é enviado nem alterado no Outlook.

import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { outlook, rascunhoNovo } from "../scripts/outlook-coletar.mjs"
import { obterConfig } from "./config.mjs"

/** Email de cobrança montado na tela vira rascunho aberto no Outlook (nunca enviado). */
export async function rascunhoCobranca({ para, cc, assunto, html, anexos }) {
  if (!assunto || !html) throw new Error("Assunto e corpo são obrigatórios.")
  const r = await rascunhoNovo({ para, cc, assunto, html, anexos: anexosPermitidos(anexos) })
  return { id: r.id, para: r.para, assunto: r.assunto, enviado: r.enviado }
}

/** Pasta dos reports mensais (a mesma dos que eram feitos à mão; empresa.pastaReports, a partir da pasta do usuário); o PPTX gerado fica aqui. */
export const PASTA_REPORTS = process.env.CENTRAL_REPORTS_DIR ?? path.join(os.homedir(), obterConfig().empresa.pastaReports)

/** Só anexa o que a Central gerou (PPTX dos reports): um caminho qualquer vindo da tela não entra. Exportado para teste. */
export function anexosPermitidos(anexos, raiz = PASTA_REPORTS) {
  if (!anexos?.length) return undefined
  const base = path.resolve(raiz) + path.sep
  return anexos.map(a => {
    const p = path.resolve(String(a))
    if (!p.toLowerCase().startsWith(base.toLowerCase()) || !/\.pptx$/i.test(p)) throw new Error(`Anexo fora da pasta dos reports: ${path.basename(p)}`)
    if (!fs.existsSync(p)) throw new Error(`Anexo não encontrado: ${path.basename(p)}`)
    return p
  })
}

const PASTA = path.join(os.tmpdir(), "central-anexos")

// imagens pequenas coladas na assinatura (image001.png...) não são anexos de verdade
const ehAssinatura = a => /^image\d+\.(png|jpe?g|gif|bmp)$/i.test(a.nome) && (a.bytes ?? 0) < 60000

export async function lerEmail(id) {
  const r = await outlook({ acao: "ler", id })
  const anexos = (r.lista_anexos ?? []).filter(a => !ehAssinatura(a))
  return { ...r, lista_anexos: anexos, assinaturas: (r.lista_anexos ?? []).length - anexos.length }
}

const TIPOS = {
  ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".txt": "text/plain; charset=utf-8", ".htm": "text/html; charset=utf-8", ".html": "text/html; charset=utf-8",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".zip": "application/zip", ".msg": "application/vnd.ms-outlook",
}
const ABRE_NO_NAVEGADOR = new Set([".pdf", ".png", ".jpg", ".jpeg", ".gif", ".txt"])

/** Salva o anexo `nome` do email numa pasta temporária e devolve o caminho e o tipo. */
export async function anexo(id, nome) {
  const dir = path.join(PASTA, crypto.createHash("sha1").update(id).digest("hex").slice(0, 16))
  const arquivo = path.join(dir, path.basename(nome))
  if (!fs.existsSync(arquivo)) {
    fs.mkdirSync(dir, { recursive: true })
    await outlook({ acao: "salvar_anexos", id, destino: dir, nome })
    if (!fs.existsSync(arquivo)) throw new Error("Anexo não encontrado no email.")
  }
  const ext = path.extname(arquivo).toLowerCase()
  return { arquivo, tipo: TIPOS[ext] ?? "application/octet-stream", inline: ABRE_NO_NAVEGADOR.has(ext) }
}
