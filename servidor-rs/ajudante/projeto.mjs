// Ajudante das rotas de projeto (servidor-rs/src/rotas/projetos.rs): o que depende do código de server/ roda aqui,
// no mesmo código do Node, sem cópia. Cada ação devolve o corpo que a rota do Node responderia.
//   { acao: "organograma", org, projeto, cadastro, divisoes } -> deOrganograma (o Rust grava no banco)
//   { acao: "ata", pasta, projeto, hoje, celulas }            -> gerarAta grava na pasta; { arquivo, nome, base64 }
// Só no PC (a pasta "01 - Projetos" existe aqui):
//   { acao: "arquivos" | "pasta" | "novidades" | "sharepoint" | "status-onedrive" | "conteudo" | "abrir", pasta, ... }
//   { acao: "greendocs-previa" | "greendocs-baixar", projeto, docIds?, dados } -> criarDesenhosGreendocs de sempre
// Na nuvem (14/12/2026): { acao: "greendocs-previa", projeto, dados, indice } -> a prévia pelo índice das pastas que o PC
// manda (snapshot arquivos), no lugar da pasta do OneDrive

import { spawn } from "node:child_process"
import fs from "node:fs/promises"
import path from "node:path"
import { atender } from "./comum.mjs"

/** Quanto a busca espera o índice do conteúdo antes de responder com o que já foi lido (o processo acaba depois). */
const ESPERA_INDICE_MS = 8000

const arquivosProjeto = () => import("../../server/arquivos-projeto.mjs")
const ataImplantacao = () => import("../../server/ata-implantacao.mjs")

/** A pasta do projeto ou o caminho relativo nela, como a rota do Node. */
async function alvoNoProjeto(pasta, rel) {
  const { caminhoNoProjeto } = await arquivosProjeto()
  const { caminhoPasta } = await ataImplantacao()
  return rel ? caminhoNoProjeto(pasta, rel) : caminhoPasta(pasta)
}

/** Busca no conteúdo: o índice de cada pasta vive na memória do Node; aqui ele é atualizado por um tempo e salvo. */
async function conteudo({ pasta, q }) {
  const { atualizarIndice, buscarConteudo } = await import("../../server/arquivos-conteudo.mjs")
  await Promise.race([atualizarIndice(pasta).catch(() => {}), new Promise(ok => setTimeout(ok, ESPERA_INDICE_MS))])
  return buscarConteudo(pasta, q)
}

/** O módulo do GreenDocs logado com a senha do cofre (o entrarGreendocs de server/server.mjs). */
async function entrarGreendocs() {
  const gd = await import("../../scripts/greendocs-projetos.mjs")
  const { criarCofre } = await import("../../server/cofre.mjs")
  const env = await criarCofre().ambiente("greendocs")
  const cred = env.GD_EMAIL ? { email: env.GD_EMAIL, senha: env.GD_PASSWORD } : undefined
  if (!gd.logado()) await gd.login(1, cred)
  return gd
}

async function greendocs({ dados }) {
  const { criarDesenhosGreendocs } = await import("../../server/greendocs-desenhos.mjs")
  return criarDesenhosGreendocs({ dados, entrar: entrarGreendocs })
}

await atender(async p => {
  switch (p.acao) {
    case "organograma": {
      const { deOrganograma } = await import("../../server/organograma-projeto.mjs")
      return deOrganograma(p.org, p.projeto, p.cadastro, p.divisoes)
    }
    case "ata": {
      const { gerarAta } = await ataImplantacao()
      const arquivo = await gerarAta({ pasta: p.pasta, projeto: p.projeto, hoje: p.hoje, celulas: p.celulas })
      return { arquivo, nome: path.basename(arquivo), base64: (await fs.readFile(arquivo)).toString("base64") }
    }
    case "arquivos":
      return (await arquivosProjeto()).listarArquivosProjeto(p.pasta)
    case "pasta":
      return (await arquivosProjeto()).listarPasta(p.pasta, p.rel ?? "", { desde: p.desde ?? undefined })
    case "novidades":
      return { novos: await (await arquivosProjeto()).contarNovidades(p.pasta, p.desde ?? undefined) }
    case "sharepoint":
      return { url: await (await arquivosProjeto()).linkSharePoint(p.pasta, p.rel ?? "") }
    case "status-onedrive": {
      const { statusPasta } = await import("../../server/onedrive-status.mjs")
      return statusPasta(await alvoNoProjeto(p.pasta, p.rel))
    }
    case "conteudo":
      return conteudo(p)
    case "abrir": {
      const alvo = await alvoNoProjeto(p.pasta, p.rel)
      // explorer.exe abre com o programa padrão do arquivo; /select, mostra o arquivo marcado na pasta
      const filho = spawn("explorer.exe", [p.mostrar && p.rel ? `/select,${alvo}` : alvo], { detached: true, stdio: "ignore" })
      filho.on("error", () => {})
      filho.unref()
      // alvo só para a auditoria do servidor (abrir-arquivo-projeto); a tela recebe { ok: true }
      return { ok: true, alvo }
    }
    case "greendocs-previa":
      return (await greendocs(p)).previa(p.projeto, "indice" in p ? { indice: p.indice } : {})
    case "greendocs-baixar":
      return (await greendocs(p)).baixar(p.projeto, p.docIds)
    default:
      throw new Error(`ação desconhecida: ${p.acao}`)
  }
})
