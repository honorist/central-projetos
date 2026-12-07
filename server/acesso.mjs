// Núcleo do acesso: usuários, senhas (scrypt), sessões assinadas (HMAC) e bloqueio por tentativas.
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { logar as logarPadrao } from "./log.mjs"

const SESSAO_MS = 30 * 24 * 60 * 60 * 1000
const SENHA_MIN = 8
const MAX_ERROS = 5
const ESPERA_MS = 15 * 60 * 1000
const MSG_LOGIN = "E-mail ou senha não conferem"
const SEGREDO_MIN = 20
const MSG_LEITURA = "Não deu para ler os usuários"
const CONFERE_MS = 5000 // de quanto em quanto a cópia em memória dos usuários confere o arquivo
const CONFERE_PRAZO_MS = 5000 // conferência que demora mais que isso desiste e fica a cópia em memória

const dormir = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const removerSilencioso = arq => {
  try {
    fs.unlinkSync(arq)
  } catch {
    // já não existe
  }
}

// rename pode falhar por instantes no Windows (antivírus, OneDrive): tenta de novo
function renomear(de, para) {
  for (let i = 1; ; i++) {
    try {
      fs.renameSync(de, para)
      return
    } catch (e) {
      if (i >= 5 || (e.code !== "EPERM" && e.code !== "EBUSY")) throw e
      dormir(100)
    }
  }
}

export class ErroAcesso extends Error {
  constructor(status, mensagem) {
    super(mensagem)
    this.name = "ErroAcesso"
    this.status = status
  }
}

export function hashSenha(senha) {
  const sal = crypto.randomBytes(16)
  const hash = crypto.scryptSync(senha, sal, 64)
  return { sal: sal.toString("base64"), hash: hash.toString("base64") }
}

export function conferirSenha(senha, { sal, hash }) {
  const esperado = Buffer.from(hash, "base64")
  const obtido = crypto.scryptSync(senha, Buffer.from(sal, "base64"), esperado.length)
  return obtido.length === esperado.length && crypto.timingSafeEqual(obtido, esperado)
}

const b64u = buf => Buffer.from(buf).toString("base64url")
const hmac = (texto, segredo) => crypto.createHmac("sha256", segredo).update(texto).digest()

export function assinarSessao(payload, segredo) {
  const corpo = b64u(JSON.stringify(payload))
  return `${corpo}.${b64u(hmac(corpo, segredo))}`
}

export function lerSessao(token, segredo, agoraMs) {
  if (typeof token !== "string") return null
  const partes = token.split(".")
  if (partes.length !== 2) return null
  const [corpo, assinatura] = partes
  const esperada = hmac(corpo, segredo)
  // compara o texto da assinatura com a forma canônica, sem aceitar variações de base64
  const recebida = Buffer.from(assinatura)
  const canonica = Buffer.from(b64u(esperada))
  if (recebida.length !== canonica.length || !crypto.timingSafeEqual(recebida, canonica)) return null
  try {
    const p = JSON.parse(Buffer.from(corpo, "base64url").toString("utf8"))
    if (typeof p?.u !== "string" || typeof p.v !== "number" || typeof p.exp !== "number") return null
    if (p.exp <= agoraMs) return null
    // c: a escolha de "continuar conectado" no login (só existe nas sessões novas)
    return { u: p.u, v: p.v, exp: p.exp, ...(typeof p.c === "boolean" ? { c: p.c } : {}) }
  } catch {
    return null
  }
}

/** Pasta local da Central, fora do OneDrive (CENTRAL_LOCAL; no Railway, no volume): segredos da sessão e da ponte. */
export const pastaLocal = () => process.env.CENTRAL_LOCAL ?? path.join(process.env.LOCALAPPDATA ?? os.homedir(), "CentralProjetos")

export function segredosLocais(dir) {
  const pasta = dir ?? pastaLocal()
  fs.mkdirSync(pasta, { recursive: true })
  const ler = nome => {
    const arq = path.join(pasta, nome)
    const lido = () => {
      try {
        return fs.readFileSync(arq, "utf8").trim()
      } catch {
        return ""
      }
    }
    const atual = lido()
    if (atual.length >= SEGREDO_MIN) return atual
    // ausente, vazio ou curto: gera de novo, gravando por tmp e rename
    const novo = crypto.randomBytes(32).toString("base64url")
    const tmp = `${arq}.${process.pid}.tmp`
    try {
      fs.writeFileSync(tmp, novo)
      renomear(tmp, arq)
    } catch (e) {
      removerSilencioso(tmp)
      throw e
    }
    const conferido = lido()
    if (conferido.length < SEGREDO_MIN) throw new Error(`Não deu para gravar o segredo ${nome}`)
    return conferido
  }
  return { segredo: ler("segredo-sessao"), tokenInterno: ler("token-interno") }
}

