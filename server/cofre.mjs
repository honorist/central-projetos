// Cofre das credenciais dos sistemas que a Central acessa (SAP, Zeev, GreenDocs, EngV10).
// A senha fica protegida pelo Windows (DPAPI: só abre no usuário Windows de quem gravou,
// neste PC) num arquivo fora do OneDrive. Nunca volta para a tela; só entra no ambiente
// do coletor do sistema na hora da coleta. A senha vai para o PowerShell pelo ambiente do
// processo, nunca pela linha de comando.

import { execFile } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { obterConfig } from "./config.mjs"

// Sistemas "compartilhados" (só o Groq, pedido do usuário em 29/11/2026: a chave tem que valer nos dois PCs):
// gravados na pasta de dados da Central (OneDrive), em texto, porque a cifra do Windows só abre no PC que gravou.
// Nunca voltam para a tela. As outras senhas continuam só no PC.
export const ARQ_COMPARTILHADO = process.env.CENTRAL_COFRE_COMPARTILHADO
  ?? path.join(process.env.CENTRAL_DADOS ?? path.join(import.meta.dirname, "..", "dados"), "integracoes", "segredos-compartilhados.json")

export const ARQ_COFRE = process.env.CENTRAL_COFRE
  ?? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "CentralProjetos", "credenciais.json")

/** Campos de cada sistema e a variável de ambiente que o coletor (ou o MCP) lê. */
export const SISTEMAS_COFRE = {
  sap: {
    rotulo: "SAP",
    campos: [
      { chave: "usuario", rotulo: "Usuário", env: "SAP_USER" },
      { chave: "senha", rotulo: "Senha", env: "SAP_PASSWORD", secreto: true },
      { chave: "sistema", rotulo: "Sistema (SAP Logon)", env: "SAP_SYSTEM", opcional: true },
      { chave: "mandante", rotulo: "Mandante", env: "SAP_CLIENT", opcional: true },
    ],
    dica: "Sistema e mandante vazios: usa os do .env do MCP SAP. Só loga se não houver sessão aberta.",
  },
  zeev: {
    rotulo: "Zeev",
    campos: [
      { chave: "usuario", rotulo: "Usuário", env: "ZEEV_USER" },
      { chave: "senha", rotulo: "Senha", env: "ZEEV_PASS", secreto: true },
    ],
    dica: "Usada quando a sessão salva vence.",
  },
  greendocs: {
    rotulo: "GreenDocs",
    campos: [
      { chave: "email", rotulo: "E-mail", env: "GD_EMAIL" },
      { chave: "senha", rotulo: "Senha", env: "GD_PASSWORD", secreto: true },
    ],
  },
  engv10: {
    rotulo: "EngV10",
    campos: [
      { chave: "email", rotulo: "E-mail", env: "ENGV10_EMAIL" },
      { chave: "senha", rotulo: "Senha", env: "ENGV10_PASSWORD", secreto: true },
    ],
    dica: "O MCP do EngV10 no Claude também usa esta senha (reinicie o Claude depois de gravar).",
  },
  rainbow: {
    rotulo: "Rainbow",
    campos: [
      { chave: "usuario", rotulo: "Usuário", env: "RAINBOW_USER" },
      { chave: "senha", rotulo: "Senha", env: "RAINBOW_PASS", secreto: true },
    ],
    dica: "O coletor e o MCP do Rainbow no Claude usam esta senha (desde 29/11/2026). Vazio: os dois caem no .env do MCP.",
  },
  demandas: {
    rotulo: obterConfig().demandas.nome,
    campos: [
      { chave: "usuario", rotulo: "Usuário", env: "DEMANDAS_USER" },
      { chave: "senha", rotulo: "Senha", env: "DEMANDAS_PASS", secreto: true },
    ],
    dica: `Usada quando a sessão do sistema cai. O código da Cloudflare é pelo botão Entrar na ${obterConfig().demandas.nome} (aba ${obterConfig().demandas.nome}). O MCP de demandas do Claude também usa esta senha.`,
  },
  groq: {
    rotulo: "IA dos textos (Groq, grátis)",
    compartilhado: true,
    campos: [
      { chave: "chave", rotulo: "Chave de API", env: "GROQ_API_KEY", secreto: true },
      { chave: "modelo", rotulo: "Modelo", env: "GROQ_MODEL", opcional: true },
    ],
    dica: `Crie a chave em console.groq.com (menu API Keys). Modelo vazio: openai/gpt-oss-120b. Com a chave gravada, os textos da Central (Melhorar texto, ata, resumo do FAST, resposta de e-mail, ${obterConfig().demandas.nome}, texto da diretoria) usam o Groq; vazio, usam o Claude deste PC. Os textos vão para o Groq. Esta chave fica na pasta de dados da Central (OneDrive) e vale nos dois PCs.`,
  },
  backup: {
    rotulo: "Backup do cofre",
    campos: [
      { chave: "senha", rotulo: "Senha do backup (mín. 8)", env: "COFRE_BACKUP_SENHA", secreto: true },
    ],
    dica: "Com esta senha guardada, toda semana a Central salva uma cópia cifrada do cofre em %LOCALAPPDATA%\\CentralProjetos\\backups (fica as 8 últimas). Para restaurar em outro PC: \"Restaurar backup\" com esta senha. Anote-a fora do PC.",
  },
}

