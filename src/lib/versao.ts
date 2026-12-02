// Versão da Central (02/12/2026): o número do package.json, que sobe a cada atualização (1.0, 1.1, 1.2...).
// Aparece ao lado do nome no topo, para saber qual versão está rodando no PC e na nuvem.

/** "1.4.0" vira "v1.4"; o terceiro número só aparece quando não é zero ("1.4.2" vira "v1.4.2"). */
export function rotuloVersao(v: string | undefined): string {
  const partes = String(v ?? "").trim().split(".").filter(Boolean)
  if (!partes.length) return ""
  const [maior, menor = "0", patch] = partes
  return `v${maior}.${menor}${patch && patch !== "0" ? `.${patch}` : ""}`
}

/** A versão desta compilação ("" nos testes, onde o vite não define nada). */
export const VERSAO = rotuloVersao(typeof __VERSAO__ === "string" ? __VERSAO__ : "")
