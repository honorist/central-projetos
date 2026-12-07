// Rotas de sistema, versões, cofre, auditoria, saúde, divisões e paradas.

import { spawn } from "node:child_process"
import path from "node:path"
import { usuarioAtual } from "../acesso-contexto.mjs"
import { historicoExecucoes, ultimasDuracoes } from "../atualizacao.mjs"
import { testarCredencial } from "../cofre-teste.mjs"
import { lerDivisoes, gravarDivisoes } from "../divisoes.mjs"
import { logar } from "../log.mjs"
import { gravarParadas, lerParadas } from "../paradas.mjs"
import { saude, serieDocsParados, serieSap } from "../series.mjs"
import { lerCorpo, responder } from "./http.mjs"
import { obterConfig } from "../config.mjs"
import { abrirSap } from "../sap-abrir.mjs"

let ultimoDiagnosticoVersoes = 0

export function criarRotasSistema({ DADOS, PORTA, armazem, auditoria, auditar, cofre, pcs, sessoes, nuvem = false, ponte = null, aoMudarCredencial = () => {} }) {
  return async function rotasSistema(req, res, url, { a, b, c }) {
    // menu Link rápido do topo (07/12/2026): abre o SAP logado neste PC (na nuvem, no PC pela ponte)
    if (a === "sap" && b === "abrir" && req.method === "POST") {
      const r = await abrirSap({ nuvem, ponte, ambiente: () => cofre.ambiente("sap") })
      responder(res, r.status, r.ok ? { ok: true, jaEstava: r.jaEstava } : { erro: r.erro })
      return true
    }

    if (a === "versoes" && req.method === "GET") {
      // é a rota mais chamada (a cada 10 s); quando demora, deixa no log quanto levou cada pasta
      const t0 = Date.now()
      const v = await armazem.versoes()
      if (Date.now() - t0 > 2000 && Date.now() - ultimoDiagnosticoVersoes > 600000) {
        ultimoDiagnosticoVersoes = Date.now() // a varredura por pasta também pesa no disco: no máximo uma a cada 10 min
        logar("aviso", "versoes", `demorou ${Date.now() - t0} ms`, { pastas: await armazem.tempoDasVersoes().catch(() => null) })
      }
      responder(res, 200, v)
      return true
    }

    // senhas dos sistemas (cofre do Windows; no Linux, cifrado com a chave do servidor): a tela grava e vê o que está guardado, nunca a senha
    if (a === "credenciais") {
      // ver o resumo é de todos; gravar, apagar, testar e o backup do cofre são só do master
      if (req.method !== "GET" && usuarioAtual()?.papel !== "master") { responder(res, 403, { erro: "Só o master mexe nas senhas dos sistemas" }); return true }
      try {
        if (req.method === "GET" && !b) { responder(res, 200, await cofre.resumo()); return true }
        if (req.method === "POST" && b === "exportar") {
          const arquivo = await cofre.exportar((await lerCorpo(req)).senha)
          auditar("cofre-backup")
          responder(res, 200, { arquivo })
          return true
        }
        if (req.method === "POST" && b === "importar") {
          const { senha, arquivo } = await lerCorpo(req)
          const r = await cofre.importar(senha, arquivo)
          auditar("cofre-restaurado")
          aoMudarCredencial(null) // o backup pode trazer qualquer sistema
          responder(res, 200, r)
          return true
        }
        if (req.method === "POST" && b && c === "testar") {
          const r = await testarCredencial(b, await cofre.ambiente(b))
          auditar("credencial-teste", { sistema: b, ok: r.ok })
          responder(res, 200, r)
          return true
        }
        if (req.method === "PUT" && b) {
          const r = await cofre.salvar(b, (await lerCorpo(req)).valores)
          auditar("credencial-gravada", { sistema: b })
          aoMudarCredencial(b)
          responder(res, 200, r)
          return true
        }
        if (req.method === "DELETE" && b) {
          const r = await cofre.apagar(b)
          auditar("credencial-apagada", { sistema: b })
          aoMudarCredencial(b)
          responder(res, 200, r)
          return true
        }
      } catch (e) {
        responder(res, 400, { erro: e.message })
        return true
      }
    }

    if (a === "auditoria" && req.method === "GET") { responder(res, 200, await auditoria.listar()); return true }
    if (a === "pcs" && req.method === "GET") { responder(res, 200, await pcs.listar()); return true }

    // o que este PC tem e o que falta para a Central rodar nele (só leitura; demora uns segundos)
    if (a === "diagnostico" && req.method === "GET") {
      const { diagnosticar } = await import("../../scripts/diagnostico.mjs")
      responder(res, 200, await diagnosticar({ dados: DADOS, cofre: await cofre.resumo().catch(() => null), porta: PORTA }))
      return true
    }

    if (a === "saude" && req.method === "GET") {
      responder(res, 200, await saude(armazem, historicoExecucoes(), ultimasDuracoes()))
      return true
    }
    // aviso de sessão caída (Zeev), conferido de hora em hora pelo servidor (29/11/2026)
    if (a === "sessoes" && req.method === "GET") { responder(res, 200, sessoes?.estado() ?? []); return true }
    // "Entrar" do aviso: abre o login manual do MCP do Zeev numa janela visível (quem digita é o usuário)
    if (a === "sessoes" && b === "zeev" && c === "entrar" && req.method === "POST") {
      const dir = process.env.ZEEV_MCP_DIR ?? obterConfig().mcps.zeev
      spawn(process.execPath, [path.join(dir, "login-manual.mjs")], { cwd: dir, stdio: "ignore", windowsHide: false, detached: true }).on("error", () => {}).unref()
      responder(res, 200, { iniciado: true })
      return true
    }
    // tendência da Hoje: documentos parados, um ponto por semana (29/11/2026)
    if (a === "series" && b === "greendocs" && req.method === "GET") {
      responder(res, 200, await serieDocsParados(armazem))
      return true
    }
    if (a === "series" && b === "sap" && req.method === "GET") {
      responder(res, 200, await serieSap(armazem))
      return true
    }

    // divisões das pessoas (tela Pessoas): a lista é editável; sem arquivo vale a padrão
    if (a === "divisoes") {
      const arq = path.join(DADOS, "divisoes.json")
      if (req.method === "GET") { responder(res, 200, { lista: lerDivisoes(arq) }); return true }
      if (req.method === "PUT") {
        try {
          const lista = await gravarDivisoes(arq, (await lerCorpo(req)).lista)
          auditar("divisoes", { lista })
          responder(res, 200, { lista })
        } catch (e) {
          responder(res, 400, { erro: e.message })
        }
        return true
      }
    }

    // paradas gerais de G1 e G2 (tela Hoje): GET o gravado; PUT { paradas, versao } (409 se o outro PC gravou depois)
    if (a === "paradas") {
      const arq = path.join(DADOS, "paradas.json")
      if (req.method === "GET") { responder(res, 200, lerParadas(arq)); return true }
      if (req.method === "PUT") {
        try {
          const { paradas, versao } = await lerCorpo(req)
          const r = await gravarParadas(arq, paradas, versao)
          auditar("paradas", { G1: r.G1, G2: r.G2 })
          responder(res, 200, r)
        } catch (e) {
          responder(res, e.codigo === 409 ? 409 : 400, { erro: e.message })
        }
        return true
      }
    }

    if (a === "integracoes") {
      if (b === "status") { responder(res, 200, await armazem.status()); return true }
      if (c === "historico") { responder(res, 200, await armazem.historico(b)); return true }
      responder(res, 200, await armazem.snapshot(b, url.searchParams.get("data") ?? "ultimo"))
      return true
    }

    return false
  }
}
