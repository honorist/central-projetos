// Ajudante dos relatórios (servidor-rs/src/relatorios.rs): os geradores de server/ rodam aqui, no mesmo código do
// Node, sem cópia. Cada ação importa o seu módulo só quando roda (o ajudante sobe sem gerador nenhum).
//   { acao: "report", dados, corpo }       -> { arquivo } (o PPTX que gerarReportCliente gravou)
//   { acao: "previa", dados, corpo }       -> { id, slides } de gerarPrevia
//   { acao: "programacao", corpo }         -> { arquivo } de gerarSlideProgramacao
//   { acao: "organograma-pptx", corpo }    -> { arquivo } de gerarSlideEquipe
//   { acao: "organograma-geral", html }    -> { html } de paginaGeral
//   { acao: "organograma-projeto", html, projetoId, projeto, cadastro, divisoes } -> { html } de paginaOrganograma
// O Rust lê o arquivo pelo caminho; nada de base64 aqui.

import { atender } from "./comum.mjs"

/** Arquivo que sumiu no meio da prévia (o e.code === "ENOENT" do Node): o Rust responde 404 pela classe. */
class ArquivoSumiu extends Error {}

/** As fotos do report: o caminho na pasta de dados, ou null (o fotoDe da rota do Node). */
async function fotoDe(dados) {
  const { criarFotos } = await import("../../server/reports-fotos.mjs")
  return (id, nome) => {
    try {
      return criarFotos(dados).caminho(id, nome)
    } catch {
      return null
    }
  }
}

await atender(async p => {
  switch (p.acao) {
    case "report": {
      const { gerarReportCliente } = await import("../../server/report-mensal.mjs")
      return { arquivo: await gerarReportCliente(p.corpo, { fotoDe: await fotoDe(p.dados) }) }
    }
    case "previa": {
      const { gerarPrevia } = await import("../../server/report-previa.mjs")
      try {
        return await gerarPrevia(p.corpo, { fotoDe: await fotoDe(p.dados) })
      } catch (e) {
        if (e?.code === "ENOENT") throw new ArquivoSumiu(e.message)
        throw e
      }
    }
    case "programacao": {
      const { gerarSlideProgramacao } = await import("../../server/programacao.mjs")
      return { arquivo: await gerarSlideProgramacao(p.corpo) }
    }
    case "organograma-pptx": {
      const { gerarSlideEquipe } = await import("../../server/organograma-pptx.mjs")
      return { arquivo: await gerarSlideEquipe(p.corpo) }
    }
    case "organograma-geral": {
      const { paginaGeral } = await import("../../server/organograma-projeto.mjs")
      return { html: paginaGeral(p.html) }
    }
    case "organograma-projeto": {
      const { paraOrganograma, paginaOrganograma } = await import("../../server/organograma-projeto.mjs")
      return { html: paginaOrganograma({ projetoId: p.projetoId, ...paraOrganograma(p.projeto, p.cadastro, p.divisoes), html: p.html }) }
    }
    default:
      throw new Error(`ação desconhecida: ${p.acao}`)
  }
})
