// Passo da coleta do GreenDocs (todo dia, e quando o usuário clica em atualizar o GreenDocs): para cada
// projeto com pasta ligada, confere os desenhos e documentos na versão final (Liberado ou Migrado para
// Meridian) do GreenDocs contra os arquivos da pasta (pelo código do item no nome). Só lê: não baixa nada.
// Grava dados/integracoes/greendocs-pastas.json (a Central mostra) e imprime um ALERTA por projeto com falta.
// Sai sempre com 0: a conferência nunca derruba a coleta.

import fs from "node:fs/promises"
import path from "node:path"
import { projetosComPasta } from "../server/baixados.mjs"
import { caminhoPasta } from "../server/ata-implantacao.mjs"
import { marcarNaPasta, nomesNaPasta } from "../server/conferir-pasta.mjs"

const DADOS = process.env.CENTRAL_DADOS ?? path.resolve(import.meta.dirname, "..", "dados")

export async function main() {
  const projetos = await projetosComPasta(DADOS)
  if (!projetos.length) { console.log("Conferência das pastas: nenhum projeto com pasta ligada"); return }
  const gd = await import("./greendocs-projetos.mjs")
  if (!gd.logado()) await gd.login(1)
  const saida = { conferidoEm: new Date().toISOString(), projetos: {} }
  for (const p of projetos) {
    try {
      const itens = await gd.liberadosDoProjeto(p)
      const marcados = marcarNaPasta(itens, await nomesNaPasta(caminhoPasta(p.pasta)))
      const faltam = marcados.filter(i => !i.naPasta)
      saida.projetos[p.id] = {
        nome: p.nome, pasta: p.pasta, total: marcados.length, naPasta: marcados.length - faltam.length,
        faltam: faltam.map(i => ({ item: i.item, rev: i.rev, titulo: i.titulo, disciplina: i.disciplina, etapa: i.etapa, projetoGd: i.projetoGd })),
      }
      if (faltam.length) console.log(`ALERTA: ${p.nome}: ${faltam.length} de ${marcados.length} desenhos e documentos finais do GreenDocs não estão na pasta (botão "Trazer do GreenDocs" na aba Arquivos)`)
      else console.log(`${p.nome}: os ${marcados.length} desenhos e documentos finais do GreenDocs estão na pasta`)
    } catch (e) {
      saida.projetos[p.id] = { nome: p.nome, pasta: p.pasta, erro: e.message }
      console.log(`ALERTA: conferência da pasta de ${p.nome} não rodou (${e.message})`)
    }
  }
  await fs.writeFile(path.join(DADOS, "integracoes", "greendocs-pastas.json"), JSON.stringify(saida, null, 1))
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch(e => console.log(`ALERTA: conferência das pastas com o GreenDocs não rodou (${e.message})`)).finally(() => process.exit(0))
}
