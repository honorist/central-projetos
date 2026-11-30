// Versões do mesmo documento na aba Arquivos: "Interligação_Skid.pptx" e "Interligação_Skid - V2.pptx",
// "Plano Rev01.pptx" e "Plano rev02.pptx", "lista (2).xlsx". Só muda a forma de mostrar: nenhum arquivo é mexido.

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()

// o que sai do fim do nome, repetindo enquanto achar: "(2)", "V2", "Rev. 02", "Rev B", "R1", "cópia"
const SUFIXOS = [
  /[\s_-]*\(\d+\)$/,
  /[\s_.-]*rev(isao)?[\s_.]*[0-9a-z]{1,3}$/,
  /(^|[\s_.-]+)(v|ver|versao)[\s_.]*\d+[a-z]?$/,
  /[\s_-]+r\d{1,2}$/,
  /[\s_-]*(copia|copy)$/,
]

/** Chave do documento: o nome sem a marca de versão, sem acento e sem maiúscula, mais a extensão. */
export function chaveDocumento(nome: string): string {
  const ponto = nome.lastIndexOf(".")
  const ext = ponto > 0 ? nome.slice(ponto).toLowerCase() : ""
  let base = semAcento(ponto > 0 ? nome.slice(0, ponto) : nome).trim()
  for (let mudou = true; mudou;) {
    mudou = false
    for (const r of SUFIXOS) {
      const novo = base.replace(r, "").trim()
      if (novo && novo !== base) { base = novo; mudou = true }
    }
  }
  return `${base.replace(/[\s_-]+$/, "")}${ext}`
}

// foto e vídeo com "(1)", "(2)" são fotos diferentes (WhatsApp, câmera), não versões: nunca agrupa
const MIDIA = /\.(jpe?g|png|gif|bmp|heic|webp|tiff?|mp4|mov|avi|wmv|3gp)$/i

/** Agrupa as versões: cada grupo tem a mais nova primeiro (pela data de modificação). Foto e vídeo ficam sozinhos. */
export function agruparVersoes<T extends { nome: string; modificado: string | null }>(arquivos: T[]): T[][] {
  const grupos = new Map<string, T[]>()
  for (const a of arquivos) {
    const k = MIDIA.test(a.nome) ? `midia:${a.nome}` : chaveDocumento(a.nome)
    grupos.set(k, [...(grupos.get(k) ?? []), a])
  }
  return [...grupos.values()].map(g => [...g].sort((a, b) => (b.modificado ?? "").localeCompare(a.modificado ?? "")))
}
