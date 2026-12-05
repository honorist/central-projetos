// Rotas de reports PPTX, slides, fotos/prévias, atas, anexos da Gestão FEL e APPs (FR-PC-0309).

import fs from "node:fs/promises"
import path from "node:path"
import { gerarAppXlsx } from "../app-xlsx.mjs"
import { gerarSlideEquipe } from "../organograma-pptx.mjs"
import { gerarSlideProgramacao } from "../programacao.mjs"
import { gerarReportCliente } from "../report-mensal.mjs"
import { gerarPrevia, imagemPrevia } from "../report-previa.mjs"
import { TIPOS, enviarArquivo, lerCorpo, responder } from "./http.mjs"
import { ia, perguntarTarefa } from "../ia-padrao.mjs"
import { lerOrganizacao, pedidoOrganizar } from "../notas-organizar.mjs"
import { lerMelhoria, lerRiscos, pedidoMelhorarRisco, pedidoRiscos } from "../app-ia.mjs"

export function criarRotasReportsApps({ armazem, auditar, atas, fotosReport, anexosFel, anexosApp }) {
  return async function rotasReportsApps(req, res, url, { a, b, c }) {
    // slide da programação semanal dos alocados: gera com as linhas da tela e devolve o pptx
    if (a === "programacao" && b === "slide" && req.method === "POST") {
      try {
        const arquivo = await gerarSlideProgramacao(await lerCorpo(req))
        await enviarArquivo(res, arquivo, TIPOS[".pptx"], { extra: { "X-Arquivo": encodeURIComponent(arquivo) } })
      } catch (e) {
        responder(res, 500, { erro: e.message })
      }
      return true
    }

    // slide da reunião de segunda: o pptx que a última coleta do GreenDocs gerou
    if (a === "status-engenharia" && b === "slide" && req.method === "GET") {
      const arquivo = (await armazem.snapshot("greendocs", "ultimo"))?.statusEquipe?.arquivos?.slide
      if (!arquivo || !/\.pptx$/i.test(arquivo)) { responder(res, 404, { erro: "Nenhum slide gerado ainda" }); return true }
      try {
        await enviarArquivo(res, arquivo, TIPOS[".pptx"])
      } catch (e) {
        responder(res, 404, { erro: `Slide não encontrado (${e.message})` })
      }
      return true
    }

    // Organizar (29/11/2026): o texto colado vira proposta de decisões, combinados e riscos; nada é gravado aqui
    // (o usuário revisa na tela). Antes do bloco abaixo, que trata "organizar" como id de nota.
    if (a === "notas" && b === "organizar" && req.method === "POST") {
      try {
        const { texto, projetoId, data } = await lerCorpo(req)
        if (typeof texto !== "string" || !texto.trim()) { responder(res, 400, { erro: "Escreva ou cole o que aconteceu." }); return true }
        if (texto.length > 20000) { responder(res, 400, { erro: "Texto longo demais (máximo 20.000 caracteres)." }); return true }
        const projeto = projetoId ? await armazem.obter("projetos", projetoId).catch(() => null) : null
        const { registros: pessoas } = await armazem.listar("pessoas").catch(() => ({ registros: [] }))
        const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(data)) ? data : new Date().toISOString().slice(0, 10)
        const pedido = pedidoOrganizar(texto, { data: dia, projeto: projeto?.nome ?? "", pessoas: pessoas.map(p => p.nome).filter(Boolean) })
        responder(res, 200, lerOrganizacao(await perguntarTarefa("notas", pedido, 120000), texto, dia))
      } catch (e) {
        responder(res, 502, { erro: e.message })
      }
      return true
    }

    // ata: rascunho no Outlook para os convidados e #tags para notas antigas
    if (a === "notas" && b && (c === "rascunho" || c === "etiquetar") && req.method === "POST") {
      try {
        responder(res, 200, c === "rascunho" ? await atas.rascunhoAta(b) : await atas.etiquetar(b))
      } catch (e) {
        responder(res, 502, { erro: e.message })
      }
      return true
    }

    // report mensal: PPTX de um cliente (dados montados na tela)
    if (a === "reports" && b === "pptx" && req.method === "POST") {
      try {
        const arquivo = await gerarReportCliente(await lerCorpo(req), {
          fotoDe: (id, nome) => { try { return fotosReport.caminho(id, nome) } catch { return null } },
        })
        auditar("report-pptx", { arquivo })
        await enviarArquivo(res, arquivo, TIPOS[".pptx"], { extra: { "X-Arquivo": encodeURIComponent(arquivo) } })
      } catch (e) {
        responder(res, 500, { erro: e.message })
      }
      return true
    }

    // slide do organograma da equipe do projeto (o layout vem pronto da tela)
    if (a === "organograma" && b === "pptx" && req.method === "POST") {
      try {
        const arquivo = await gerarSlideEquipe(await lerCorpo(req))
        await enviarArquivo(res, arquivo, TIPOS[".pptx"], { extra: { "X-Arquivo": encodeURIComponent(arquivo) } })
      } catch (e) {
        responder(res, 500, { erro: e.message })
      }
      return true
    }

    // prévia: o mesmo PPTX numa pasta temporária, cada slide como imagem
    if (a === "reports" && b === "previa") {
      try {
        if (req.method === "POST" && !c) {
          const r = await gerarPrevia(await lerCorpo(req), {
            fotoDe: (id, nome) => { try { return fotosReport.caminho(id, nome) } catch { return null } },
          })
          responder(res, 201, r)
          return true
        }
        const n = url.pathname.split("/").map(decodeURIComponent)[5]
        if (req.method === "GET" && c && n) {
          const arq = imagemPrevia(c, n)
          if (!arq) { responder(res, 400, { erro: "Prévia inválida" }); return true }
          await enviarArquivo(res, arq, "image/png", { inline: true })
          return true
        }
      } catch (e) {
        responder(res, e.code === "ENOENT" ? 404 : 500, { erro: e.code === "ENOENT" ? "Prévia expirou: gere de novo" : e.message })
        return true
      }
    }

    if (a === "reports" && b === "fotos" && c) {
      try {
        const nome = url.pathname.split("/").map(decodeURIComponent)[5]
        if (req.method === "POST" && !nome) { responder(res, 201, { nome: await fotosReport.salvar(c, await lerCorpo(req)) }); return true }
        if (req.method === "GET" && nome) {
          const arq = fotosReport.caminho(c, nome)
          if (!arq) { responder(res, 400, { erro: "Foto inválida" }); return true }
          await enviarArquivo(res, arq, fotosReport.tipo(nome), { inline: true })
          return true
        }
        if (req.method === "DELETE" && nome) { await fotosReport.remover(c, nome); responder(res, 204); return true }
      } catch (e) {
        responder(res, e.code === "ENOENT" ? 404 : 400, { erro: e.code === "ENOENT" ? "Foto não encontrada" : e.message })
        return true
      }
    }

    // anexos da Gestão FEL de um estudo (fora do JSON do estudo)
    if (a === "gestaofel" && b && (c === "anexos" || c === "anexo")) {
      const [, , , , , nome] = url.pathname.split("/").map(decodeURIComponent)
      try {
        if (c === "anexos" && req.method === "GET") { responder(res, 200, await anexosFel.listar(b)); return true }
        if (c === "anexo" && req.method === "POST") {
          const { nome: original, base64 } = await lerCorpo(req)
          const salvo = await anexosFel.salvar(b, original, base64)
          auditar("anexo-gestaofel", { estudo: b, arquivo: salvo })
          responder(res, 201, { nome: salvo })
          return true
        }
        if (c === "anexo" && req.method === "DELETE" && nome) {
          await anexosFel.remover(b, nome)
          auditar("anexo-gestaofel-removido", { estudo: b, arquivo: nome })
          responder(res, 204)
          return true
        }
      } catch (e) {
        responder(res, 400, { erro: e.message })
        return true
      }
      responder(res, 405, { erro: "Método não suportado" })
      return true
    }

    // APP (Análise de Problemas Potenciais): Excel FR-PC-0309 ou modelo da pasta App
    // APP com IA (29/11/2026): riscos e medidas pela atividade, ou melhorar um risco já escrito. Só devolve a
    // proposta: o usuário revisa e clica Inserir/Aplicar na tela.
    if (a === "apps" && b === "ia" && (c === "riscos" || c === "melhorar") && req.method === "POST") {
      try {
        const corpo = await lerCorpo(req).catch(() => null)
        if (!corpo || typeof corpo !== "object") { responder(res, 400, { erro: "Pedido inválido." }); return true }
        const app = corpo.appId ? await armazem.obter("apps", corpo.appId).catch(() => null) : null
        const ctx = { servico: app?.servico, local: app?.local, etapas: [...new Set((app?.linhas ?? []).map(l => l.etapa).filter(Boolean))] }
        if (c === "riscos") {
          const atividade = String(corpo.atividade ?? "").trim()
          if (!atividade) { responder(res, 400, { erro: "Descreva a atividade." }); return true }
          if (atividade.length > 12000) { responder(res, 400, { erro: "Texto longo demais (máximo 12.000 caracteres)." }); return true }
          // a APP prefere o Claude (pedido do usuário); sem ele neste PC, o Groq
          const r = await ia.perguntarTarefa("riscos", pedidoRiscos(atividade, ctx), 240000)
          responder(res, 200, { linhas: lerRiscos(r.texto), motor: r.motor })
        } else {
          if (!String(corpo.linha?.problema ?? "").trim()) { responder(res, 400, { erro: "Escreva o problema potencial antes de melhorar." }); return true }
          const r = await ia.perguntarTarefa("riscos", pedidoMelhorarRisco(corpo.linha, ctx), 240000)
          const m = lerMelhoria(r.texto)
          if (!m) { responder(res, 502, { erro: "A IA não devolveu uma sugestão. Tente de novo." }); return true }
          responder(res, 200, { ...m, motor: r.motor })
        }
      } catch (e) {
        responder(res, 502, { erro: e.message })
      }
      return true
    }

    if (a === "apps" && b && c === "xlsx" && req.method === "GET") {
      const app = await armazem.obter("apps", b)
      if (!app) { responder(res, 404, { erro: "APP não encontrada" }); return true }
      try {
        const formato = url.searchParams.get("formato") ?? "oficial"
        const { buffer, nome } = await gerarAppXlsx(app, formato)
        auditar("app-xlsx", { app: b, projeto: app.projetoId, formato })
        res.writeHead(200, { "Content-Type": TIPOS[".xlsx"], "Cache-Control": "no-store", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(nome)}` })
        res.end(buffer)
      } catch (e) {
        responder(res, 400, { erro: e.message })
      }
      return true
    }

    // anexos da evidência de uma APP (fora do JSON dela)
    if (a === "apps" && b && c === "anexo") {
      const nome = url.pathname.split("/").map(decodeURIComponent)[5]
      try {
        if (req.method === "POST" && !nome) {
          if (!(await armazem.obter("apps", b))) { responder(res, 404, { erro: "APP não encontrada" }); return true }
          const { nome: original, base64 } = await lerCorpo(req)
          const salvo = await anexosApp.salvar(b, original, base64)
          auditar("anexo-app", { app: b, arquivo: salvo })
          responder(res, 201, { nome: salvo })
          return true
        }
        if (req.method === "GET" && nome) {
          const conteudo = await fs.readFile(anexosApp.caminho(b, nome))
          const ext = path.extname(nome).toLowerCase()
          res.writeHead(200, {
            "Content-Type": TIPOS[ext] ?? "application/octet-stream",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": `${[".pdf", ".png", ".jpg", ".jpeg"].includes(ext) ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(nome)}`,
          })
          res.end(conteudo)
          return true
        }
        if (req.method === "DELETE" && nome) {
          await anexosApp.remover(b, nome)
          auditar("anexo-app-removido", { app: b, arquivo: nome })
          responder(res, 204)
          return true
        }
      } catch (e) {
        responder(res, e.code === "ENOENT" ? 404 : 400, { erro: e.code === "ENOENT" ? "Anexo não encontrado" : e.message })
        return true
      }
      responder(res, 405, { erro: "Método não suportado" })
      return true
    }

    return false
  }
}
