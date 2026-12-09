// Marca "o usuário pediu o SAP" (09/12/2026). Quando a nuvem pede "Abrir SAP" no meio de uma coleta, o login
// da coleta é reaproveitado; no fim a coleta fechava esse SAP (às vezes à força) e o usuário perdia a tela.
// A ação sap:abrir grava a hora aqui; o encerrar() da coleta não fecha nada se o pedido veio depois do início dela.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const arquivo = pasta => path.join(pasta, "central-sap-pedido-usuario.txt")

export function marcarSapDoUsuario({ pasta = os.tmpdir(), agora = new Date() } = {}) {
  try { fs.writeFileSync(arquivo(pasta), agora.toISOString()) } catch { /* sem a marca, vale o comportamento antigo */ }
}

/** true se o usuário pediu o SAP depois de `desde` (ISO do início da coleta). */
export function usuarioPediuSapDesde(desde, { pasta = os.tmpdir() } = {}) {
  if (!desde) return false
  try {
    const t = Date.parse(fs.readFileSync(arquivo(pasta), "utf8").trim())
    return Number.isFinite(t) && t >= Date.parse(desde)
  } catch { return false }
}
