// Rotas de integrações externas: coleta, Outlook, GreenDocs, demandas, Alocados, EngV10 e Rainbow.

import crypto from "node:crypto"
import path from "node:path"
import { gravarAtomico } from "../armazem.mjs"
import { ehCpfBusca, lerConsultas } from "../../scripts/rainbow-consulta-gravar.mjs"
import { alterarCampos, alterarStatus, lerOs, opcoesPortal } from "../alocados-portal.mjs"
import { arquivoPedidoConsulta, estado as estadoAtualizacao, iniciar as iniciarAtualizacao, interromper as interromperAtualizacao } from "../atualizacao.mjs"
import { gravarContratosArquivo, lerContratosArquivo } from "../contratos-acompanhados.mjs"
import { anexo, lerEmail, rascunhoCobranca } from "../email.mjs"
import { gravarEquipeArquivo, lerEquipeArquivo } from "../equipe-status.mjs"
import { estadoOutlookAuto } from "../outlook-auto.mjs"
import { estadoSugestao, sugerir } from "../resposta.mjs"
import { melhorarParaDiretoria } from "../texto-diretoria.mjs"
import { ia, usoIa } from "../ia-padrao.mjs"
import { obterConfig } from "../config.mjs"
import { mesmaEstrutura, pedidoMelhorar, semTravessao } from "../ia.mjs"
import { enviarArquivo, lerCorpo, responder } from "./http.mjs"

/**
 * Valida a consulta única do Rainbow: contrato = 6 a 12 dígitos; pessoa = nome com 3+ letras ou CPF (11 dígitos).
 * Devolve {tipo, valor} ou {erro}. Exportado para teste.
 */
export function pedidoDeConsulta(corpo) {
  const tipo = corpo?.tipo, valor = String(corpo?.valor ?? "").trim()
  if (tipo === "contrato") {
    const n = valor.replace(/\D/g, "")
    return n.length >= 6 && n.length <= 12 ? { tipo, valor: n } : { erro: "Informe o número do contrato (6 a 12 dígitos)." }
  }
  if (tipo === "pessoa") {
    if (ehCpfBusca(valor)) return { tipo, valor: valor.replace(/\D/g, "") }
    if (/\d/.test(valor)) return { erro: "CPF precisa ter 11 dígitos; para nome, não use números." }
    const letras = (valor.normalize("NFD").match(/[a-z]/gi) ?? []).length
    return letras >= 3 && valor.length <= 80 ? { tipo, valor } : { erro: "Informe o nome (3 letras ou mais) ou o CPF." }
  }
  return { erro: "Tipo de consulta inválido." }
}

