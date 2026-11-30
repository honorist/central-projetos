// Depois da coleta do GreenDocs: termos APROVADOS (TAP, TRP, TRD, TEP) de cada projeto da Central vão para a
// subpasta padrão da pasta do projeto (02, 14, 15, 16). Cada termo é baixado uma vez por revisão (registro em
// dados/arquivos-baixados.json). Termo em andamento não é baixado. Nunca sobrescreve arquivo.
// Problema vira linha "ALERTA:" e o script sai com 0 (não derruba a coleta do GreenDocs).

import path from "node:path"
import { gravarBaixados, lerBaixados, pepPertence, projetosComPasta } from "../server/baixados.mjs"
import { salvarNaPasta, subpastaPadrao } from "../server/arquivos-projeto.mjs"

const AQUI = import.meta.dirname
const DADOS = process.env.CENTRAL_DADOS ?? path.resolve(AQUI, "..", "dados")

/** Onde cada termo vai: número da subpasta padrão e o nome dela se ainda não existir. */
export const DESTINO_TERMO = {
  TAP: ["02", "02 – Termo de Abertura"],
  TRP: ["14", "14 – Termo de Recebimento Provisório"],
  TRD: ["15", "15 – Termo de Recebimento Definitivo"],
  TEP: ["16", "16 – Termo de Encerramento"],
}

/** Termo aprovado: a etapa diz Finalizado/Aprovado/Concluído (ex.: "TAP Finalizado"), ou o coletor marcou concluído. */
export const termoAprovado = t => !!t.concluido || /Finaliz|Aprovad|Conclu/i.test(t.etapa ?? "")

/** O que falta baixar: termos aprovados dos projetos com pasta, que ainda não estão no registro nesta revisão. */
export function termosParaBaixar(projetos, termos, reg) {
  const out = []
  for (const p of projetos) {
    for (const t of termos) {
      if (!DESTINO_TERMO[t.tipo] || !termoAprovado(t) || !pepPertence(t.pep, p)) continue
      const ja = reg[p.id]?.[`gd:${t.docId}`]
      if (ja && String(ja.rev) === String(t.rev)) continue
      if (out.some(o => o.p.id === p.id && o.t.docId === t.docId)) continue
      out.push({ p, t })
    }
  }
  return out
}

async function main() {
  const fs = await import("node:fs/promises")
  const snap = JSON.parse(await fs.readFile(path.join(DADOS, "integracoes", "greendocs", "ultimo.json"), "utf8").catch(() => "{}"))
  const reg = await lerBaixados(DADOS)
  const fila = termosParaBaixar(await projetosComPasta(DADOS), snap.termos ?? [], reg)
  if (!fila.length) { console.log("Termos do GreenDocs: nada novo para as pastas dos projetos"); return }
  const gd = await import("./greendocs-projetos.mjs")
  await gd.login(1)
  let feitos = 0
  for (const { p, t } of fila) {
    try {
      const [numero, padrao] = DESTINO_TERMO[t.tipo]
      const sub = await subpastaPadrao(p.pasta, numero, padrao)
      const rels = []
      for (const arq of await gd.baixarArquivos(t.docId)) rels.push(await salvarNaPasta(p.pasta, sub, arq.nome, arq.corpo))
      const rel = rels[0]
      reg[p.id] = { ...(reg[p.id] ?? {}), [`gd:${t.docId}`]: { tipo: t.tipo, item: t.item, rev: t.rev, rel, rels, em: new Date().toISOString() } }
      await gravarBaixados(DADOS, reg)
      feitos++
      console.log(`${t.tipo} ${t.item} rev ${t.rev} -> ${p.pasta}\\${rel}`)
    } catch (e) {
      console.log(`ALERTA: ${t.tipo} ${t.item} não foi para a pasta de ${p.nome}: ${e.message}`)
    }
  }
  console.log(`Termos do GreenDocs: ${feitos} de ${fila.length} gravados nas pastas dos projetos`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch(e => console.log(`ALERTA: termos do GreenDocs não foram para as pastas (${e.message})`)).finally(() => process.exit(0))
}
