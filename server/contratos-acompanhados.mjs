// Contratos que a aba Contratos (Financeiro) mostra, escolhidos na tela.
// Formato: [{ contrato, valor?, fornecedorCodigo?, fornecedor? }]. "valor" corrige o valor do
// contrato (sem ele vale o limite da OS mais recente do Zeev); fornecedorCodigo só é preciso
// para contrato que não está em nenhuma OS do Zeev (a coleta do SAP lê a ME2N desse fornecedor).
// Arquivo ausente = mostra todos os contratos que a coleta trouxe.

import fs from "node:fs"
import fsp from "node:fs/promises"

/** Sem repetidos e sem linhas vazias; números só com dígitos. */
export function normalizarContratos(lista) {
  if (!Array.isArray(lista)) throw new Error("A lista de contratos precisa ser uma lista")
  const vistos = new Set()
  return lista
    .map(c => {
      const contrato = String(c?.contrato ?? "").replace(/\D/g, "")
      const valor = Number(c?.valor)
      const fornecedorCodigo = String(c?.fornecedorCodigo ?? "").replace(/\D/g, "")
      const fornecedor = String(c?.fornecedor ?? "").trim()
      return {
        contrato,
        ...(Number.isFinite(valor) && valor > 0 ? { valor } : {}),
        ...(fornecedorCodigo ? { fornecedorCodigo } : {}),
        ...(fornecedor ? { fornecedor } : {}),
      }
    })
    .filter(c => c.contrato && !vistos.has(c.contrato) && vistos.add(c.contrato))
}

/** null quando o arquivo não existe (a tela mostra todos). */
export async function lerContratosArquivo(arq) {
  try { const l = JSON.parse(await fsp.readFile(arq, "utf8")); return Array.isArray(l) ? l : null } catch { return null }
}

/** Mesma leitura, síncrona (coleta do SAP). */
export function lerContratosArquivoSync(arq) {
  try { const l = JSON.parse(fs.readFileSync(arq, "utf8")); return Array.isArray(l) ? normalizarContratos(l) : [] } catch { return [] }
}

/** Grava atômico (escreve .tmp e renomeia). */
export async function gravarContratosArquivo(arq, lista) {
  const limpa = normalizarContratos(lista)
  await fsp.writeFile(`${arq}.tmp`, JSON.stringify(limpa, null, 1), "utf8")
  await fsp.rename(`${arq}.tmp`, arq)
  return limpa
}

/**
 * Contratos que a coleta do SAP lê: os das OS do Zeev mais os escolhidos à mão que não
 * estão no Zeev (precisam do código do fornecedor para a ME2N). Exportado para teste.
 */
export function alvosComEscolhidos(doZeev, escolhidos) {
  const conhecidos = new Set(doZeev.map(c => c.contrato))
  const extras = escolhidos
    .filter(c => c.fornecedorCodigo && !conhecidos.has(c.contrato))
    .map(c => ({ contrato: c.contrato, fornecedorCodigo: c.fornecedorCodigo, fornecedor: c.fornecedor, os: [] }))
  return [...doZeev, ...extras]
}
