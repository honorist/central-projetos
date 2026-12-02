// Rotas de projetos, arquivos no OneDrive, cronogramas, pessoas, organograma e quadros Excalidraw.

import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { PASTA_CRONOGRAMAS, lerCronograma, listarCronogramas } from "../../scripts/cronograma-ler.mjs"
import { listaComReserva, resumoComReserva } from "../cronogramas.mjs"
import { buscarConteudo } from "../arquivos-conteudo.mjs"
import { caminhoNoProjeto, contarNovidades, linkSharePoint, listarArquivosProjeto, listarPasta, salvarArquivoProjeto } from "../arquivos-projeto.mjs"
import { PASTA_PROJETOS, caminhoPasta, gerarAta, listarPastas } from "../ata-implantacao.mjs"
import { arquivosDoIndice, linkDoIndice, nivelDoIndice, novidadesDoIndice } from "../arquivos-indice.mjs"
import { lerBaixados } from "../baixados.mjs"
import { lerDivisoes } from "../divisoes.mjs"
import { validarProjeto } from "../esquema.mjs"
import { statusPasta } from "../onedrive-status.mjs"
import { deOrganograma } from "../organograma-projeto.mjs"
import { candidatosImportacao } from "../pessoas-importar.mjs"
import { enviarArquivo, lerCorpo, responder } from "./http.mjs"

const ACOES_ARQUIVOS_PROJETO = new Set([
  "arquivos", "abrir", "pasta", "sharepoint", "status-onedrive", "conteudo", "novidades", "greendocs-desenhos", "greendocs-andamento",
])

/** Só no PC: ler o conteúdo, enviar arquivo, trazer do GreenDocs e abrir no Explorer precisam da pasta de verdade. */
export const SO_NO_PC = "Só na Central do PC: aqui na nuvem a lista vem do PC do trabalho e os arquivos abrem no SharePoint."

