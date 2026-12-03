import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { comUsuario, usuarioAtual } from "./acesso-contexto.mjs"
import { ABAS_CENTRAL, assinarSessao, conferirSenha, criarAcesso, ErroAcesso, hashSenha, lerSessao, segredosLocais } from "./acesso.mjs"

const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), "central-acesso-"))
const SENHA = "senha-forte-1"

function novo() {
  const dados = pasta()
  const relogio = { t: 1_000_000 }
  const acesso = criarAcesso({ dados, segredo: "segredo-de-teste", agora: () => relogio.t })
  return { dados, relogio, acesso }
}

describe("hash de senha", () => {
  it("confere a certa, rejeita a errada e usa sal diferente a cada hash", () => {
    const a = hashSenha("abc12345")
    expect(conferirSenha("abc12345", a)).toBe(true)
    expect(conferirSenha("abc12346", a)).toBe(false)
    const b = hashSenha("abc12345")
    expect(b.sal).not.toBe(a.sal)
    expect(b.hash).not.toBe(a.hash)
  })
})

describe("sessão assinada", () => {
  it("devolve o payload, rejeita token adulterado e token vencido", () => {
    const token = assinarSessao({ u: "x", v: 0, exp: 5000 }, "seg")
    expect(lerSessao(token, "seg", 1000)).toEqual({ u: "x", v: 0, exp: 5000 })
    const troca = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A")
    expect(lerSessao(troca, "seg", 1000)).toBeNull()
    expect(lerSessao(token, "outro", 1000)).toBeNull()
    expect(lerSessao(token, "seg", 5000)).toBeNull()
    expect(lerSessao("lixo", "seg", 1000)).toBeNull()
  })
})

describe("segredos locais", () => {
  it("cria na primeira vez e repete nas seguintes", () => {
    const dir = path.join(pasta(), "CentralProjetos")
    const a = segredosLocais(dir)
    expect(a.segredo.length).toBeGreaterThan(20)
    expect(a.tokenInterno.length).toBeGreaterThan(20)
    expect(a.segredo).not.toBe(a.tokenInterno)
    expect(segredosLocais(dir)).toEqual(a)
  })
})