export const DIR_BACKUPS = path.join(path.dirname(ARQ_COFRE), "backups")
const SEMANA = 7 * 86400000

/** Backup semanal automático (precisa da senha de backup guardada no cofre); devolve o arquivo novo ou null. */
export async function backupSemanal(cofre, agora = Date.now()) {
  if (cofre.servidor) return null // credenciais nas variáveis do servidor: nada a copiar
  const env = await cofre.ambiente("backup").catch(() => ({}))
  if (!env.COFRE_BACKUP_SENHA) return null
  await fs.mkdir(DIR_BACKUPS, { recursive: true })
  const antigos = (await fs.readdir(DIR_BACKUPS)).filter(n => /^cofre-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort()
  const ultimo = antigos.at(-1)
  if (ultimo && agora - Date.parse(ultimo.slice(6, 16)) < SEMANA) return null
  const nome = `cofre-${new Date(agora).toISOString().slice(0, 10)}.json`
  await fs.writeFile(path.join(DIR_BACKUPS, nome), JSON.stringify(await cofre.exportar(env.COFRE_BACKUP_SENHA)))
  for (const velho of [...antigos, nome].slice(0, -8)) await fs.rm(path.join(DIR_BACKUPS, velho), { force: true })
  return path.join(DIR_BACKUPS, nome)
}

const SO_NO_AMBIENTE = "Neste servidor as senhas vêm das variáveis de ambiente (definido pelo servidor): troque a variável no painel do servidor."

/**
 * Cofre fora do Windows (servidor Linux): cada campo é a variável de ambiente dele (SISTEMAS_COFRE[...].env).
 * A tela vê só se está definido, nunca o valor; gravar, apagar e o backup recusam com mensagem clara.
 */
function cofreDoAmbiente(env) {
  const recusar = async () => { throw new Error(SO_NO_AMBIENTE) }
  async function ambiente(id) {
    const d = SISTEMAS_COFRE[id]
    if (!d) return {}
    return Object.fromEntries(d.campos.filter(c => env[c.env]).map(c => [c.env, env[c.env]]))
  }
  async function resumo() {
    return {
      arquivo: "variáveis de ambiente do servidor",
      servidor: true,
      sistemas: Object.entries(SISTEMAS_COFRE).filter(([id]) => id !== "backup").map(([id, d]) => {
        const campos = d.campos.map(c => ({ chave: c.chave, rotulo: c.rotulo, secreto: !!c.secreto, opcional: !!c.opcional, definido: !!env[c.env] }))
        return { id, rotulo: d.rotulo, campos, completo: campos.every(c => c.opcional || c.definido), salvoEm: null, servidor: true }
      }),
    }
  }
  return { servidor: true, resumo, ambiente, salvar: recusar, apagar: recusar, valores: recusar, exportar: recusar, importar: recusar }
}

const ps = (script, env) => new Promise((ok, falha) =>
  execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, ...env }, windowsHide: true, timeout: 30000 },
    (err, out, errOut) => (err ? falha(new Error(String(errOut || err.message).trim())) : ok(String(out)))))