export function criarRotasIntegracoes({ DADOS, auditar, cofre, entrarGreendocs, arquivoGreendocs, resumosFast, demandas }) {
  return async function rotasIntegracoes(req, res, url, { a, b, c }) {
    if (a === "rascunho" && req.method === "POST") {
      try {
        const corpo = await lerCorpo(req)
        const r = await rascunhoCobranca(corpo)
        auditar("rascunho-outlook", { para: corpo.para, assunto: corpo.assunto })
        responder(res, 201, r)
      } catch (e) {
        responder(res, 502, { erro: e.message })
      }
      return true
    }

    if (a === "email" && b && req.method === "GET") {
      try {
        if (c !== "anexo") { responder(res, 200, await lerEmail(b)); return true }
        const nome = url.searchParams.get("nome") ?? ""
        const { arquivo, tipo, inline } = await anexo(b, nome)
        await enviarArquivo(res, arquivo, tipo, { inline })
      } catch (e) {
        responder(res, 502, { erro: e.message })
      }
      return true
    }

    // IA dos textos (29/11/2026): qual responde (Groq ou Claude) e o "Melhorar texto" das janelas de e-mail.
    // Só devolve a sugestão; o usuário aceita na tela. Se a IA mexer nas tabelas, fica o texto original.
    if (a === "ia" && b === "qual" && req.method === "GET") { responder(res, 200, await ia.qual()); return true }
    if (a === "ia" && b === "uso" && req.method === "GET") { responder(res, 200, { ...(await ia.qual()), ...(await usoIa.resumo()) }); return true }
    if (a === "ia" && b === "melhorar" && req.method === "POST") {
      try {
        const { html } = await lerCorpo(req)
        if (typeof html !== "string" || !html.trim()) { responder(res, 400, { erro: "Sem texto para melhorar." }); return true }
        if (html.length > 60000) { responder(res, 400, { erro: "Texto longo demais para a IA." }); return true }
        const r = await ia.perguntarTarefa("cobranca", pedidoMelhorar(html), 120000, { temperatura: 0.9 })
        const novo = semTravessao(r.texto)
        if (!mesmaEstrutura(html, novo)) { responder(res, 502, { erro: "A IA mexeu nas tabelas do e-mail; mantive o texto original." }); return true }
        responder(res, 200, { html: novo, motor: r.motor, ...(r.motor === "groq" ? { modelo: (await ia.qual()).modelo } : {}) })
      } catch (e) {
        responder(res, 502, { erro: e.message })
      }
      return true
    }

    // "Melhorar para diretoria" do report da Gestão FEL: só devolve a sugestão (o usuário aceita na tela)
    if (a === "texto" && b === "diretoria" && req.method === "POST") {
      try {
        responder(res, 200, await melhorarParaDiretoria(await lerCorpo(req)))
      } catch (e) {
        responder(res, /inválido|Escreva|longo/.test(e.message) ? 400 : 502, { erro: e.message })
      }
      return true
    }

    if (a === "resposta" && b) {
      if (req.method === "POST") { responder(res, 202, await sugerir(b)); return true }
      responder(res, 200, estadoSugestao(b))
      return true
    }

    if (a === "atualizar") {
      if (req.method === "GET") { responder(res, 200, estadoAtualizacao()); return true }
      if (req.method === "POST" && b) {
        try {
          responder(res, 202, iniciarAtualizacao(b))
        } catch (e) {
          // fila da ponte cheia: 429 (ErroPonte); tarefa desconhecida: 409
          responder(res, e.status === 429 ? 429 : 409, { erro: e.message })
        }
        return true
      }
      if (req.method === "DELETE" && b) {
        // tira da fila ou, se já começou, interrompe (encerra o coletor; fica o dado anterior)
        if (await interromperAtualizacao(b)) responder(res, 200, estadoAtualizacao())
        else responder(res, 409, { erro: "Não está rodando nem na fila." })
        return true
      }
    }

    if (a === "outlook-auto" && req.method === "GET") { responder(res, 200, estadoOutlookAuto()); return true }

    // sistema de demandas (quadro de notas): entrar (janela de login), sessão, demanda nova (já confirmada na tela), vínculos
    if (a === "demandas") {
      try {
        if (req.method === "POST" && b === "entrar") { auditar("demandas-entrar"); responder(res, 200, demandas.entrar()); return true }
        if (req.method === "GET" && b === "sessao") {
          responder(res, 200, { ...(await demandas.sessao(await cofre.ambiente("demandas"))), janelaAberta: demandas.aberto() })
          return true
        }
        if (req.method === "POST" && b === "demandas" && !c) {
          const r = await demandas.criarDemanda(await cofre.ambiente("demandas"), await lerCorpo(req))
          if (r.criada) auditar("demandas-demanda-criada", { codigo: r.demanda?.codigo, titulo: r.demanda?.titulo })
          responder(res, 200, r)
          return true
        }
        // edição de demanda já criada: GET detalhe, PUT prévia/gravação, POST melhorar (Claude, não grava)
        if (b === "demandas" && c) {
          const env = await cofre.ambiente("demandas")
          const melhorar = url.pathname.split("/").map(decodeURIComponent)[5] === "melhorar"
          if (req.method === "GET" && !melhorar) { responder(res, 200, await demandas.detalhe(env, c)); return true }
          if (req.method === "POST" && melhorar) { responder(res, 200, await demandas.melhorar(await lerCorpo(req))); return true }
          if (req.method === "PUT" && !melhorar) {
            const r = await demandas.editarDemanda(env, c, await lerCorpo(req))
            if (r.editada) auditar("demandas-demanda-editada", { codigo: c, campos: r.mudancas.map(x => x.campo) })
            responder(res, 200, r)
            return true
          }
        }
        if (req.method === "GET" && b === "vinculos") { responder(res, 200, await demandas.lerVinculos()); return true }
        if (req.method === "PUT" && b === "vinculos") {
          const { demandaId, projetoId } = await lerCorpo(req)
          responder(res, 200, await demandas.gravarVinculo(demandaId, projetoId))
          return true
        }
      } catch (e) {
        responder(res, 400, { erro: e.message })
        return true
      }
    }

    if (a === "resumo-fast" && b) {
      try {
        if (req.method === "GET") { responder(res, 200, await resumosFast.guardado(b)); return true }
        if (req.method === "POST") { responder(res, 200, await resumosFast.resumir(b, url.searchParams.get("refazer") === "1")); return true }
      } catch (e) {
        responder(res, 502, { erro: e.message })
        return true
      }
    }

    // procura um documento no GreenDocs pelo número, para ligar um termo antigo à mão (janela do termo, tela Hoje)
    if (a === "greendocs" && b === "termo" && req.method === "GET") {
      const texto = (url.searchParams.get("texto") ?? "").trim()
      if (texto.length < 5) { responder(res, 400, { erro: `Digite o número do documento (ex.: 000-U-${obterConfig().empresa.codigoDocumento}-0001)` }); return true }
      try {
        try { responder(res, 200, await (await entrarGreendocs()).documentosPorNumero(texto)) }
        catch { responder(res, 200, await (await entrarGreendocs(true)).documentosPorNumero(texto)) }
      } catch (e) {
        responder(res, 502, { erro: `O GreenDocs não respondeu: ${e.message}` })
      }
      return true
    }

    // PDF/arquivo do documento do GreenDocs, para abrir dentro da Central
    if (a === "greendocs" && b === "arquivo" && /^\d+$/.test(c ?? "") && req.method === "GET") {
      try {
        const { nome, tipo, corpo } = await arquivoGreendocs(Number(c))
        res.writeHead(200, { "Content-Type": tipo, "Cache-Control": "private, max-age=600", "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(nome)}` })
        res.end(corpo)
      } catch (e) {
        responder(res, 502, { erro: e.message })
      }
      return true
    }

    if (a === "contratos-acompanhados") {
      const arq = path.join(DADOS, "contratos-acompanhados.json")
      if (req.method === "GET") { responder(res, 200, { lista: await lerContratosArquivo(arq) }); return true }
      if (req.method === "PUT") {
        try { responder(res, 200, { lista: await gravarContratosArquivo(arq, await lerCorpo(req)) }) }
        catch (e) { responder(res, 400, { erro: e.message }) }
        return true
      }
    }

    // contratos avulsos só para verificar no Rainbow (tela Terceiros); rainbow-excluidos: tirados da verificação
    if (a === "rainbow-avulsos" || a === "rainbow-excluidos") {
      const arq = path.join(DADOS, `${a}.json`)
      if (req.method === "GET") { responder(res, 200, { lista: (await lerContratosArquivo(arq)) ?? [] }); return true }
      if (req.method === "PUT") {
        try { responder(res, 200, { lista: await gravarContratosArquivo(arq, await lerCorpo(req)) }) }
        catch (e) { responder(res, 400, { erro: e.message }) }
        return true
      }
    }

    // consulta única no Rainbow (tela Terceiros, 07/12/2026): um contrato ou uma pessoa (nome ou CPF), sem entrar
    // na lista. A busca vai num arquivo de pedido (o CPF não vai na linha de comando, no rótulo nem no log).
    if (a === "rainbow-consulta" && req.method === "POST") {
      const r = pedidoDeConsulta(await lerCorpo(req).catch(() => ({})))
      if (r.erro) { responder(res, 400, { erro: r.erro }); return true }
      const id = crypto.randomBytes(6).toString("hex")
      await gravarAtomico(arquivoPedidoConsulta(id), { id, ...r })
      try { responder(res, 202, { id, tarefa: `rainbow-consulta:${id}`, ...iniciarAtualizacao(`rainbow-consulta:${id}`) }) }
      catch (e) { responder(res, e.status === 429 ? 429 : 409, { erro: e.message }) }
      return true
    }
    if (a === "rainbow-consultas") {
      const arq = path.join(DADOS, "rainbow-consultas.json")
      if (req.method === "GET") { responder(res, 200, { lista: await lerConsultas(arq) }); return true }
      if (req.method === "DELETE" && b) {
        const lista = (await lerConsultas(arq)).filter(x => x.id !== b)
        await gravarAtomico(arq, lista)
        responder(res, 200, { lista })
        return true
      }
    }

    // lista de nomes do Status Engenharia (quem entra no slide de segunda): editável na tela
    if (a === "equipe-status") {
      const arq = path.join(DADOS, "equipe-status.json")
      if (req.method === "GET") { responder(res, 200, await lerEquipeArquivo(arq)); return true }
      if (req.method === "PUT") {
        try { responder(res, 200, await gravarEquipeArquivo(arq, await lerCorpo(req))) }
        catch (e) { responder(res, 400, { erro: e.message }) }
        return true
      }
    }

    // portal dos Alocados: leitura ao vivo da OS e das listas (para a tela de edição)
    if (a === "alocados" && b === "opcoes" && !c && req.method === "GET") {
      try { responder(res, 200, await opcoesPortal()) } catch (e) { responder(res, 502, { erro: e.message }) }
      return true
    }
    if (a === "alocados" && b && !c && req.method === "GET") {
      try { responder(res, 200, await lerOs(b)) } catch (e) { responder(res, 502, { erro: e.message }) }
      return true
    }
    // escrita no portal dos Alocados: campos de uma OS, revisados e confirmados na tela ("de -> para")
    if (a === "alocados" && b && c === "campos" && req.method === "POST") {
      try {
        const r = await alterarCampos(b, await lerCorpo(req))
        if (!r.semMudanca) auditar("alocados-campos", { os: b, mudancas: r.mudancas })
        responder(res, 200, r)
      } catch (e) {
        responder(res, /inválid|AAAA|0 a 100/.test(e.message) ? 400 : 502, { erro: e.message })
      }
      return true
    }
    // escrita no portal dos Alocados: status de uma OS, confirmado na tela
    if (a === "alocados" && b && c === "status" && req.method === "POST") {
      try {
        const { status: para } = await lerCorpo(req)
        const r = await alterarStatus(b, para)
        auditar("alocados-status", { os: b, de: r.de, para })
        responder(res, 200, r)
      } catch (e) {
        responder(res, 502, { erro: e.message })
      }
      return true
    }

    return false
  }
}