describe("acesso", () => {
  it("criarMaster só uma vez e estado muda", () => {
    const { acesso } = novo()
    expect(acesso.estado()).toEqual({ temMaster: false })
    const m = acesso.criarMaster({ email: "ana@X.com", nome: "Ana", senha: SENHA })
    expect(m.papel).toBe("master")
    expect(acesso.estado().temMaster).toBe(true)
    expect(() => acesso.criarMaster({ email: "b@x.com", nome: "B", senha: SENHA })).toThrow("Já existe um master")
  })

  it("entrar acha o e-mail sem caixa nem espaços", () => {
    const { acesso } = novo()
    acesso.criarMaster({ email: "ana@x.com", nome: "H", senha: SENHA })
    const r = acesso.entrar("  ana@X.com ", SENHA)
    expect(r.usuario.email).toBe("ana@x.com")
    expect(typeof r.token).toBe("string")
  })

  it("senha com 7 caracteres é recusada em criarMaster, criarUsuario e trocarMinhaSenha", () => {
    const { acesso } = novo()
    const msg = "A senha precisa ter pelo menos 8 caracteres"
    expect(() => acesso.criarMaster({ email: "m@x.com", nome: "M", senha: "1234567" })).toThrow(msg)
    const m = acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    expect(() => acesso.criarUsuario({ email: "e@x.com", nome: "E", senha: "1234567" })).toThrow(msg)
    expect(() => acesso.trocarMinhaSenha(m.id, SENHA, "1234567")).toThrow(msg)
  })

  it("5 erros seguidos bloqueiam por 15 min; um acerto zera a contagem", () => {
    const { acesso, relogio } = novo()
    acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    const pega = f => { try { f() } catch (x) { return x } }
    for (let i = 0; i < 4; i++) expect(pega(() => acesso.entrar("m@x.com", "errada-123")).status).toBe(401)
    acesso.entrar("m@x.com", SENHA) // um acerto zera a contagem
    for (let i = 0; i < 5; i++) expect(pega(() => acesso.entrar("m@x.com", "errada-123")).status).toBe(401)
    const e6 = pega(() => acesso.entrar("m@x.com", SENHA))
    expect(e6).toBeInstanceOf(ErroAcesso)
    expect(e6.status).toBe(429)
    expect(e6.message).toMatch(/^Muitas tentativas\. Tente de novo em \d+ min$/)
    relogio.t += 15 * 60 * 1000
    expect(acesso.entrar("m@x.com", SENHA).usuario.email).toBe("m@x.com")
  })

  it("e-mail inexistente e senha errada dão a mesma resposta", () => {
    const { acesso } = novo()
    acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    const pega = f => { try { f() } catch (x) { return x } }
    const a = pega(() => acesso.entrar("nao@existe.com", "qualquer-123"))
    const b = pega(() => acesso.entrar("m@x.com", "qualquer-123"))
    expect(a.status).toBe(401)
    expect(b.status).toBe(401)
    expect(a.message).toBe("E-mail ou senha não conferem")
    expect(b.message).toBe(a.message)
  })

  it("usuarioDaSessao esconde sal/hash, cai ao desativar e ao trocar a senha", () => {
    const { acesso } = novo()
    const m = acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    const e = acesso.criarUsuario({ email: "e@x.com", nome: "E", senha: "temporaria1" })
    expect(e.papel).toBe("editor")
    expect(e.trocarSenha).toBe(true)

    const { token } = acesso.entrar("e@x.com", "temporaria1")
    const u = acesso.usuarioDaSessao(token)
    expect(u.email).toBe("e@x.com")
    expect(u).not.toHaveProperty("sal")
    expect(u).not.toHaveProperty("hash")
    expect(u).not.toHaveProperty("sessaoVersao")

    const r = acesso.trocarMinhaSenha(e.id, "temporaria1", "definitiva-9")
    expect(r.usuario.trocarSenha).toBe(false)
    expect(acesso.usuarioDaSessao(token)).toBeNull()
    expect(acesso.usuarioDaSessao(r.token).id).toBe(e.id)

    acesso.alterarUsuario(e.id, { ativo: false })
    expect(acesso.usuarioDaSessao(r.token)).toBeNull()
    expect(() => acesso.entrar("e@x.com", "definitiva-9")).toThrow("E-mail ou senha não conferem")

    expect(() => acesso.alterarUsuario(m.id, { ativo: false })).toThrow("O master não pode ser desativado")
  })

  it("criarUsuario repetido dá erro", () => {
    const { acesso } = novo()
    acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    expect(() => acesso.criarUsuario({ email: " M@x.com", nome: "Outro", senha: SENHA })).toThrow("Já existe um usuário com esse e-mail")
  })

  it("senha nova do master pelo alterarUsuario pede troca; sairDeTodos invalida", () => {
    const { acesso } = novo()
    const m = acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    const { token } = acesso.entrar("m@x.com", SENHA)
    const r = acesso.alterarUsuario(m.id, { senhaNova: "outra-senha-1" })
    expect(r.trocarSenha).toBe(true)
    expect(acesso.usuarioDaSessao(token)).toBeNull()
    const t2 = acesso.entrar("m@x.com", "outra-senha-1").token
    acesso.sairDeTodos(m.id)
    expect(acesso.usuarioDaSessao(t2)).toBeNull()
  })

  it("redefinirMaster troca a senha do master", () => {
    const { acesso } = novo()
    acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    acesso.redefinirMaster("reset-senha-1")
    expect(acesso.entrar("m@x.com", "reset-senha-1").usuario.papel).toBe("master")
  })

  it("o JSON gravado não contém a senha em texto e persiste entre instâncias", () => {
    const { dados, acesso } = novo()
    acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    acesso.entrar("m@x.com", SENHA)
    const bruto = fs.readFileSync(path.join(dados, "acesso", "usuarios.json"), "utf8")
    expect(bruto).not.toContain(SENHA)
    const gravado = JSON.parse(bruto)
    expect(gravado.usuarios[0].sal).toBeTruthy()
    expect(gravado.usuarios[0].ultimoAcesso).toBeTruthy()
    const outro = criarAcesso({ dados, segredo: "segredo-de-teste" })
    expect(outro.listar()).toHaveLength(1)
    expect(outro.listar()[0]).not.toHaveProperty("hash")
  })
})