const normalizarEmail = e => String(e ?? "").trim().toLowerCase()

function exigirSenha(senha) {
  if (typeof senha !== "string" || senha.length < SENHA_MIN) {
    throw new ErroAcesso(400, `A senha precisa ter pelo menos ${SENHA_MIN} caracteres`)
  }
}

/** Telas do menu (ids de src/App.tsx), na ordem do menu: o que o master pode liberar para cada usuário (03/12/2026). */
export const ABAS_CENTRAL = Object.freeze(["hoje", "projetos", "estudos", "documentos", "status", "zeev", "financeiro", "terceiros", "demandas", "alocados", "orientacoes", "tarefas", "reunioes", "integracoes"])
/** Papéis que a tela Usuários cria ou troca (o master só nasce pelo criarMaster). */
export const PAPEIS_CRIAVEIS = Object.freeze(["editor", "leitor"])

function exigirPapel(papel) {
  if (!PAPEIS_CRIAVEIS.includes(papel)) throw new ErroAcesso(400, "Papel inválido")
}

/** Telas liberadas: sem repetição e na ordem do menu; null/undefined = todas. */
function normalizarAbas(abas) {
  if (abas === undefined || abas === null) return undefined
  if (!Array.isArray(abas)) throw new ErroAcesso(400, "Telas inválidas")
  const fora = abas.find(a => !ABAS_CENTRAL.includes(a))
  if (fora !== undefined) throw new ErroAcesso(400, `Tela desconhecida: ${fora}`)
  if (!abas.length) throw new ErroAcesso(400, "Escolha pelo menos uma tela")
  return ABAS_CENTRAL.filter(a => abas.includes(a))
}

function publico(u) {
  const { sal: _sal, hash: _hash, sessaoVersao: _v, senhaDesde: _d, ...resto } = u
  return { ...resto, podeComprarZeev: u.papel === "master" || u.podeComprarZeev === true }
}

