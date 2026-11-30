// Fotos do report mensal de cada projeto: dados/reports-fotos/<reportId>/<nome>. A tela manda a
// foto em base64 dentro de um JSON (toda escrita na Central é JSON com o cabeçalho X-Central).
// Só jpg/png, até 8 MB, nome limpo (sem pasta no meio).

import fs from "node:fs/promises"
import path from "node:path"

const LIMITE = 8 * 1024 * 1024
const RE_ID = /^r_[a-z0-9]+$/
const TIPO = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" }

/** Nome seguro e único na pasta: só letras, números, - e _ ; extensão jpg/png. Exportado para teste. */
export function nomeFoto(original, existentes = []) {
  const ext = path.extname(String(original ?? "")).toLowerCase()
  if (!TIPO[ext]) throw new Error("A foto precisa ser JPG ou PNG")
  const base = path.basename(String(original), path.extname(String(original))).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w-]+/g, "_").slice(0, 60) || "foto"
  let nome = `${base}${ext === ".jpeg" ? ".jpg" : ext}`, i = 2
  while (existentes.includes(nome)) nome = `${base}_${i++}${ext === ".jpeg" ? ".jpg" : ext}`
  return nome
}

export function criarFotos(raizDados) {
  const pasta = reportId => {
    if (!RE_ID.test(String(reportId))) throw new Error("Report inválido")
    return path.join(raizDados, "reports-fotos", reportId)
  }
  /** caminho da foto no disco (ou null se o nome não for de foto) */
  const caminho = (reportId, nome) => {
    if (!TIPO[path.extname(String(nome)).toLowerCase()] || path.basename(String(nome)) !== String(nome)) return null
    return path.join(pasta(reportId), nome)
  }
  return {
    caminho,
    tipo: nome => TIPO[path.extname(String(nome)).toLowerCase()],
    async salvar(reportId, { nome, base64 }) {
      const dados = Buffer.from(String(base64 ?? ""), "base64")
      if (!dados.length) throw new Error("Foto vazia")
      if (dados.length > LIMITE) throw new Error("Foto maior que 8 MB")
      const dir = pasta(reportId)
      await fs.mkdir(dir, { recursive: true })
      const final = nomeFoto(nome, await fs.readdir(dir).catch(() => []))
      await fs.writeFile(path.join(dir, final), dados)
      return final
    },
    async remover(reportId, nome) {
      const c = caminho(reportId, nome)
      if (!c) throw new Error("Foto inválida")
      await fs.rm(c, { force: true })
    },
  }
}