describe("correções da revisão", () => {
  it("arquivo corrompido: estado e criarMaster lançam e o arquivo fica intacto", () => {
    const { dados, acesso } = novo()
    const arq = path.join(dados, "acesso", "usuarios.json")
    fs.mkdirSync(path.dirname(arq), { recursive: true })
    fs.writeFileSync(arq, "{ lixo")
    expect(() => acesso.estado()).toThrow(/^Não deu para ler os usuários$/)
    expect(() => acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })).toThrow(/^Não deu para ler os usuários$/)
    expect(fs.readFileSync(arq, "utf8")).toBe("{ lixo")
  })

  it("ativo que não é booleano não desativa o master", () => {
    const { acesso } = novo()
    const m = acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    for (const ativo of [0, null, "false", ""]) {
      expect(() => acesso.alterarUsuario(m.id, { ativo })).toThrow("Valor inválido para ativo")
    }
    expect(acesso.listar()[0].ativo).toBe(true)
  })

  it("redefinirMaster reativa, não pede troca e derruba sessões", () => {
    const { dados, acesso } = novo()
    acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    const { token } = acesso.entrar("m@x.com", SENHA)
    const arq = path.join(dados, "acesso", "usuarios.json")
    const j = JSON.parse(fs.readFileSync(arq, "utf8"))
    j.usuarios[0].ativo = false
    j.usuarios[0].trocarSenha = true
    fs.writeFileSync(arq, JSON.stringify(j))
    acesso.redefinirMaster("reset-senha-1")
    const r = acesso.entrar("m@x.com", "reset-senha-1")
    expect(r.usuario.ativo).toBe(true)
    expect(r.usuario.trocarSenha).toBe(false)
    expect(acesso.usuarioDaSessao(token)).toBeNull()
  })

  it("segredo vazio ou curto no arquivo é regerado", () => {
    const dir = pasta()
    fs.writeFileSync(path.join(dir, "segredo-sessao"), "")
    fs.writeFileSync(path.join(dir, "token-interno"), "curto")
    const s = segredosLocais(dir)
    expect(s.segredo.length).toBeGreaterThanOrEqual(20)
    expect(s.tokenInterno.length).toBeGreaterThanOrEqual(20)
    expect(segredosLocais(dir)).toEqual(s)
  })

  it("assinatura não canônica é rejeitada", () => {
    const token = assinarSessao({ u: "x", v: 0, exp: 5000 }, "seg")
    const [corpo, ass] = token.split(".")
    const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    const bytes = Buffer.from(ass, "base64url")
    let achou = 0
    for (const c of alfabeto) {
      const alt = ass.slice(0, -1) + c
      if (alt !== ass && Buffer.from(alt, "base64url").equals(bytes)) {
        achou++
        expect(lerSessao(`${corpo}.${alt}`, "seg", 1000)).toBeNull()
      }
    }
    expect(achou).toBeGreaterThan(0)
    expect(lerSessao(token, "seg", 1000)).not.toBeNull()
  })

  it("status: senha atual errada é 400 e segundo master é 403", () => {
    const { acesso } = novo()
    const m = acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    const pega = f => { try { f() } catch (x) { return x } }
    expect(pega(() => acesso.trocarMinhaSenha(m.id, "errada-123", "nova-senha-1")).status).toBe(400)
    expect(pega(() => acesso.criarMaster({ email: "b@x.com", nome: "B", senha: SENHA })).status).toBe(403)
  })

  it("não deixa .tmp para trás depois de gravar", () => {
    const { dados, acesso } = novo()
    acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    expect(fs.readdirSync(path.join(dados, "acesso"))).toEqual(["usuarios.json"])
  })
})