const proteger = async senha => (await ps("ConvertTo-SecureString -String $env:CF_SENHA -AsPlainText -Force | ConvertFrom-SecureString", { CF_SENHA: senha })).trim()

/** Abre várias de uma vez (um PowerShell só); a que não abrir volta null. */
async function abrir(protegidas) {
  if (!protegidas.length) return []
  const env = Object.fromEntries(protegidas.map((p, i) => [`CF_${i}`, p]))
  // sai em base64 (UTF-8), uma por linha: a saída do PowerShell estraga acentos
  const out = await ps(`for ($i = 0; $i -lt ${protegidas.length}; $i++) {
    try { $s = ConvertTo-SecureString ([Environment]::GetEnvironmentVariable("CF_$i")); $t = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)); "ok:" + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($t)) } catch { "falhou" }
  }`, env)
  const linhas = out.split(/\r?\n/).filter(l => l.startsWith("ok:") || l === "falhou")
  return protegidas.map((_, i) => (linhas[i]?.startsWith("ok:") ? Buffer.from(linhas[i].slice(3), "base64").toString("utf8") : null))
}

export function criarCofre(arquivo = ARQ_COFRE, { compartilhado = ARQ_COMPARTILHADO, plataforma = process.platform, env = process.env } = {}) {
  // fora do Windows não há DPAPI: as credenciais vêm das variáveis de ambiente do servidor (só leitura)
  if (plataforma !== "win32") return cofreDoAmbiente(env)
  const ehComp = id => !!SISTEMAS_COFRE[id]?.compartilhado
  const lerDe = async arq => {
    try { return JSON.parse(await fs.readFile(arq, "utf8")).sistemas ?? {} } catch { return {} }
  }
  const gravarEm = async (arq, sistemas) => {
    await fs.mkdir(path.dirname(arq), { recursive: true })
    const tmp = `${arq}.${process.pid}.tmp`
    await fs.writeFile(tmp, JSON.stringify({ versao: 1, sistemas }, null, 1), "utf8")
    await fs.rename(tmp, arq)
  }
  // o do PC e o compartilhado juntos; cada sistema lido só do arquivo dele
  const ler = async () => {
    const pc = Object.fromEntries(Object.entries(await lerDe(arquivo)).filter(([id]) => !ehComp(id)))
    const comp = Object.fromEntries(Object.entries(await lerDe(compartilhado)).filter(([id]) => ehComp(id)))
    return { ...pc, ...comp }
  }
  const gravar = async sistemas => {
    const separa = comp => Object.fromEntries(Object.entries(sistemas).filter(([id]) => ehComp(id) === comp))
    const [pcAntes, compAntes] = [await lerDe(arquivo), await lerDe(compartilhado)]
    const pc = separa(false), comp = separa(true)
    if (JSON.stringify(pc) !== JSON.stringify(Object.fromEntries(Object.entries(pcAntes).filter(([id]) => !ehComp(id))))) await gravarEm(arquivo, pc)
    if (JSON.stringify(comp) !== JSON.stringify(Object.fromEntries(Object.entries(compAntes).filter(([id]) => ehComp(id))))) await gravarEm(compartilhado, comp)
  }
  const def = id => {
    const d = SISTEMAS_COFRE[id]
    if (!d) throw new Error(`Sistema sem credencial: ${id}`)
    return d
  }

  /** O que a tela mostra: quais campos estão gravados; a senha nunca sai daqui. */
  async function resumo() {
    const todos = await ler()
    return {
      arquivo,
      sistemas: Object.entries(SISTEMAS_COFRE).map(([id, d]) => {
        const g = todos[id] ?? {}
        const campos = d.campos.map(c => ({
          chave: c.chave, rotulo: c.rotulo, secreto: !!c.secreto, opcional: !!c.opcional, definido: !!g[c.chave],
          ...(c.secreto ? {} : { valor: g[c.chave] ?? "" }),
        }))
        return { id, rotulo: d.rotulo, dica: d.dica, campos, completo: campos.every(c => c.opcional || c.definido), salvoEm: g.salvoEm ?? null }
      }),
    }
  }

  /** Grava os campos enviados. Senha vazia = mantém a guardada; texto vazio = apaga o campo. */
  async function salvar(id, valores = {}) {
    const d = def(id)
    const todos = await ler()
    const g = { ...todos[id] }
    for (const c of d.campos) {
      const v = typeof valores[c.chave] === "string" ? valores[c.chave].trim() : undefined
      if (v === undefined) continue
      if (c.secreto) { if (v) g[c.chave] = d.compartilhado ? v : await proteger(v) } else if (v) g[c.chave] = v
      else delete g[c.chave]
    }
    g.salvoEm = new Date().toISOString()
    todos[id] = g
    await gravar(todos)
    return resumo()
  }

  async function apagar(id) {
    def(id)
    const todos = await ler()
    delete todos[id]
    await gravar(todos)
    return resumo()
  }

  /** Variáveis de ambiente do coletor do sistema; {} se não houver nada gravado. */
  async function ambiente(id) {
    const d = SISTEMAS_COFRE[id]
    if (!d) return {}
    const g = (await ler())[id]
    if (!g) return {}
    const secretos = d.campos.filter(c => c.secreto && g[c.chave] && !d.compartilhado)
    const abertas = await abrir(secretos.map(c => g[c.chave]))
    const env = {}
    for (const c of d.campos) if ((!c.secreto || d.compartilhado) && g[c.chave]) env[c.env] = g[c.chave]
    secretos.forEach((c, i) => {
      if (abertas[i] === null) throw new Error(`A senha do ${d.rotulo} guardada não abre neste usuário/PC. Grave de novo em Integrações > Senhas dos sistemas.`)
      env[c.env] = abertas[i]
    })
    return env
  }

  /** Os valores em texto ({ chave: valor }), para o backup cifrado; a senha só sai daqui cifrada pela rota de exportar. */
  async function valores(id) {
    const d = def(id)
    const env = await ambiente(id)
    return Object.fromEntries(d.campos.filter(c => env[c.env]).map(c => [c.chave, env[c.env]]))
  }

  /** Backup: todos os sistemas cifrados com AES-256-GCM, chave tirada da senha com scrypt. */
  async function exportar(senha) {
    if (!senha || senha.length < 8) throw new Error("Use uma senha de backup com pelo menos 8 caracteres.")
    const dados = {}
    for (const id of Object.keys(await ler())) if (SISTEMAS_COFRE[id]) dados[id] = await valores(id)
    const sal = crypto.randomBytes(16)
    const iv = crypto.randomBytes(12)
    const c = crypto.createCipheriv("aes-256-gcm", crypto.scryptSync(senha, sal, 32), iv)
    const cifrado = Buffer.concat([c.update(JSON.stringify(dados), "utf8"), c.final()])
    return { tipo: "central-cofre", versao: 1, criadoEm: new Date().toISOString(), sal: sal.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), dados: cifrado.toString("base64") }
  }

  async function importar(senha, arquivo) {
    if (arquivo?.tipo !== "central-cofre") throw new Error("Este arquivo não é um backup do cofre da Central.")
    let dados
    try {
      const d = crypto.createDecipheriv("aes-256-gcm", crypto.scryptSync(senha, Buffer.from(arquivo.sal, "base64"), 32), Buffer.from(arquivo.iv, "base64"))
      d.setAuthTag(Buffer.from(arquivo.tag, "base64"))
      dados = JSON.parse(Buffer.concat([d.update(Buffer.from(arquivo.dados, "base64")), d.final()]).toString("utf8"))
    } catch {
      throw new Error("Senha do backup errada (ou arquivo alterado).")
    }
    for (const [id, v] of Object.entries(dados)) if (SISTEMAS_COFRE[id]) await salvar(id, v)
    return resumo()
  }

  return { resumo, salvar, apagar, ambiente, valores, exportar, importar }
}
