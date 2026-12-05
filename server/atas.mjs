// Atas e notas de reunião (aba Mapa mental): o Claude põe #tags e pessoas numa nota que ainda
// não tem (para ligar uma reunião na outra) e a ata vira rascunho no Outlook para os convidados
// (só rascunho: quem envia é o usuário). Veio do antigo gravador de reuniões, que foi desativado.

import { perguntarTarefa } from "./ia-padrao.mjs"
import { rascunhoNovo } from "../scripts/outlook-coletar.mjs"
import { obterConfig, regexPrimeiroNome } from "./config.mjs"

/** "Maria Clara Souza (Empresa Brasil)" -> "Maria Clara Souza"; sem eu mesmo (primeiro nome de pessoas.eu) nem listas. */
export function limparNomes(lista, eu = regexPrimeiroNome(obterConfig().pessoas.eu)) {
  const vistos = new Set()
  return lista.flatMap(n => String(n ?? "").split(";"))
    .map(n => n.replace(/\(.*?\)/g, "").replace(/<.*?>/g, "").replace(/\s+/g, " ").trim())
    .filter(n => n.length >= 3 && !n.includes("@") && !eu.test(n) && /\s/.test(n))
    // "José Silva" e "Jose Silva" são a mesma pessoa: compara sem acento e fica com a primeira grafia
    .filter(n => { const k = n.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); if (vistos.has(k)) return false; vistos.add(k); return true })
}

/** "#Caldeira de Recuperação" -> "caldeira-de-recuperação" (tag da rede de reuniões). */
export function normalizarTag(t) {
  return String(t ?? "").normalize("NFC").toLowerCase().replace(/^#+/, "").trim()
    .replace(/[\s_/]+/g, "-").replace(/[^\p{L}\p{N}-]/gu, "").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40)
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])

/** E-mail da ata (rascunho no Outlook): sem o @ dos nomes nem a linha de tags, que são da Central. */
export function htmlDaAta(nota) {
  const linhas = String(nota.texto ?? "").split("\n").map(l => l.trim()).filter(l => !/^Tags:/i.test(l))
  const corpo = []
  let lista = false
  for (const bruta of linhas) {
    const l = esc(bruta.replace(/@(?=\p{L})/gu, ""))
    if (/^- /.test(l)) { if (!lista) { corpo.push("<ul>"); lista = true } corpo.push(`<li>${l.slice(2)}</li>`); continue }
    if (lista) { corpo.push("</ul>"); lista = false }
    if (!l) continue
    const rot = /^([^:]{2,40}):\s*(.*)$/.exec(l)
    if (rot && !rot[2]) corpo.push(`<p style="margin:14px 0 4px"><b>${rot[1]}</b></p>`)
    else if (rot) corpo.push(`<p><b>${rot[1]}:</b> ${rot[2]}</p>`)
    else corpo.push(`<p>${l}</p>`)
  }
  if (lista) corpo.push("</ul>")
  const data = String(nota.data ?? "").split("-").reverse().join("/")
  return `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt"><p>Prezados,</p><p>Segue a ata da reunião <b>${esc(nota.titulo ?? "")}</b> (${data}).</p>${corpo.join("")}<p>Qualquer ajuste, me avisem.</p><p>Atenciosamente,<br>${esc(obterConfig().pessoas.eu)}</p></div>`
}

export function criarAtas({ armazem, auditar = () => {} }) {
  /** Tags já usadas nas notas (as mais frequentes primeiro): o Claude reaproveita para ligar as reuniões. */
  async function tagsUsadas() {
    const conta = new Map()
    const { registros = [] } = await armazem.listar("notas").catch(() => ({}))
    for (const n of registros) for (const t of n.tags ?? []) conta.set(t, (conta.get(t) ?? 0) + 1)
    return [...conta.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t)
  }

  /** Rascunho da ata no Outlook para os convidados (só rascunho: quem envia é o usuário). */
  async function rascunhoAta(notaId) {
    const nota = await armazem.obter("notas", notaId)
    if (!nota) throw new Error("Nota não encontrada.")
    const para = limparNomes([...(nota.convidados ?? []), ...(nota.participantes ?? [])]).filter(n => !/^Pessoa \d+$/.test(n))
    const data = String(nota.data ?? "").split("-").reverse().join("/")
    await rascunhoNovo({ para: para.join("; "), assunto: `Ata: ${nota.titulo} (${data})`, html: htmlDaAta(nota) })
    auditar("rascunho-ata", { nota: notaId, para: para.length })
    return { ok: true, para }
  }

  /** #tags e pessoas para uma nota que ainda não tem (atas antigas ou escritas à mão). */
  async function etiquetar(notaId) {
    const nota = await armazem.obter("notas", notaId)
    if (!nota) throw new Error("Nota não encontrada.")
    const usadas = await tagsUsadas()
    const r = await perguntarTarefa("notas", [
      `Leia a nota de reunião abaixo (engenharia de projetos da ${obterConfig().empresa.nome}) e responda SOMENTE com um JSON:`,
      '{"tags":["tema-curto"],"pessoas":["nome completo"]}',
      "tags: 3 a 6 temas (equipamento, sistema, área, assunto), em minúsculas com hífen, para ligar com outras reuniões do mesmo assunto.",
      ...(usadas.length ? [`Se algum tema já usado servir, repita exatamente: ${usadas.slice(0, 120).map(t => `#${t}`).join(" ")}`] : []),
      "pessoas: só nomes de pessoas citadas ou presentes (não empresas nem áreas); não invente.",
      "", `Título: ${nota.titulo}`, String(nota.texto ?? "").slice(0, 20000), String(nota.transcricao ?? "").slice(0, 40000),
    ].join("\n"), 180000)
    const ini = r.indexOf("{"), fim = r.lastIndexOf("}")
    const j = ini >= 0 && fim > ini ? JSON.parse(r.slice(ini, fim + 1)) : {}
    const tags = [...new Set([...(nota.tags ?? []), ...(j.tags ?? []).map(normalizarTag)].filter(Boolean))].slice(0, 8)
    const participantes = [...new Set([...(nota.participantes ?? []), ...(j.pessoas ?? []).map(n => String(n).replace(/^@/, "").trim())].filter(Boolean))]
    const semTags = String(nota.texto ?? "").split("\n").filter(l => !/^Tags:/i.test(l.trim())).join("\n").trimEnd()
    const salva = await armazem.salvar("notas", { ...nota, tags, participantes, texto: `${semTags}\n\nTags: ${tags.map(t => `#${t}`).join(" ")}` }, nota.atualizadoEm)
    auditar("nota-etiquetada", { nota: notaId, tags: tags.length })
    return salva
  }

  return { rascunhoAta, etiquetar }
}