describe("usuários em memória (sem leitura de disco por pedido)", () => {
  const arquivoDe = dados => path.join(dados, "acesso", "usuarios.json")

  it("usuarioDaSessao e estado não leem o disco de forma síncrona depois da primeira carga", () => {
    const { acesso } = novo()
    acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    const { token } = acesso.entrar("m@x.com", SENHA)
    const original = fs.readFileSync
    let leituras = 0
    fs.readFileSync = (...args) => { leituras++; return original(...args) }
    try {
      for (let i = 0; i < 5; i++) {
        expect(acesso.usuarioDaSessao(token).email).toBe("m@x.com")
        expect(acesso.estado().temMaster).toBe(true)
      }
    } finally {
      fs.readFileSync = original
    }
    expect(leituras).toBe(0)
  })

  it("mudança feita por outro processo aparece depois de 5 s", async () => {
    const { dados, relogio, acesso } = novo()
    const e = (acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA }), acesso.criarUsuario({ email: "e@x.com", nome: "E", senha: SENHA }))
    const { token } = acesso.entrar("e@x.com", SENHA)
    expect(acesso.usuarioDaSessao(token).id).toBe(e.id)
    // outro PC desativa o editor gravando o arquivo direto
    const arq = arquivoDe(dados)
    const j = JSON.parse(fs.readFileSync(arq, "utf8"))
    j.usuarios.find(u => u.id === e.id).ativo = false
    fs.writeFileSync(arq, JSON.stringify(j))
    const futuro = new Date(Date.now() + 60000)
    fs.utimesSync(arq, futuro, futuro)
    // antes de 5 s vale a cópia em memória
    relogio.t += 1000
    expect(acesso.usuarioDaSessao(token)).not.toBeNull()
    await acesso.aguardarRevalidacao()
    expect(acesso.usuarioDaSessao(token)).not.toBeNull()
    // passou de 5 s: confere a data do arquivo e relê
    relogio.t += 5000
    acesso.usuarioDaSessao(token)
    await acesso.aguardarRevalidacao()
    expect(acesso.usuarioDaSessao(token)).toBeNull()
  })

  it("arquivo sumiu depois de carregado: segue respondendo da memória sem lançar", async () => {
    const { dados, relogio, acesso } = novo()
    acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    const { token } = acesso.entrar("m@x.com", SENHA)
    fs.rmSync(arquivoDe(dados))
    relogio.t += 6000
    expect(acesso.usuarioDaSessao(token).email).toBe("m@x.com")
    await acesso.aguardarRevalidacao()
    expect(acesso.usuarioDaSessao(token).email).toBe("m@x.com")
    expect(acesso.estado().temMaster).toBe(true)
  })

  it("arquivo corrompido por outro processo depois da carga: fica a última cópia boa", async () => {
    const { dados, relogio, acesso } = novo()
    acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    const { token } = acesso.entrar("m@x.com", SENHA)
    const arq = arquivoDe(dados)
    fs.writeFileSync(arq, "{ lixo")
    const futuro = new Date(Date.now() + 60000)
    fs.utimesSync(arq, futuro, futuro)
    relogio.t += 6000
    acesso.usuarioDaSessao(token)
    await acesso.aguardarRevalidacao()
    expect(acesso.usuarioDaSessao(token).email).toBe("m@x.com")
    // quem grava relê do disco e continua recusando o arquivo ilegível
    expect(() => acesso.criarUsuario({ email: "e@x.com", nome: "E", senha: SENHA })).toThrow(/^Não deu para ler os usuários$/)
  })
})

