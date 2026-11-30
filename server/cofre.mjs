// Cofre das credenciais dos sistemas que a Central acessa (SAP, Zeev, GreenDocs, EngV10).
// No Windows a senha fica protegida pelo Windows (DPAPI: só abre no usuário Windows de quem
// gravou, neste PC) num arquivo fora do OneDrive. Fora do Windows (servidor Linux) fica
// cifrada com AES-256-GCM por uma chave aleatória do próprio servidor (chave-cofre, na
// CENTRAL_LOCAL). Nunca volta para a tela; só entra no ambiente do coletor do sistema na
// hora da coleta. A senha vai para o PowerShell pelo ambiente do processo, nunca pela linha
// de comando.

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

/**
 * Onde ficam o cofre e a chave dele. Windows: o caminho de sempre (%LOCALAPPDATA%\CentralProjetos),
 * sem chave (quem protege é o DPAPI). Fora do Windows: os dois na CENTRAL_LOCAL, a mesma pasta do
 * segredo da sessão (no Railway, /data/local).
 */
export function caminhosCofre({ plataforma = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (plataforma === "win32") {
    return { arquivo: env.CENTRAL_COFRE ?? path.join(env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"), "CentralProjetos", "credenciais.json"), chave: null }
  }
  const local = env.CENTRAL_LOCAL ?? path.join(env.LOCALAPPDATA ?? home, "CentralProjetos")
  return { arquivo: env.CENTRAL_COFRE ?? path.join(local, "credenciais.json"), chave: path.join(local, "chave-cofre") }
}

export const ARQ_COFRE = caminhosCofre().arquivo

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
  // ponte PC e nuvem (30/11/2026): só no PC (soPc); no servidor nem aparece
  ponte: {
    rotulo: "Ponte com a nuvem",
    soPc: true,
    campos: [
      { chave: "url", rotulo: "Endereço da Central na nuvem", env: "CENTRAL_PONTE_URL" },
      { chave: "chave", rotulo: "Chave da ponte", env: "CENTRAL_PONTE_CHAVE", secreto: true },
      { chave: "topico", rotulo: "Tópico da campainha", env: "CENTRAL_PONTE_TOPICO", secreto: true },
    ],
    dica: "Gere a chave na Central da nuvem (Integrações > Ponte com o PC, só o master) e cole aqui o endereço dela (https://...), a chave e o tópico da campainha. Com os três guardados, este PC atende na hora o \"Atualizar\" clicado na nuvem (se estiver ligado) e manda para lá o resultado das coletas daqui. Sem clique, não conversa com a nuvem.",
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
  const env = await cofre.ambiente("backup").catch(() => ({}))
  if (!env.COFRE_BACKUP_SENHA) return null
  // fora do Windows a cópia fica só para o dono (no Windows, a pasta do perfil já é do usuário)
  const soDono = process.platform !== "win32"
  await fs.mkdir(DIR_BACKUPS, { recursive: true, ...(soDono ? { mode: 0o700 } : {}) })
  const antigos = (await fs.readdir(DIR_BACKUPS)).filter(n => /^cofre-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort()
  const ultimo = antigos.at(-1)
  if (ultimo && agora - Date.parse(ultimo.slice(6, 16)) < SEMANA) return null
  const nome = `cofre-${new Date(agora).toISOString().slice(0, 10)}.json`
  await fs.writeFile(path.join(DIR_BACKUPS, nome), JSON.stringify(await cofre.exportar(env.COFRE_BACKUP_SENHA)), soDono ? { mode: 0o600 } : undefined)
  if (soDono) await fs.chmod(path.join(DIR_BACKUPS, nome), 0o600) // o arquivo pode já existir com outro modo
  for (const velho of [...antigos, nome].slice(0, -8)) await fs.rm(path.join(DIR_BACKUPS, velho), { force: true })
  return path.join(DIR_BACKUPS, nome)
}

// ---------- fora do Windows: AES-256-GCM com a chave local do servidor ----------

const VERSAO_LINUX = 2
const CIFRA = "aes-256-gcm"
const DICA_BACKUP_LINUX = "Com esta senha guardada, toda semana a Central salva uma cópia cifrada do cofre na pasta local do servidor (backups, fica as 8 últimas). Para restaurar em outro lugar: \"Restaurar backup\" com esta senha. Anote-a fora do servidor."

/** Lê a chave (32 bytes em base64). null se o arquivo não existe; erro se existe e está estragado. Nunca põe a chave na mensagem. */
async function lerChave(arq) {
  let txt
  try {
    txt = (await fs.readFile(arq, "utf8")).trim()
  } catch (e) {
    if (e.code === "ENOENT") return null
    throw new Error(`Não deu para ler a chave do cofre (${path.basename(arq)}): ${e.code ?? "erro de leitura"}.`)
  }
  const chave = /^[A-Za-z0-9+/]{43}=$/.test(txt) ? Buffer.from(txt, "base64") : null
  if (chave?.length !== 32) throw new Error(`A chave do cofre (${path.basename(arq)}) está estragada: as senhas guardadas não abrem. Recoloque a chave certa ou apague as credenciais e grave de novo.`)
  return chave
}

/** Cria a chave uma vez só: grava num temporário (0600) e liga no nome final sem sobrescrever (se outro processo criou antes, vale a dele). */
async function criarChave(arq) {
  await fs.mkdir(path.dirname(arq), { recursive: true, mode: 0o700 })
  const tmp = `${arq}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`
  await fs.writeFile(tmp, crypto.randomBytes(32).toString("base64"), { mode: 0o600, flag: "wx" })
  try {
    await fs.link(tmp, arq)
  } catch (e) {
    if (e.code !== "EEXIST") throw new Error(`Não deu para criar a chave do cofre (${path.basename(arq)}): ${e.code ?? "erro de gravação"}.`)
  } finally {
    await fs.rm(tmp, { force: true })
  }
  return lerChave(arq)
}

const temCifrado = sistemas => Object.values(sistemas).some(g => g && Object.values(g).some(v => v && typeof v === "object"))
// o sistema e o campo entram na autenticação: a cifra de um campo copiada para outro não abre
const aad = (id, campo) => Buffer.from(`central-cofre:v${VERSAO_LINUX}:${id}:${campo}`, "utf8")

/** Proteção fora do Windows: cada segredo com IV próprio; adulterado ou com outra chave, não abre (falha fechado). */
function protecaoChaveLocal(arqChave) {
  return {
    async proteger(id, campo, valor, todos) {
      let chave = await lerChave(arqChave)
      if (!chave) {
        // sem chave e com senhas já cifradas: uma chave nova deixaria as antigas sem abrir para sempre
        if (temCifrado(todos)) throw new Error(`A chave do cofre (${path.basename(arqChave)}) sumiu: as senhas guardadas não abrem. Recoloque a chave ou apague as credenciais e grave de novo.`)
        chave = await criarChave(arqChave)
      }
      const iv = crypto.randomBytes(12)
      const c = crypto.createCipheriv(CIFRA, chave, iv)
      c.setAAD(aad(id, campo))
      const dado = Buffer.concat([c.update(valor, "utf8"), c.final()])
      return { iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), dado: dado.toString("base64") }
    },
    async abrir(id, itens) {
      if (!itens.length) return []
      const chave = await lerChave(arqChave)
      if (!chave) throw new Error(`A chave do cofre (${path.basename(arqChave)}) não existe: as senhas guardadas não abrem. Recoloque a chave ou apague as credenciais e grave de novo.`)
      return itens.map(({ campo, guardado }) => {
        try {
          if (!guardado || typeof guardado !== "object") return null
          const d = crypto.createDecipheriv(CIFRA, chave, Buffer.from(String(guardado.iv), "base64"), { authTagLength: 16 })
          d.setAAD(aad(id, campo))
          d.setAuthTag(Buffer.from(String(guardado.tag), "base64"))
          return Buffer.concat([d.update(Buffer.from(String(guardado.dado), "base64")), d.final()]).toString("utf8")
        } catch {
          return null
        }
      })
    },
    falha: d => `A senha do ${d.rotulo} guardada não abre com a chave deste servidor (chave trocada ou arquivo alterado). Grave de novo em Integrações > Senhas dos sistemas.`,
  }
}

// ---------- Windows: DPAPI pelo PowerShell ----------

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

const protecaoWindows = {
  proteger: (_id, _campo, valor) => proteger(valor),
  abrir: (_id, itens) => abrir(itens.map(i => i.guardado)),
  falha: d => `A senha do ${d.rotulo} guardada não abre neste usuário/PC. Grave de novo em Integrações > Senhas dos sistemas.`,
}

/** O sistema do cofre, só se for chave própria de SISTEMAS_COFRE (nada herdado do Object, como "constructor"). */
const sistemaGeral = id => (typeof id === "string" && Object.hasOwn(SISTEMAS_COFRE, id) ? SISTEMAS_COFRE[id] : null)
const ehCompartilhado = id => !!sistemaGeral(id)?.compartilhado

// uma gravação de cada vez por arquivo (leitura, mudança e escrita juntas), também entre cofres diferentes no mesmo processo
const travas = new Map()
async function comTravas(arqs, fn) {
  const chaves = [...new Set(arqs.map(a => path.resolve(a)))].sort()
  const anteriores = chaves.map(k => travas.get(k) ?? Promise.resolve())
  let soltar
  const minha = new Promise(ok => { soltar = ok })
  for (const k of chaves) travas.set(k, minha)
  await Promise.all(anteriores)
  try {
    return await fn()
  } finally {
    soltar()
    for (const k of chaves) if (travas.get(k) === minha) travas.delete(k)
  }
}

// sistemas compartilhados lidos do texto antigo (fora do Windows), ainda não levados para o cofre cifrado
const LEGADO = Symbol("legado")
// os que saíram do texto antigo nesta gravação (levados para o cofre ou apagados)
const SAIU_DO_TEXTO = Symbol("saiu-do-texto")

export function criarCofre(arquivo = ARQ_COFRE, { compartilhado = ARQ_COMPARTILHADO, plataforma = process.platform, env = process.env, chave } = {}) {
  // Windows: DPAPI, e os compartilhados (Groq) em texto na pasta de dados como sempre.
  // Fora dele: AES-256-GCM com a chave local do servidor para todos, e a variável de ambiente do campo, se houver, vence a gravada.
  const windows = plataforma === "win32"
  // sistema só do PC (a ponte) não existe no cofre do servidor
  const sistemaDe = id => { const d = sistemaGeral(id); return d && !(d.soPc && !windows) ? d : null }
  const protecao = windows ? protecaoWindows : protecaoChaveLocal(chave ?? caminhosCofre({ plataforma, env }).chave)
  const doAmbiente = c => !windows && !!env[c.env]
  const ehComp = id => windows && ehCompartilhado(id)
  /** Sistemas do arquivo; {} só se ele não existe. Qualquer outro problema falha fechado, sem mostrar o conteúdo. */
  const lerDe = async arq => {
    let txt
    try {
      txt = await fs.readFile(arq, "utf8")
    } catch (e) {
      if (e.code === "ENOENT") return {}
      throw new Error(`cofre ilegível (${path.basename(arq)}): não gravei nada`)
    }
    let j
    try { j = JSON.parse(txt) } catch { j = null }
    const sistemas = j && typeof j === "object" && !Array.isArray(j) ? (j.sistemas ?? {}) : null
    if (!sistemas || typeof sistemas !== "object" || Array.isArray(sistemas)) throw new Error(`cofre ilegível (${path.basename(arq)}): não gravei nada`)
    return sistemas
  }
  const gravarEm = async (arq, sistemas) => {
    // o arquivo do cofre fora do Windows: versão 2 (cifra própria) e só o dono lê
    const doServidor = !windows && arq === arquivo
    await fs.mkdir(path.dirname(arq), { recursive: true, ...(doServidor ? { mode: 0o700 } : {}) })
    const tmp = `${arq}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`
    try {
      await fs.writeFile(tmp, JSON.stringify({ versao: doServidor ? VERSAO_LINUX : 1, ...(doServidor ? { cifra: CIFRA } : {}), sistemas }, null, 1), { encoding: "utf8", flag: "wx", ...(doServidor ? { mode: 0o600 } : {}) })
      // a versão anterior fica em .bak antes da troca
      try {
        await fs.copyFile(arq, `${arq}.bak`)
        if (doServidor) await fs.chmod(`${arq}.bak`, 0o600)
      } catch (e) {
        if (e.code !== "ENOENT") throw e
      }
      await fs.rename(tmp, arq)
    } finally {
      await fs.rm(tmp, { force: true })
    }
  }
  // o do PC e o compartilhado juntos; cada sistema lido só do arquivo dele
  const ler = async () => {
    const lidoPc = await lerDe(arquivo)
    const lidoComp = await lerDe(compartilhado)
    const pc = Object.fromEntries(Object.entries(lidoPc).filter(([id]) => !ehComp(id)))
    const comp = Object.fromEntries(Object.entries(lidoComp).filter(([id]) => ehComp(id)))
    const todos = { ...pc, ...comp }
    // fora do Windows: o Groq antigo em texto ainda vale enquanto o cofre cifrado não tiver o dele
    const legado = new Set(windows ? [] : Object.keys(lidoComp).filter(id => ehCompartilhado(id) && !Object.hasOwn(lidoPc, id)))
    for (const id of legado) todos[id] = lidoComp[id]
    todos[LEGADO] = legado
    todos[SAIU_DO_TEXTO] = new Set()
    return todos
  }
  const gravar = async sistemas => {
    const legado = sistemas[LEGADO] ?? new Set()
    const separa = comp => Object.fromEntries(Object.entries(sistemas).filter(([id]) => ehComp(id) === comp && !legado.has(id)))
    const [pcAntes, compAntes] = [await lerDe(arquivo), await lerDe(compartilhado)]
    const pc = separa(false)
    if (JSON.stringify(pc) !== JSON.stringify(Object.fromEntries(Object.entries(pcAntes).filter(([id]) => !ehComp(id))))) await gravarEm(arquivo, pc)
    if (windows) {
      const comp = separa(true)
      if (JSON.stringify(comp) !== JSON.stringify(Object.fromEntries(Object.entries(compAntes).filter(([id]) => ehComp(id))))) await gravarEm(compartilhado, comp)
      return
    }
    // fora do Windows: depois de o cofre cifrado estar gravado, tira do texto antigo o que foi levado ou apagado
    const sair = [...(sistemas[SAIU_DO_TEXTO] ?? [])].filter(id => Object.hasOwn(compAntes, id))
    if (sair.length) await gravarEm(compartilhado, Object.fromEntries(Object.entries(compAntes).filter(([id]) => !sair.includes(id))))
  }
  const comTrava = fn => comTravas([arquivo, compartilhado], fn)
  const def = id => {
    const d = sistemaDe(id)
    if (!d) throw new Error(`Sistema sem credencial: ${id}`)
    return d
  }

  /** O que a tela mostra: quais campos estão gravados; a senha nunca sai daqui. */
  async function resumo() {
    const todos = await ler()
    return {
      arquivo,
      ...(windows ? {} : { cifra: CIFRA }),
      sistemas: Object.entries(SISTEMAS_COFRE).filter(([id]) => sistemaDe(id)).map(([id, d]) => {
        const g = todos[id] ?? {}
        const campos = d.campos.map(c => {
          // campo da variável de ambiente (fora do Windows): a tela diz "definido pelo servidor" e não mostra valor nenhum
          if (doAmbiente(c)) return { chave: c.chave, rotulo: c.rotulo, secreto: !!c.secreto, opcional: !!c.opcional, definido: true, servidor: true }
          return {
            chave: c.chave, rotulo: c.rotulo, secreto: !!c.secreto, opcional: !!c.opcional, definido: !!g[c.chave],
            ...(c.secreto ? {} : { valor: g[c.chave] ?? "" }),
          }
        })
        const dica = !windows && id === "backup" ? DICA_BACKUP_LINUX : d.dica
        return { id, rotulo: d.rotulo, dica, campos, completo: campos.every(c => c.opcional || c.definido), salvoEm: g.salvoEm ?? null }
      }),
    }
  }

  /**
   * Grava os campos enviados. Senha vazia = mantém a guardada; texto vazio = apaga o campo.
   * Campo que vem da variável de ambiente: vazio é ignorado; com valor, recusa (o restaurar do backup só pula).
   */
  /** Confere os campos enviados antes de ler ou gravar qualquer coisa. */
  function conferirCampos(id, valores, { pularDoAmbiente = false } = {}) {
    const d = def(id)
    if (!valores || typeof valores !== "object" || Array.isArray(valores)) throw new Error(`Valores inválidos para ${d.rotulo}.`)
    const lido = c => (Object.hasOwn(valores, c.chave) && typeof valores[c.chave] === "string" ? valores[c.chave].trim() : undefined)
    const presos = d.campos.filter(c => doAmbiente(c) && lido(c))
    if (presos.length && !pularDoAmbiente) {
      throw new Error(`${presos.map(c => c.rotulo).join(", ")} do ${d.rotulo} vem da variável de ambiente do servidor (${presos.map(c => c.env).join(", ")}): troque lá, não aqui.`)
    }
    return { d, lido }
  }

  /** Aplica os campos (já conferidos) em `todos`, sem gravar. */
  async function aplicar(todos, id, { d, lido }) {
    const g = { ...todos[id] }
    // Groq antigo em texto (fora do Windows): a primeira gravação cifra o que já estava lá e tira do texto
    if (todos[LEGADO]?.has(id)) {
      for (const c of d.campos) if (c.secreto && typeof g[c.chave] === "string" && g[c.chave]) g[c.chave] = await protecao.proteger(id, c.chave, g[c.chave], todos)
      todos[LEGADO].delete(id)
      todos[SAIU_DO_TEXTO].add(id)
    }
    for (const c of d.campos) {
      const v = lido(c)
      if (v === undefined || doAmbiente(c)) continue
      if (c.secreto) { if (v) g[c.chave] = ehComp(id) ? v : await protecao.proteger(id, c.chave, v, todos) } else if (v) g[c.chave] = v
      else delete g[c.chave]
    }
    g.salvoEm = new Date().toISOString()
    todos[id] = g
  }

  /**
   * Grava os campos enviados. Senha vazia = mantém a guardada; texto vazio = apaga o campo.
   * Campo que vem da variável de ambiente: vazio é ignorado; com valor, recusa.
   */
  async function salvar(id, valores = {}) {
    const conferido = conferirCampos(id, valores)
    await comTrava(async () => {
      const todos = await ler()
      await aplicar(todos, id, conferido)
      await gravar(todos)
    })
    return resumo()
  }

  async function apagar(id) {
    def(id)
    await comTrava(async () => {
      const todos = await ler()
      if (todos[LEGADO].has(id)) { todos[LEGADO].delete(id); todos[SAIU_DO_TEXTO].add(id) }
      delete todos[id]
      await gravar(todos)
    })
    return resumo()
  }

  /** Só o que está gravado no cofre, aberto ({ ENV: valor }); `pular` diz quais campos nem abrir. */
  async function abertos(id, pular = () => false) {
    const d = sistemaDe(id)
    if (!d) return {}
    const todos = await ler()
    const g = Object.hasOwn(todos, id) ? todos[id] : null
    if (!g) return {}
    // em texto: o compartilhado do Windows e o Groq antigo ainda não levado para o cofre cifrado
    const emTexto = ehComp(id) || todos[LEGADO].has(id)
    const secretos = d.campos.filter(c => c.secreto && g[c.chave] && !emTexto && !pular(c))
    const abertas = await protecao.abrir(id, secretos.map(c => ({ campo: c.chave, guardado: g[c.chave] })))
    const env = {}
    for (const c of d.campos) if ((!c.secreto || emTexto) && g[c.chave] && !pular(c)) env[c.env] = g[c.chave]
    secretos.forEach((c, i) => {
      if (abertas[i] === null) throw new Error(protecao.falha(d))
      env[c.env] = abertas[i]
    })
    return env
  }

  /** Variáveis de ambiente do coletor do sistema; {} se não houver nada gravado. Fora do Windows, a variável do servidor vence a gravada. */
  async function ambiente(id) {
    const d = sistemaDe(id)
    if (!d) return {}
    const saida = await abertos(id, doAmbiente)
    for (const c of d.campos) if (doAmbiente(c)) saida[c.env] = env[c.env]
    return saida
  }

  /** Os valores gravados em texto ({ chave: valor }), para o backup cifrado (sem os da variável de ambiente); a senha só sai daqui cifrada pela rota de exportar. */
  async function valores(id) {
    const d = def(id)
    const lidos = await abertos(id, doAmbiente)
    return Object.fromEntries(d.campos.filter(c => lidos[c.env]).map(c => [c.chave, lidos[c.env]]))
  }

  /** Backup: todos os sistemas cifrados com AES-256-GCM, chave tirada da senha com scrypt. */
  async function exportar(senha) {
    if (!senha || senha.length < 8) throw new Error("Use uma senha de backup com pelo menos 8 caracteres.")
    const dados = {}
    for (const id of Object.keys(await ler())) if (sistemaDe(id)) dados[id] = await valores(id)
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
      const d = crypto.createDecipheriv("aes-256-gcm", crypto.scryptSync(String(senha ?? ""), Buffer.from(String(arquivo.sal), "base64"), 32), Buffer.from(String(arquivo.iv), "base64"), { authTagLength: 16 })
      d.setAuthTag(Buffer.from(String(arquivo.tag), "base64"))
      dados = JSON.parse(Buffer.concat([d.update(Buffer.from(String(arquivo.dados), "base64")), d.final()]).toString("utf8"))
    } catch {
      throw new Error("Senha do backup errada (ou arquivo alterado).")
    }
    // confere tudo antes de gravar qualquer coisa: um item estranho recusa o backup inteiro
    if (!dados || typeof dados !== "object" || Array.isArray(dados)) throw new Error("Conteúdo do backup inválido.")
    // backup do PC restaurado no servidor: o que é só do PC (a ponte) fica de fora, sem recusar o resto
    const conferidos = Object.keys(dados).filter(id => !(sistemaGeral(id)?.soPc && !windows)).map(id => {
      const v = dados[id]
      const d = sistemaDe(id)
      if (!d || !v || typeof v !== "object" || Array.isArray(v) || d.campos.some(c => Object.hasOwn(v, c.chave) && typeof v[c.chave] !== "string")) {
        throw new Error("Conteúdo do backup inválido: um dos sistemas não é do cofre ou tem valor que não é texto.")
      }
      return [id, conferirCampos(id, v, { pularDoAmbiente: true })]
    })
    // e grava uma vez só
    await comTrava(async () => {
      const todos = await ler()
      for (const [id, conferido] of conferidos) await aplicar(todos, id, conferido)
      await gravar(todos)
    })
    return resumo()
  }

  return { resumo, salvar, apagar, ambiente, valores, exportar, importar }
}
