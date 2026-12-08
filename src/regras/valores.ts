// Valor em reais: um lugar só para a tela e o servidor (07/12/2026).
// Antes a leitura existia duas vezes (src/lib/novaCompra.ts e server/zeev-compra.mjs).
// Sem imports: este arquivo roda no Vite e direto no Node (type stripping).

/** "1.500,50", "1500.5", "R$ 2.000" ou número: o valor; null se não for número maior que zero. */
export function lerValorBR(v: string | number | null | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null
  let t = String(v ?? "").replace(/R\$/gi, "").replace(/\s/g, "")
  if (!t) return null
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".")
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "")
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null
  const n = Number(t)
  return n > 0 ? n : null
}