describe("revisão final", () => {
  it("a escolha de continuar vai na sessão assinada e passa para o token da troca de senha", () => {
    const { acesso } = novo()
    const m = acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    const curto = acesso.entrar("m@x.com", SENHA, false).token
    const longo = acesso.entrar("m@x.com", SENHA, true).token
    expect(acesso.continuarDaSessao(curto)).toBe(false)
    expect(acesso.continuarDaSessao(longo)).toBe(true)
    expect(acesso.continuarDaSessao("lixo")).toBe(false)
    expect(acesso.usuarioDaSessao(longo)).not.toHaveProperty("c")
    const r = acesso.trocarMinhaSenha(m.id, SENHA, "outra-senha-1", true)
    expect(acesso.continuarDaSessao(r.token)).toBe(true)
    const r2 = acesso.trocarMinhaSenha(m.id, "outra-senha-1", "mais-uma-senha", false)
    expect(acesso.continuarDaSessao(r2.token)).toBe(false)
  })

  it("redefinir a senha em outro processo tira o bloqueio de tentativas", () => {
    const { dados, relogio, acesso } = novo()
    acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    const pega = f => { try { f() } catch (x) { return x } }
    for (let i = 0; i < 5; i++) expect(pega(() => acesso.entrar("m@x.com", "errada-123")).status).toBe(401)
    expect(pega(() => acesso.entrar("m@x.com", SENHA)).status).toBe(429)
    relogio.t += 1000
    // o terminal (scripts/senha-master.mjs) é outro processo, com outra instância
    const terminal = criarAcesso({ dados, segredo: "segredo-de-teste", agora: () => relogio.t })
    terminal.redefinirMaster("reset-senha-1")
    expect(acesso.entrar("m@x.com", "reset-senha-1").usuario.papel).toBe("master")
  })

  it("senhaDesde é gravado a cada troca do hash e não vai para o usuário público", () => {
    const { dados, relogio, acesso } = novo()
    const desde = () => JSON.parse(fs.readFileSync(path.join(dados, "acesso", "usuarios.json"), "utf8")).usuarios.map(u => u.senhaDesde)
    const m = acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    const e = acesso.criarUsuario({ email: "e@x.com", nome: "E", senha: SENHA })
    expect(desde()).toEqual([new Date(relogio.t).toISOString(), new Date(relogio.t).toISOString()])
    expect(m).not.toHaveProperty("senhaDesde")
    relogio.t += 1000
    acesso.trocarMinhaSenha(m.id, SENHA, "outra-senha-1")
    expect(desde()[0]).toBe(new Date(relogio.t).toISOString())
    relogio.t += 1000
    acesso.alterarUsuario(e.id, { senhaNova: "outra-senha-2" })
    expect(desde()[1]).toBe(new Date(relogio.t).toISOString())
    relogio.t += 1000
    acesso.redefinirMaster("reset-senha-1")
    expect(desde()[0]).toBe(new Date(relogio.t).toISOString())
    expect(acesso.listar().some(u => "senhaDesde" in u)).toBe(false)
  })

  it("arquivo ilegível: a mensagem é só a frase, o detalhe vai para o log", () => {
    const dados = pasta()
    const linhas = []
    const acesso = criarAcesso({ dados, segredo: "segredo-de-teste", logar: (...a) => linhas.push(a) })
    const arq = path.join(dados, "acesso", "usuarios.json")
    fs.mkdirSync(path.dirname(arq), { recursive: true })
    fs.writeFileSync(arq, '{ "segredo-do-arquivo": lixo')
    const erro = (() => { try { acesso.estado() } catch (x) { return x } })()
    expect(erro.message).toBe("Não deu para ler os usuários")
    expect(linhas.length).toBeGreaterThan(0)
    expect(linhas[0][0]).toBe("erro")
    expect(JSON.stringify(linhas[0])).toMatch(/JSON|Unexpected|Expected/)
  })
})