export function criarRotasProjetosArquivos({ DADOS, armazem, auditar, desenhosGd, quadros }) {
  /**
   * Sem a pasta do OneDrive aqui (nuvem, 02/12/2026), as rotas da aba Arquivos respondem pela lista que o PC
   * mandou (snapshot "arquivos"); null quando a pasta existe e tudo segue como sempre.
   */
  const indice = async () => (fs.existsSync(PASTA_PROJETOS) ? null : (await armazem.snapshot("arquivos").catch(() => null)) ?? { pastas: null })
  const daColeta = idx => ({ pc: idx.pc ?? "", em: idx.coletadoEm ?? idx.data ?? null })

  return async function rotasProjetosArquivos(req, res, url, { a, b, c }) {
    // cronogramas da carteira: só os NOMES; o conteúdo só é lido do arquivo ligado ao projeto
    if (a === "cronogramas" && b === "arquivos" && req.method === "GET") {
      // fora da rede da empresa vale a última coleta do PC do trabalho (30/11/2026)
      try { responder(res, 200, await listaComReserva({ listar: () => listarCronogramas(), pasta: PASTA_CRONOGRAMAS, snapshot: () => armazem.snapshot("cronogramas") })) }
      catch (e) { responder(res, 502, { erro: e.message }) }
      return true
    }

    // avanço físico de todos os projetos com cronograma ligado (tela Hoje)
    if (a === "cronogramas" && b === "resumos" && req.method === "GET") {
      const { registros } = await armazem.listar("projetos")
      const alvo = registros.filter(p => p.cronograma && !p.arquivado && p.status !== "Concluído" && p.status !== "Cancelado")
      const pares = await Promise.all(alvo.map(async p => {
        try { const r = await resumoComReserva({ ler: a => lerCronograma(a), arquivo: p.cronograma, snapshot: () => armazem.snapshot("cronogramas") }); return [p.id, { previsto: r.previsto, realizado: r.realizado, desvio: r.desvio, dataStatus: r.dataStatus, curvaPrevista: r.curvaPrevista, curvaRealizada: r.curvaRealizada }] }
        catch (e) { return [p.id, { erro: e.message }] }
      }))
      responder(res, 200, Object.fromEntries(pares))
      return true
    }

    // termos aprovados já baixados para a pasta de cada projeto
    if (a === "arquivos-baixados" && req.method === "GET") {
      responder(res, 200, await lerBaixados(DADOS))
      return true
    }

    // cadastro de pessoas: o que dá para importar do Organograma e da Status Engenharia (antes da rota genérica de coleções)
    if (a === "pessoas" && b === "importar" && req.method === "GET") {
      responder(res, 200, candidatosImportacao({
        equipeStatus: path.join(DADOS, "equipe-status.json"),
        preCadastro: path.join(DADOS, "pre-cadastro-orgchart.json"),
      }))
      return true
    }

    // pastas dos projetos no OneDrive (01 - Projetos): só os nomes, para ligar na configuração do projeto
    if (a === "projetos-pastas" && req.method === "GET") {
      const idx = await indice()
      if (idx) {
        const pastas =Object.keys(idx.pastas ?? {}).filter(n => /^\d{4}\s*-/.test(n)).sort((x, y) => y.localeCompare(x, "pt-BR"))
        responder(res, 200, { pasta: idx.pasta || path.basename(PASTA_PROJETOS), pastas, daColeta: daColeta(idx) })
        return true
      }
      responder(res, 200, { pasta: PASTA_PROJETOS, pastas: listarPastas() })
      return true
    }

    // o que o usuário mexeu no Organograma do projeto volta como equipe (pessoa nova entra no cadastro)
    if (a === "projetos" && b && c === "organograma" && req.method === "PUT") {
      const p = await armazem.obter("projetos", b)
      if (!p) { responder(res, 404, { erro: "Projeto não encontrado" }); return true }
      const { registros: cadastro } = await armazem.listar("pessoas")
      const r = deOrganograma(await lerCorpo(req), p, cadastro, lerDivisoes(path.join(DADOS, "divisoes.json")))
      const troca = new Map()
      for (const n of r.novas) {
        const salvo = await armazem.salvar("pessoas", {
          nome: n.nome,
          ...(n.empresa ? { empresa: n.empresa } : {}),
          ...(n.divisao ? { divisao: n.divisao } : {}),
          origem: "organograma",
        })
        troca.set(n.tmp, salvo.id)
      }
      for (const u of r.atualizar) {
        const atual = cadastro.find(x => x.id === u.id)
        if (atual) await armazem.salvar("pessoas", { ...atual, ...u })
      }
      const id = x => troca.get(x) ?? x
      const equipe = r.equipe.map(m => ({ ...m, pessoaId: id(m.pessoaId), ...(m.reportaA ? { reportaA: id(m.reportaA) } : {}) }))
      const organogramaAjustes = Object.fromEntries(Object.entries(r.ajustes).map(([k, v]) => [id(k), v]))
      const novo = { ...p, equipe, organogramaAjustes }
      const invalido = validarProjeto(novo)
      if (invalido) { responder(res, 400, { erro: invalido }); return true }
      await armazem.salvar("projetos", novo)
      auditar("organograma-projeto", { projeto: p.id, pessoas: equipe.length, novas: r.novas.length })
      responder(res, 200, { ok: true, pessoas: equipe.length, novas: r.novas.length })
      return true
    }

    // ata do KOM interno de passagem para a implantação
    if (a === "projetos" && b && c === "ata-implantacao" && req.method === "POST") {
      const p = await armazem.obter("projetos", b)
      if (!p) { responder(res, 404, { erro: "Projeto não encontrado" }); return true }
      if (!p.pasta) { responder(res, 400, { erro: "Ligue a pasta do projeto (OneDrive) na configuração do projeto." }); return true }
      try {
        const { celulas, hoje } = await lerCorpo(req)
        const arquivo = await gerarAta({ pasta: p.pasta, projeto: p, hoje: /^\d{4}-\d{2}-\d{2}$/.test(hoje ?? "") ? hoje : new Date().toISOString().slice(0, 10), celulas })
        auditar("ata-implantacao", { projeto: p.id, arquivo })
        await enviarArquivo(res, arquivo, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", { extra: { "X-Arquivo": encodeURIComponent(arquivo) } })
      } catch (e) {
        responder(res, 500, { erro: e.message })
      }
      return true
    }

    // aba Arquivos do projeto: lista, navega, busca, status OneDrive, SharePoint, desenhos GreenDocs e abre no Explorer
    if (a === "projetos" && b && ACOES_ARQUIVOS_PROJETO.has(c)) {
      const p = await armazem.obter("projetos", b)
      if (!p) { responder(res, 404, { erro: "Projeto não encontrado" }); return true }
      if (!p.pasta) { responder(res, 400, { erro: "Ligue a pasta do projeto (OneDrive) na configuração do projeto." }); return true }
      // Trazer do GreenDocs: na nuvem o desenhosGd já pede ao PC pela ponte (segue para o de sempre, lá embaixo)
      const idx = c === "greendocs-desenhos" || c === "greendocs-andamento" ? null : await indice()
      if (idx) {
        // nuvem: pela lista que o PC mandou; abrir vira o link do SharePoint (a tela abre no navegador)
        try {
          const rel = url.searchParams.get("rel") ?? ""
          const desde = url.searchParams.get("desde") || undefined
          if (c === "arquivos" && req.method === "GET") { responder(res, 200, { ...arquivosDoIndice(idx, p.pasta), daColeta: daColeta(idx) }); return true }
          if (c === "pasta" && req.method === "GET") { responder(res, 200, { ...nivelDoIndice(idx, p.pasta, rel, { desde }), daColeta: daColeta(idx) }); return true }
          if (c === "novidades" && req.method === "GET") { responder(res, 200, { novos: novidadesDoIndice(idx, p.pasta, desde) }); return true }
          if (c === "sharepoint" && req.method === "GET") { responder(res, 200, { url: linkDoIndice(idx, p.pasta, rel) }); return true }
          if (c === "status-onedrive" && req.method === "GET") { responder(res, 200, {}); return true }
          if (c === "conteudo" && req.method === "GET") { responder(res, 200, { achados: [], montando: false, feitos: 0, total: 0, pulados: 0, soNoPc: true }); return true }
          if (c === "abrir" && req.method === "POST") {
            const { rel: r } = await lerCorpo(req)
            responder(res, 200, { ok: true, url: linkDoIndice(idx, p.pasta, r ?? "") })
            return true
          }
          responder(res, 400, { erro: SO_NO_PC })
        } catch (e) {
          responder(res, 400, { erro: e.message })
        }
        return true
      }
      try {
        if (c === "arquivos" && req.method === "GET") { responder(res, 200, await listarArquivosProjeto(p.pasta)); return true }
        if (c === "pasta" && req.method === "GET") { responder(res, 200, await listarPasta(p.pasta, url.searchParams.get("rel") ?? "", { desde: url.searchParams.get("desde") || undefined })); return true }
        // barra de andamento do download (no PC, da memória; na nuvem, o que o PC mandou pela ponte)
        if (c === "greendocs-andamento" && req.method === "GET") { responder(res, 200, { andamento: (await desenhosGd.andamento?.(p)) ?? null }); return true }
        if (c === "greendocs-desenhos" && req.method === "GET") { responder(res, 200, await desenhosGd.previa(p)); return true }
        if (c === "greendocs-desenhos" && req.method === "POST") {
          const { docIds } = await lerCorpo(req)
          if (!Array.isArray(docIds) || !docIds.length) { responder(res, 400, { erro: "Escolha ao menos um documento." }); return true }
          const r = await desenhosGd.baixar(p, docIds)
          auditar("greendocs-desenhos-pasta", { projeto: p.id, baixados: r.feitos.length, falhas: r.falhas.length })
          responder(res, 200, r)
          return true
        }
        if (c === "novidades" && req.method === "GET") { responder(res, 200, { novos: await contarNovidades(p.pasta, url.searchParams.get("desde") || undefined) }); return true }
        if (c === "status-onedrive" && req.method === "GET") {
          const rel = url.searchParams.get("rel") ?? ""
          responder(res, 200, await statusPasta(rel ? caminhoNoProjeto(p.pasta, rel) : caminhoPasta(p.pasta)))
          return true
        }
        if (c === "conteudo" && req.method === "GET") { responder(res, 200, await buscarConteudo(p.pasta, url.searchParams.get("q") ?? "")); return true }
        if (c === "sharepoint" && req.method === "GET") { responder(res, 200, { url: await linkSharePoint(p.pasta, url.searchParams.get("rel") ?? "") }); return true }
        if (c === "abrir" && req.method === "POST") {
          const { rel, mostrar } = await lerCorpo(req)
          const alvo = rel ? caminhoNoProjeto(p.pasta, rel) : caminhoPasta(p.pasta)
          // explorer.exe abre com o programa padrão do arquivo; /select, mostra o arquivo marcado na pasta
          spawn("explorer.exe", [mostrar && rel ? `/select,${alvo}` : alvo], { detached: true, stdio: "ignore" }).unref()
          auditar("abrir-arquivo-projeto", { projeto: p.id, arquivo: alvo })
          responder(res, 200, { ok: true })
          return true
        }
      } catch (e) {
        responder(res, 400, { erro: e.message })
        return true
      }
    }

    // arquivo arrastado para a página do projeto: copiado para a pasta do projeto ligada no cadastro
    if (a === "projetos" && b && c === "arquivo" && req.method === "POST") {
      const p = await armazem.obter("projetos", b)
      if (!p) { responder(res, 404, { erro: "Projeto não encontrado" }); return true }
      if (!p.pasta) { responder(res, 400, { erro: "Ligue a pasta do projeto (OneDrive) na configuração do projeto." }); return true }
      // nuvem: não há pasta para gravar (arraste direto no SharePoint, ou use a Central do PC)
      if (!fs.existsSync(PASTA_PROJETOS)) { responder(res, 400, { erro: "Enviar arquivo só na Central do PC; aqui na nuvem, arraste direto na pasta do SharePoint (botão SharePoint)." }); return true }
      try {
        const { nome, base64, dir } = await lerCorpo(req)
        const arquivo = await salvarArquivoProjeto({ pasta: p.pasta, nome, base64, dir })
        auditar("arquivo-projeto", { projeto: p.id, arquivo })
        responder(res, 201, { arquivo, nome: path.basename(arquivo) })
      } catch (e) {
        responder(res, 400, { erro: e.message })
      }
      return true
    }

    if (a === "projetos" && b && c === "cronograma" && req.method === "GET") {
      const p = await armazem.obter("projetos", b)
      if (!p?.cronograma) { responder(res, 404, { erro: "Projeto sem cronograma ligado" }); return true }
      try { responder(res, 200, await resumoComReserva({ ler: a => lerCronograma(a), arquivo: p.cronograma, snapshot: () => armazem.snapshot("cronogramas") })) }
      catch (e) { responder(res, 502, { erro: e.message }) }
      return true
    }

    // quadro branco (Excalidraw) do projeto: desenho, imagens coladas e cópias das 11h/16h
    if (a === "quadro" && b) {
      if (!c && req.method === "GET") {
        const r = await quadros.obter(b)
        if (r) responder(res, 200, r)
        else responder(res, 404, { erro: "Projeto ainda sem quadro" })
        return true
      }
      if (!c && req.method === "PUT") {
        const { elementos, fundo, versao, forcar } = await lerCorpo(req)
        responder(res, 200, await quadros.salvar(b, { elementos, fundo }, { versao, forcar: !!forcar }))
        return true
      }
      if (c === "imagens" && req.method === "GET") { responder(res, 200, await quadros.imagens(b)); return true }
      if (c === "imagem" && req.method === "POST") { responder(res, 201, await quadros.salvarImagem(b, await lerCorpo(req))); return true }
      if (c === "versoes" && req.method === "GET") { responder(res, 200, await quadros.versoes(b)); return true }
      responder(res, 405, { erro: "Método não suportado" })
      return true
    }

    return false
  }
}