export function criarAcesso({ dados, segredo, agora = Date.now, logar = logarPadrao }) {
  const arquivo = path.join(dados, "acesso", "usuarios.json")
  const erros = new Map() // email -> { n, ate, desde } (desde = quando o bloqueio começou)
  const falso = hashSenha("senha-falsa-para-igualar-o-tempo")

  const carregar = () => {
    let texto
    try {
      texto = fs.readFileSync(arquivo, "utf8")
    } catch (e) {
      if (e.code === "ENOENT") return []
      logar("erro", "acesso", `usuarios.json ilegível: ${e.message}`, { arquivo })
      throw new Error(MSG_LEITURA)
    }
    try {
      const j = JSON.parse(texto)
      if (!Array.isArray(j?.usuarios)) throw new Error("formato inesperado")
      return j.usuarios
    } catch (e) {
      // o detalhe (que pode trazer um pedaço do arquivo) fica só no log do servidor
      logar("erro", "acesso", `usuarios.json ilegível: ${e.message}`, { arquivo })
      throw new Error(MSG_LEITURA)
    }
  }
  // Cópia em memória para os pedidos (usuarioDaSessao, estado, listar): o arquivo fica no OneDrive e uma
  // leitura síncrona por pedido travaria o servidor com o disco lento. Carrega uma vez (síncrono, e se falhar
  // lança: nunca vira "sem usuários"), quem grava atualiza a cópia, e no máximo a cada 5 s uma conferência
  // assíncrona da data do arquivo pega o que o outro PC gravou. Se a conferência falha ou demora, fica a
  // última cópia boa. Quem grava sempre relê o disco antes, para não perder mudança do outro PC.
  let cache = null // { usuarios, marca, conferidoEm }
  let geracao = 0 // sobe a cada gravação deste processo: uma releitura que começou antes é descartada
  let revalidando = null
  const marcaDe = st => (st ? `${st.mtimeMs}:${st.size}` : null)
  const guardar = usuarios => {
    let st = null
    try { st = fs.statSync(arquivo) } catch { /* ainda não existe */ }
    geracao++
    cache = { usuarios, marca: marcaDe(st), conferidoEm: agora() }
  }
  const comPrazo = (p, ms) => {
    let t
    return Promise.race([p, new Promise((_, falha) => { t = setTimeout(() => falha(new Error("disco lento")), ms); t.unref?.() })]).finally(() => clearTimeout(t))
  }
  const revalidar = () => {
    const minha = geracao
    return (async () => {
      const st = await comPrazo(fs.promises.stat(arquivo), CONFERE_PRAZO_MS).catch(() => undefined)
      // sumiu, lento ou erro: fica a última cópia boa
      if (!st || marcaDe(st) === cache.marca) return
      const texto = await comPrazo(fs.promises.readFile(arquivo, "utf8"), CONFERE_PRAZO_MS)
      const j = JSON.parse(texto)
      if (!Array.isArray(j?.usuarios)) throw new Error("formato inesperado")
      if (minha === geracao) cache = { usuarios: j.usuarios, marca: marcaDe(st), conferidoEm: agora() }
    })().catch(() => { /* arquivo ilegível agora: fica a última cópia boa */ })
  }
  const emMemoria = () => {
    if (!cache) guardar(carregar())
    else if (agora() - cache.conferidoEm >= CONFERE_MS && !revalidando) {
      cache.conferidoEm = agora()
      revalidando = revalidar().finally(() => { revalidando = null })
    }
    return cache.usuarios
  }

  const gravar = usuarios => {
    fs.mkdirSync(path.dirname(arquivo), { recursive: true })
    const tmp = `${arquivo}.${process.pid}.tmp`
    try {
      fs.writeFileSync(tmp, JSON.stringify({ usuarios }, null, 2))
      renomear(tmp, arquivo)
    } catch (e) {
      removerSilencioso(tmp)
      throw e
    }
    guardar(usuarios)
  }
  const achar = (usuarios, id) => {
    const u = usuarios.find(x => x.id === id)
    if (!u) throw new ErroAcesso(404, "Usuário não encontrado")
    return u
  }
  const token = (u, continuar) => assinarSessao({ u: u.id, v: u.sessaoVersao, exp: agora() + SESSAO_MS, c: continuar === true }, segredo)
  /** Grava o hash novo e a hora da troca (senhaDesde tira o bloqueio de tentativas, até de outro processo). */
  const definirSenha = (u, senha) => Object.assign(u, hashSenha(senha), { senhaDesde: new Date(agora()).toISOString() })
  const novoUsuario = ({ email, nome, senha }, papel, trocarSenha) => {
    const e = normalizarEmail(email)
    if (!e) throw new ErroAcesso(400, "Informe o e-mail")
    exigirSenha(senha)
    return {
      id: crypto.randomUUID(),
      email: e,
      nome: String(nome ?? "").trim() || e,
      papel,
      ativo: true,
      trocarSenha,
      criadoEm: new Date(agora()).toISOString(),
      ...hashSenha(senha),
      senhaDesde: new Date(agora()).toISOString(),
      sessaoVersao: 0,
    }
  }

  return {
    estado: () => ({ temMaster: emMemoria().some(u => u.papel === "master") }),

    /** Espera a conferência do arquivo em andamento (testes). */
    aguardarRevalidacao: () => revalidando ?? Promise.resolve(),

    criarMaster({ email, nome, senha }) {
      const usuarios = carregar()
      if (usuarios.some(u => u.papel === "master")) throw new ErroAcesso(403, "Já existe um master")
      if (usuarios.some(u => u.email === normalizarEmail(email))) throw new ErroAcesso(409, "Já existe um usuário com esse e-mail")
      const u = novoUsuario({ email, nome, senha }, "master", false)
      gravar([...usuarios, u])
      return publico(u)
    },

    /** continuar: a escolha do login, guardada na sessão (a troca de senha repete o mesmo cookie). */
    entrar(email, senha, continuar = false) {
      const e = normalizarEmail(email)
      const t = agora()
      let reg = erros.get(e)
      if (reg && reg.ate > t) {
        // a senha foi redefinida depois do bloqueio (pela tela ou pelo terminal, que é outro processo): libera
        const desde = Date.parse(carregar().find(x => x.email === e)?.senhaDesde ?? "")
        if (desde > reg.desde) {
          erros.delete(e)
          reg = undefined
        } else {
          throw new ErroAcesso(429, `Muitas tentativas. Tente de novo em ${Math.ceil((reg.ate - t) / 60000)} min`)
        }
      }
      const usuarios = carregar()
      const u = usuarios.find(x => x.email === e)
      const ok = conferirSenha(String(senha ?? ""), u ?? falso) && !!u && u.ativo
      if (!ok) {
        const n = (reg && reg.ate <= t && reg.n >= MAX_ERROS ? 0 : reg?.n ?? 0) + 1
        erros.set(e, n >= MAX_ERROS ? { n, ate: t + ESPERA_MS, desde: t } : { n, ate: 0 })
        throw new ErroAcesso(401, MSG_LOGIN)
      }
      erros.delete(e)
      u.ultimoAcesso = new Date(t).toISOString()
      gravar(usuarios)
      return { usuario: publico(u), token: token(u, continuar) }
    },

    usuarioDaSessao(tk) {
      const p = lerSessao(tk, segredo, agora())
      if (!p) return null
      const u = emMemoria().find(x => x.id === p.u)
      if (!u || !u.ativo || u.sessaoVersao !== p.v) return null
      return publico(u)
    },

    /** Se a sessão foi aberta com "continuar conectado" (fica fora do usuário público). */
    continuarDaSessao(tk) {
      return lerSessao(tk, segredo, agora())?.c === true
    },

    listar: () => emMemoria().map(publico),

    criarUsuario({ email, nome, senha, papel = "editor", abas, podeComprarZeev = false }) {
      exigirPapel(papel)
      const abasOk = normalizarAbas(abas)
      const usuarios = carregar()
      if (usuarios.some(u => u.email === normalizarEmail(email))) throw new ErroAcesso(409, "Já existe um usuário com esse e-mail")
      const u = novoUsuario({ email, nome, senha }, papel, true)
      if (abasOk) u.abas = abasOk
      u.podeComprarZeev = podeComprarZeev === true
      gravar([...usuarios, u])
      return publico(u)
    },

    alterarUsuario(id, { nome, ativo, senhaNova, papel, abas, podeComprarZeev } = {}) {
      const usuarios = carregar()
      const u = achar(usuarios, id)
      if (papel !== undefined) {
        if (u.papel === "master") throw new ErroAcesso(400, "O papel do master não muda")
        exigirPapel(papel)
      }
      const abasOk = abas === undefined ? undefined : normalizarAbas(abas)
      if (podeComprarZeev !== undefined && typeof podeComprarZeev !== "boolean") throw new ErroAcesso(400, "Valor inválido para podeComprarZeev")
      if (ativo !== undefined && typeof ativo !== "boolean") throw new ErroAcesso(400, "Valor inválido para ativo")
      if (ativo === false && u.papel === "master") throw new ErroAcesso(400, "O master não pode ser desativado")
      if (senhaNova !== undefined) exigirSenha(senhaNova)
      if (nome !== undefined) u.nome = String(nome).trim() || u.nome
      if (ativo !== undefined && ativo !== u.ativo) {
        u.ativo = !!ativo
        if (!u.ativo) u.sessaoVersao += 1
      }
      if (papel !== undefined && papel !== u.papel) {
        u.papel = papel
        u.sessaoVersao += 1 // o papel novo vale a partir do próximo login
      }
      if (abas !== undefined) {
        if (abasOk) u.abas = abasOk
        else delete u.abas
      }
      if (podeComprarZeev !== undefined) u.podeComprarZeev = podeComprarZeev
      if (senhaNova !== undefined) {
        definirSenha(u, senhaNova)
        u.sessaoVersao += 1
        u.trocarSenha = true
      }
      gravar(usuarios)
      return publico(u)
    },

    trocarMinhaSenha(id, atual, nova, continuar = false) {
      const usuarios = carregar()
      const u = achar(usuarios, id)
      if (!conferirSenha(String(atual ?? ""), u)) throw new ErroAcesso(400, "A senha atual não confere")
      exigirSenha(nova)
      definirSenha(u, nova)
      u.trocarSenha = false
      u.sessaoVersao += 1
      gravar(usuarios)
      return { usuario: publico(u), token: token(u, continuar) }
    },

    sairDeTodos(id) {
      const usuarios = carregar()
      achar(usuarios, id).sessaoVersao += 1
      gravar(usuarios)
    },

    redefinirMaster(senha) {
      exigirSenha(senha)
      const usuarios = carregar()
      const u = usuarios.find(x => x.papel === "master")
      if (!u) throw new ErroAcesso(404, "Ainda não existe master")
      definirSenha(u, senha)
      u.sessaoVersao += 1
      u.ativo = true
      u.trocarSenha = false // o master escolheu esta senha no terminal
      gravar(usuarios)
    },
  }
}
