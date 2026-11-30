// "Testar" a senha guardada: só o login, nada mais. EngV10, GreenDocs e Zeev testam na hora
// (o Zeev num navegador escondido); o SAP precisa do SAP GUI, então o teste fica para a próxima coleta.

import { pathToFileURL } from "node:url"
import path from "node:path"
import { apiKeyEngv10 } from "../scripts/engv10-coletar.mjs" // chave web pública do EngV10, num lugar só
import { obterConfig } from "./config.mjs"

export async function testarCredencial(id, env) {
  if (id === "engv10") {
    if (!env.ENGV10_EMAIL || !env.ENGV10_PASSWORD) return { ok: false, mensagem: "Falta e-mail ou senha." }
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKeyEngv10()}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ email: env.ENGV10_EMAIL, password: env.ENGV10_PASSWORD, returnSecureToken: true }),
    })
    const j = await r.json().catch(() => ({}))
    return r.ok ? { ok: true, mensagem: `Login ok (${j.email}).` } : { ok: false, mensagem: `EngV10 recusou: ${j.error?.message ?? r.status}` }
  }
  if (id === "greendocs") {
    if (!env.GD_EMAIL || !env.GD_PASSWORD) return { ok: false, mensagem: "Falta e-mail ou senha." }
    const gd = await import(pathToFileURL(path.join(import.meta.dirname, "..", "scripts", "greendocs-projetos.mjs")).href)
    try {
      await gd.login(1, { email: env.GD_EMAIL, senha: env.GD_PASSWORD })
      return { ok: true, mensagem: "Login ok no GreenDocs." }
    } catch (e) {
      return { ok: false, mensagem: e.message }
    }
  }
  if (id === "zeev") {
    // login num navegador escondido e limpo (sem a sessão salva), pelo MCP do Zeev
    const mcp = process.env.ZEEV_MCP_DIR ?? obterConfig().mcps.zeev
    const { testarLogin } = await import(pathToFileURL(path.join(mcp, "session.mjs")).href)
    return testarLogin({ ZEEV_USER: env.ZEEV_USER, ZEEV_PASS: env.ZEEV_PASS })
  }
  if (id === "demandas") {
    if (!env.DEMANDAS_USER || !env.DEMANDAS_PASS) return { ok: false, mensagem: "Falta usuário ou senha." }
    const { criarDemandas } = await import("./demandas.mjs")
    return criarDemandas().testar(env)
  }
  if (id === "groq") {
    const { testarGroq } = await import("./ia.mjs")
    return testarGroq(env)
  }
  if (id === "ponte") {
    return { ok: null, mensagem: "A ponte se confere sozinha: veja o quadro Ponte com a nuvem, aqui em Integrações." }
  }
  if (id === "backup") {
    return env.COFRE_BACKUP_SENHA?.length >= 8
      ? { ok: true, mensagem: "Senha do backup guardada: a cópia semanal está ativa." }
      : { ok: false, mensagem: "A senha do backup precisa ter pelo menos 8 caracteres." }
  }
  return { ok: null, mensagem: "Este sistema abre navegador/SAP para logar: a senha é testada na próxima coleta (veja o resultado em Integrações)." }
}