describe("contexto do usuário", () => {
  it("comUsuario expõe o usuário só dentro da função", () => {
    const u = { id: "1", email: "a@x.com" }
    expect(comUsuario(u, () => usuarioAtual())).toBe(u)
    expect(usuarioAtual()).toBeUndefined()
  })
})

describe("papéis, telas liberadas e compra no Zeev (03/12/2026)", () => {
  const comMaster = () => {
    const r = novo()
    const m = r.acesso.criarMaster({ email: "m@x.com", nome: "M", senha: SENHA })
    return { ...r, m }
  }
  it("criarUsuario com papel leitor grava e lista papel leitor", () => {
    const { acesso } = comMaster()
    const u = acesso.criarUsuario({ email: "l@x.com", nome: "L", senha: SENHA, papel: "leitor" })
    expect(u.papel).toBe("leitor")
    expect(acesso.listar().find(x => x.id === u.id).papel).toBe("leitor")
  })
  it("criarUsuario sem papel continua editor e sem abas (todas)", () => {
    const { acesso } = comMaster()
    const u = acesso.criarUsuario({ email: "e@x.com", nome: "E", senha: SENHA })
    expect(u.papel).toBe("editor")
    expect(u.abas).toBeUndefined()
    expect(u.podeComprarZeev).toBe(false)
  })
  it("papel master na criação ou na alteração: Papel inválido", () => {
    const { acesso } = comMaster()
    expect(() => acesso.criarUsuario({ email: "z@x.com", nome: "Z", senha: SENHA, papel: "master" })).toThrow("Papel inválido")
    const u = acesso.criarUsuario({ email: "e@x.com", nome: "E", senha: SENHA })
    expect(() => acesso.alterarUsuario(u.id, { papel: "master" })).toThrow("Papel inválido")
    expect(() => acesso.alterarUsuario(u.id, { papel: "chefe" })).toThrow("Papel inválido")
  })
  it("alterar o master com papel: O papel do master não muda", () => {
    const { acesso, m } = comMaster()
    expect(() => acesso.alterarUsuario(m.id, { papel: "leitor" })).toThrow("O papel do master não muda")
  })
  it("abas com id desconhecido ou vazia são recusadas; válidas ficam na ordem do menu", () => {
    const { acesso } = comMaster()
    expect(() => acesso.criarUsuario({ email: "a@x.com", nome: "A", senha: SENHA, abas: ["xyz"] })).toThrow("Tela desconhecida: xyz")
    expect(() => acesso.criarUsuario({ email: "a@x.com", nome: "A", senha: SENHA, abas: [] })).toThrow("Escolha pelo menos uma tela")
    const u = acesso.criarUsuario({ email: "a@x.com", nome: "A", senha: SENHA, abas: ["zeev", "projetos", "zeev"] })
    expect(u.abas).toEqual(["projetos", "zeev"])
    expect(acesso.alterarUsuario(u.id, { abas: null }).abas).toBeUndefined()
    expect(ABAS_CENTRAL[0]).toBe("hoje")
  })
  it("podeComprarZeev grava; o master sempre pode", () => {
    const { acesso, m } = comMaster()
    const u = acesso.criarUsuario({ email: "c@x.com", nome: "C", senha: SENHA, podeComprarZeev: true })
    expect(u.podeComprarZeev).toBe(true)
    expect(acesso.alterarUsuario(u.id, { podeComprarZeev: false }).podeComprarZeev).toBe(false)
    expect(acesso.listar().find(x => x.id === m.id).podeComprarZeev).toBe(true)
  })
  it("trocar o papel derruba a sessão antiga", () => {
    const { acesso } = comMaster()
    acesso.criarUsuario({ email: "e@x.com", nome: "E", senha: SENHA })
    const { token, usuario } = acesso.entrar("e@x.com", SENHA)
    expect(acesso.usuarioDaSessao(token)).not.toBeNull()
    acesso.alterarUsuario(usuario.id, { papel: "leitor" })
    expect(acesso.usuarioDaSessao(token)).toBeNull()
  })
})
