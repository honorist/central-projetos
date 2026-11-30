import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"
import { caminhosCofre, criarCofre } from "./cofre.mjs"

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-cofre-"))

describe.runIf(process.platform === "win32")("cofre de credenciais (DPAPI)", () => {
  it("guarda a senha protegida, nunca devolve na tela e abre no ambiente do coletor", async () => {
    const arq = path.join(tmp, "credenciais.json")
    const cofre = criarCofre(arq)
    expect(await cofre.ambiente("engv10")).toEqual({})

    const r = await cofre.salvar("engv10", { email: "fulano@exemplo.com", senha: "Açaí#2026 ção" })
    const eng = r.sistemas.find(s => s.id === "engv10")
    expect(eng.completo).toBe(true)
    expect(JSON.stringify(r)).not.toContain("Açaí")
    expect(fs.readFileSync(arq, "utf8")).not.toContain("Açaí")

    expect(await cofre.ambiente("engv10")).toEqual({ ENGV10_EMAIL: "fulano@exemplo.com", ENGV10_PASSWORD: "Açaí#2026 ção" })

    // senha vazia mantém a guardada; texto vazio apaga o campo
    await cofre.salvar("engv10", { email: "", senha: "" })
    expect(await cofre.ambiente("engv10")).toEqual({ ENGV10_PASSWORD: "Açaí#2026 ção" })

    await cofre.apagar("engv10")
    expect(await cofre.ambiente("engv10")).toEqual({})
    expect(await cofre.ambiente("outlook")).toEqual({}) // sistema sem senha
  }, 30000)

  it("backup cifrado com senha: restaura em outro cofre e recusa senha errada", async () => {
    const origem = criarCofre(path.join(tmp, "origem.json"))
    await origem.salvar("greendocs", { email: "a@exemplo.com", senha: "Sênha#1" })
    const arquivo = await origem.exportar("senha-do-backup")
    expect(JSON.stringify(arquivo)).not.toContain("Sênha")
    const destino = criarCofre(path.join(tmp, "destino.json"))
    await expect(destino.importar("errada-123", arquivo)).rejects.toThrow(/errada/)
    await destino.importar("senha-do-backup", arquivo)
    expect(await destino.ambiente("greendocs")).toEqual({ GD_EMAIL: "a@exemplo.com", GD_PASSWORD: "Sênha#1" })
  }, 30000)

  it("ponte com a nuvem: url em texto, chave e tópico protegidos e nunca na tela; entram só no ambiente da ponte", async () => {
    const cofre = criarCofre(path.join(tmp, "ponte.json"))
    const chave = "b".repeat(43)
    const topico = "c".repeat(43)
    expect((await cofre.salvar("ponte", { url: "https://central.exemplo.test", chave })).sistemas.find(s => s.id === "ponte").completo).toBe(false) // falta o tópico
    const r = await cofre.salvar("ponte", { topico })
    const ponte = r.sistemas.find(s => s.id === "ponte")
    expect(ponte).toMatchObject({ completo: true })
    expect(ponte.campos.find(c => c.chave === "url").valor).toBe("https://central.exemplo.test")
    expect(JSON.stringify(r)).not.toContain(chave)
    expect(JSON.stringify(r)).not.toContain(topico)
    expect(fs.readFileSync(path.join(tmp, "ponte.json"), "utf8")).not.toContain(chave)
    expect(fs.readFileSync(path.join(tmp, "ponte.json"), "utf8")).not.toContain(topico)
    expect(await cofre.ambiente("ponte")).toEqual({ CENTRAL_PONTE_URL: "https://central.exemplo.test", CENTRAL_PONTE_CHAVE: chave, CENTRAL_PONTE_TOPICO: topico })
  }, 30000)

  it("senha que não abre (outro usuário/PC) vira erro claro", async () => {
    const arq = path.join(tmp, "estragado.json")
    fs.writeFileSync(arq, JSON.stringify({ versao: 1, sistemas: { zeev: { usuario: "x", senha: "00ff" } } }))
    await expect(criarCofre(arq).ambiente("zeev")).rejects.toThrow(/não abre/)
  }, 30000)
})

describe("chave compartilhada entre os PCs (Groq, 29/11/2026)", () => {
  it("grava na pasta de dados (OneDrive), abre em outro PC, nunca volta para a tela; as outras senhas seguem no PC", async () => {
    const local = path.join(tmp, "pc1.json"), comp = path.join(tmp, "dados", "integracoes", "segredos-compartilhados.json")
    const pc1 = criarCofre(local, { compartilhado: comp, plataforma: "win32" })
    const r = await pc1.salvar("groq", { chave: "sk-123", modelo: "m1" })
    expect(JSON.stringify(r)).not.toContain("sk-123")
    expect(r.sistemas.find(s => s.id === "groq").completo).toBe(true)
    expect(fs.existsSync(local)).toBe(false) // nada do Groq no arquivo do PC
    // o outro PC (outro arquivo local, mesma pasta de dados) lê sem DPAPI
    const pc2 = criarCofre(path.join(tmp, "pc2.json"), { compartilhado: comp, plataforma: "win32" })
    expect(await pc2.ambiente("groq")).toEqual({ GROQ_API_KEY: "sk-123", GROQ_MODEL: "m1" })
    // chave vazia mantém; apagar limpa nos dois
    await pc2.salvar("groq", { chave: "", modelo: "m2" })
    expect(await pc1.ambiente("groq")).toEqual({ GROQ_API_KEY: "sk-123", GROQ_MODEL: "m2" })
    await pc1.apagar("groq")
    expect(await pc2.ambiente("groq")).toEqual({})
  })
})

describe("fora do Windows (servidor Linux): cofre cifrado com a chave local do servidor", () => {
  // cada teste numa pasta nova (a "CENTRAL_LOCAL" do servidor), com o arquivo, a chave e o compartilhado
  const novo = (env = {}) => {
    const dir = fs.mkdtempSync(path.join(tmp, "linux-"))
    const arq = path.join(dir, "credenciais.json"), chave = path.join(dir, "chave-cofre"), comp = path.join(dir, "comp.json")
    const abrir = () => criarCofre(arq, { compartilhado: comp, plataforma: "linux", env, chave })
    return { dir, arq, chave, comp, abrir, cofre: abrir() }
  }
  const SENHA = "Açaí#2026 ção-linux"

  it("ida e volta: grava cifrado, abre no ambiente do coletor, senha vazia mantém, apagar limpa", async () => {
    const { arq, chave, cofre, abrir } = novo()
    expect(await cofre.ambiente("engv10")).toEqual({})
    expect(fs.existsSync(chave)).toBe(false) // a chave só nasce na primeira gravação

    const r = await cofre.salvar("engv10", { email: "fulano@exemplo.com", senha: SENHA })
    expect(r.sistemas.find(s => s.id === "engv10").completo).toBe(true)
    expect(fs.existsSync(chave)).toBe(true)
    const bruto = fs.readFileSync(arq, "utf8")
    expect(bruto).not.toContain("Açaí")
    expect(bruto).not.toContain(fs.readFileSync(chave, "utf8").trim())
    expect(JSON.parse(bruto).versao).toBe(2)

    // outra instância (servidor reiniciado) com a mesma chave abre
    expect(await abrir().ambiente("engv10")).toEqual({ ENGV10_EMAIL: "fulano@exemplo.com", ENGV10_PASSWORD: SENHA })

    await cofre.salvar("engv10", { email: "", senha: "" })
    expect(await cofre.ambiente("engv10")).toEqual({ ENGV10_PASSWORD: SENHA })
    await cofre.apagar("engv10")
    expect(await cofre.ambiente("engv10")).toEqual({})
    expect(await cofre.ambiente("outlook")).toEqual({})
  })

  it("a ponte com a nuvem é coisa do PC: no servidor ela nem aparece nem grava", async () => {
    const { cofre } = novo()
    expect((await cofre.resumo()).sistemas.map(s => s.id)).not.toContain("ponte")
    await expect(cofre.salvar("ponte", { url: "https://x.test", chave: "c".repeat(43) })).rejects.toThrow(/sem credencial/)
  })

  it("IV único por segredo: a mesma senha gravada duas vezes sai diferente", async () => {
    const { arq, cofre } = novo()
    await cofre.salvar("zeev", { usuario: "u", senha: "mesma-senha-1" })
    await cofre.salvar("greendocs", { email: "e@x.com", senha: "mesma-senha-1" })
    const s = JSON.parse(fs.readFileSync(arq, "utf8")).sistemas
    expect(s.zeev.senha.iv).not.toBe(s.greendocs.senha.iv)
    expect(s.zeev.senha.dado).not.toBe(s.greendocs.senha.dado)
  })

  it("chave errada: falha fechado, com erro claro e sem nenhum pedaço da senha", async () => {
    const { chave, cofre, abrir } = novo()
    await cofre.salvar("zeev", { usuario: "u", senha: SENHA })
    fs.writeFileSync(chave, Buffer.alloc(32, 7).toString("base64"))
    const erro = await abrir().ambiente("zeev").catch(e => e)
    expect(erro).toBeInstanceOf(Error)
    expect(erro.message).toMatch(/não abre/)
    expect(erro.message).not.toContain("Açaí")
  })

  it("chave sumida ou estragada: não abre e não gera outra por cima das senhas guardadas", async () => {
    const { chave, cofre, abrir } = novo()
    await cofre.salvar("zeev", { usuario: "u", senha: SENHA })
    fs.writeFileSync(chave, "curta")
    await expect(abrir().ambiente("zeev")).rejects.toThrow(/chave/)
    await expect(abrir().salvar("greendocs", { email: "a@b.com", senha: "nova-1" })).rejects.toThrow(/chave/)
    expect(fs.readFileSync(chave, "utf8")).toBe("curta")
    fs.rmSync(chave)
    await expect(abrir().ambiente("zeev")).rejects.toThrow(/chave/)
    await expect(abrir().salvar("greendocs", { email: "a@b.com", senha: "nova-1" })).rejects.toThrow(/chave/)
    expect(fs.existsSync(chave)).toBe(false)
  })

  it("adulteração: um byte trocado ou a cifra trocada de sistema é recusada", async () => {
    const { arq, cofre, abrir } = novo()
    await cofre.salvar("zeev", { usuario: "u", senha: SENHA })
    await cofre.salvar("greendocs", { email: "e@x.com", senha: "outra-senha-2" })
    const original = fs.readFileSync(arq, "utf8")

    const j = JSON.parse(original)
    const dado = Buffer.from(j.sistemas.zeev.senha.dado, "base64")
    dado[0] ^= 1
    j.sistemas.zeev.senha.dado = dado.toString("base64")
    fs.writeFileSync(arq, JSON.stringify(j))
    await expect(abrir().ambiente("zeev")).rejects.toThrow(/não abre/)

    // a cifra válida do GreenDocs copiada para o Zeev não pode abrir no Zeev
    const k = JSON.parse(original)
    k.sistemas.zeev.senha = k.sistemas.greendocs.senha
    fs.writeFileSync(arq, JSON.stringify(k))
    await expect(abrir().ambiente("zeev")).rejects.toThrow(/não abre/)

    fs.writeFileSync(arq, original)
    expect(await abrir().ambiente("zeev")).toEqual({ ZEEV_USER: "u", ZEEV_PASS: SENHA })
  })

  it("nenhum segredo no resumo nem nos logs", async () => {
    const env = { RAINBOW_PASS: "segredo-do-ambiente-7" }
    const { chave, cofre } = novo(env)
    const espioes = ["log", "info", "warn", "error", "debug"].map(m => vi.spyOn(console, m))
    try {
      await cofre.salvar("engv10", { email: "conta@exemplo.com", senha: SENHA })
      await cofre.salvar("groq", { chave: "sk-segredo-groq", modelo: "m1" })
      await cofre.ambiente("engv10")
      const r = await cofre.resumo()
      const texto = JSON.stringify(r)
      for (const s of [SENHA, "sk-segredo-groq", "segredo-do-ambiente-7", fs.readFileSync(chave, "utf8").trim()]) expect(texto).not.toContain(s)
      expect(r.servidor).toBeUndefined() // não é mais só leitura
      expect(r.sistemas.find(s => s.id === "engv10").campos.find(c => c.chave === "senha")).toMatchObject({ definido: true })
      for (const e of espioes) expect(e).not.toHaveBeenCalled()
    } finally {
      for (const e of espioes) e.mockRestore()
    }
  })

  it("variável de ambiente vence a gravada; a tela diz que o campo é do servidor e não deixa gravar por cima", async () => {
    const env = { ENGV10_PASSWORD: "senha-do-ambiente-3", GROQ_API_KEY: "chave-do-ambiente-9" }
    const { cofre } = novo(env)
    await cofre.salvar("engv10", { email: "conta@exemplo.com", senha: "" })
    expect(await cofre.ambiente("engv10")).toEqual({ ENGV10_EMAIL: "conta@exemplo.com", ENGV10_PASSWORD: "senha-do-ambiente-3" })
    expect(await cofre.ambiente("groq")).toEqual({ GROQ_API_KEY: "chave-do-ambiente-9" })

    const eng = (await cofre.resumo()).sistemas.find(s => s.id === "engv10")
    expect(eng.completo).toBe(true)
    expect(eng.campos.find(c => c.chave === "senha")).toMatchObject({ definido: true, servidor: true })
    expect(eng.campos.find(c => c.chave === "email").servidor).toBeUndefined()

    await expect(cofre.salvar("engv10", { senha: "tentativa-1" })).rejects.toThrow(/variável de ambiente/)
    expect(await cofre.ambiente("engv10")).toEqual({ ENGV10_EMAIL: "conta@exemplo.com", ENGV10_PASSWORD: "senha-do-ambiente-3" })
  })

  it("Groq no Linux é um sistema cifrado como os outros (nada no arquivo compartilhado em texto)", async () => {
    const { arq, comp, cofre } = novo()
    await cofre.salvar("groq", { chave: "sk-123", modelo: "m1" })
    expect(fs.existsSync(comp)).toBe(false)
    const bruto = fs.readFileSync(arq, "utf8")
    expect(bruto).not.toContain("sk-123")
    expect(typeof JSON.parse(bruto).sistemas.groq.chave).toBe("object")
    expect(await cofre.ambiente("groq")).toEqual({ GROQ_API_KEY: "sk-123", GROQ_MODEL: "m1" })
  })

  it("Groq antigo em texto no compartilhado: ainda vale, e a primeira gravação leva para o cofre cifrado", async () => {
    const { arq, comp, cofre } = novo()
    fs.writeFileSync(comp, JSON.stringify({ versao: 1, sistemas: { groq: { chave: "sk-legado-5", modelo: "m1" } } }))
    expect(await cofre.ambiente("groq")).toEqual({ GROQ_API_KEY: "sk-legado-5", GROQ_MODEL: "m1" })
    expect((await cofre.resumo()).sistemas.find(s => s.id === "groq").completo).toBe(true)

    // gravar outro sistema não copia o texto do Groq para o cofre
    await cofre.salvar("zeev", { usuario: "u", senha: "z-1" })
    expect(fs.readFileSync(arq, "utf8")).not.toContain("sk-legado-5")
    expect(await cofre.ambiente("groq")).toEqual({ GROQ_API_KEY: "sk-legado-5", GROQ_MODEL: "m1" })

    // a primeira gravação do Groq leva a chave para o cofre cifrado e tira do texto
    await cofre.salvar("groq", { modelo: "m2" })
    expect(fs.readFileSync(arq, "utf8")).not.toContain("sk-legado-5")
    expect(fs.readFileSync(comp, "utf8")).not.toContain("sk-legado-5")
    expect(await cofre.ambiente("groq")).toEqual({ GROQ_API_KEY: "sk-legado-5", GROQ_MODEL: "m2" })
  })

  it("apagar o Groq antigo em texto apaga de verdade (não volta pela leitura de compatibilidade)", async () => {
    const { comp, cofre } = novo()
    fs.writeFileSync(comp, JSON.stringify({ versao: 1, sistemas: { groq: { chave: "sk-legado-6" } } }))
    await cofre.apagar("groq")
    expect(await cofre.ambiente("groq")).toEqual({})
    expect(fs.readFileSync(comp, "utf8")).not.toContain("sk-legado-6")
  })

  it("cofre ilegível: falha fechado, não grava nada, não cria chave e não mostra o conteúdo", async () => {
    const { arq, chave, cofre } = novo()
    fs.writeFileSync(arq, "{ quebrado segredo-no-arquivo-8")
    for (const chamar of [() => cofre.salvar("zeev", { usuario: "u", senha: "s-1" }), () => cofre.apagar("zeev"), () => cofre.ambiente("zeev"), () => cofre.resumo()]) {
      const e = await chamar().catch(x => x)
      expect(e).toBeInstanceOf(Error)
      expect(e.message).toMatch(/cofre ilegível \(credenciais\.json\): não gravei nada/)
      expect(e.message).not.toContain("segredo-no-arquivo-8")
    }
    expect(fs.readFileSync(arq, "utf8")).toBe("{ quebrado segredo-no-arquivo-8")
    expect(fs.existsSync(chave)).toBe(false)
  })

  it("antes de trocar o arquivo guarda o anterior em credenciais.json.bak", async () => {
    const { arq, cofre } = novo()
    await cofre.salvar("zeev", { usuario: "u1" })
    const antes = fs.readFileSync(arq, "utf8")
    await cofre.salvar("zeev", { usuario: "u2" })
    expect(fs.readFileSync(`${arq}.bak`, "utf8")).toBe(antes)
  })

  it("etiqueta de autenticação cortada (4 bytes) não passa", async () => {
    const { arq, cofre, abrir } = novo()
    await cofre.salvar("zeev", { usuario: "u", senha: SENHA })
    const j = JSON.parse(fs.readFileSync(arq, "utf8"))
    j.sistemas.zeev.senha.tag = Buffer.from(j.sistemas.zeev.senha.tag, "base64").subarray(0, 4).toString("base64")
    fs.writeFileSync(arq, JSON.stringify(j))
    await expect(abrir().ambiente("zeev")).rejects.toThrow(/não abre/)
  })

  it("backup com etiqueta cortada é recusado", async () => {
    const { cofre } = novo()
    await cofre.salvar("zeev", { usuario: "u", senha: SENHA })
    const arquivo = await cofre.exportar("senha-do-backup")
    arquivo.tag = Buffer.from(arquivo.tag, "base64").subarray(0, 4).toString("base64")
    await expect(novo().cofre.importar("senha-do-backup", arquivo)).rejects.toThrow(/errada/)
  })

  it("sistema que não é do cofre (nem herdado do Object) é recusado ou vazio", async () => {
    const { cofre } = novo()
    for (const id of ["toString", "constructor", "__proto__"]) {
      expect(await cofre.ambiente(id)).toEqual({})
      await expect(cofre.salvar(id, { x: "y" })).rejects.toThrow(/Sistema sem credencial/)
      await expect(cofre.apagar(id)).rejects.toThrow(/Sistema sem credencial/)
    }
  })

  it("restaurar confere tudo antes e grava uma vez só: item estranho recusa o backup inteiro", async () => {
    const { arq, cofre } = novo()
    const cifrar = dados => {
      const sal = crypto.randomBytes(16), iv = crypto.randomBytes(12)
      const c = crypto.createCipheriv("aes-256-gcm", crypto.scryptSync("senha-do-backup", sal, 32), iv)
      const d = Buffer.concat([c.update(JSON.stringify(dados), "utf8"), c.final()])
      return { tipo: "central-cofre", versao: 1, sal: sal.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), dados: d.toString("base64") }
    }
    for (const ruim of [{ greendocs: { email: "a@b.com" }, constructor: { x: "y" } }, { greendocs: { email: "a@b.com" }, zeev: { senha: 5 } }, [1, 2]]) {
      await expect(cofre.importar("senha-do-backup", cifrar(ruim))).rejects.toThrow(/backup/)
      expect(fs.existsSync(arq)).toBe(false)
    }
    const escritas = vi.spyOn(fs.promises, "rename")
    try {
      await cofre.importar("senha-do-backup", cifrar({ greendocs: { email: "a@b.com", senha: "g-1" }, zeev: { usuario: "u", senha: "z-1" } }))
      expect(escritas).toHaveBeenCalledTimes(1)
    } finally {
      escritas.mockRestore()
    }
    expect(await cofre.ambiente("zeev")).toEqual({ ZEEV_USER: "u", ZEEV_PASS: "z-1" })
  })

  it("gravações ao mesmo tempo não se perdem (uma de cada vez por arquivo)", async () => {
    const { abrir } = novo()
    const a = abrir(), b = abrir()
    await Promise.all([
      a.salvar("zeev", { usuario: "u", senha: "z-1" }),
      b.salvar("greendocs", { email: "g@x.com", senha: "g-1" }),
      a.salvar("engv10", { email: "e@x.com", senha: "e-1" }),
      b.salvar("rainbow", { usuario: "r", senha: "r-1" }),
      a.salvar("sap", { usuario: "s", senha: "s-1" }),
    ])
    const r = await abrir().resumo()
    for (const id of ["zeev", "greendocs", "engv10", "rainbow", "sap"]) expect(r.sistemas.find(s => s.id === id).completo, id).toBe(true)
  })

  it("backup com senha no mesmo formato do Windows: exporta só o gravado e restaura em outro servidor", async () => {
    const origem = novo({ ZEEV_PASS: "do-ambiente-nao-sai" })
    await origem.cofre.salvar("greendocs", { email: "a@exemplo.com", senha: "Sênha#1" })
    await origem.cofre.salvar("zeev", { usuario: "u1" })
    const arquivo = await origem.cofre.exportar("senha-do-backup")
    expect(arquivo.tipo).toBe("central-cofre")
    expect(JSON.stringify(arquivo)).not.toContain("Sênha")
    const destino = novo()
    await expect(destino.cofre.importar("errada-123", arquivo)).rejects.toThrow(/errada/)
    await destino.cofre.importar("senha-do-backup", arquivo)
    expect(await destino.cofre.ambiente("greendocs")).toEqual({ GD_EMAIL: "a@exemplo.com", GD_PASSWORD: "Sênha#1" })
    expect(await destino.cofre.ambiente("zeev")).toEqual({ ZEEV_USER: "u1" }) // a senha do ambiente não foi no backup
  })

  it("backup do PC com a ponte restaura no servidor: a ponte fica de fora, o resto entra", async () => {
    // backup no formato do exportar, feito à mão (o do PC sai do cofre do Windows)
    const senha = "senha-do-backup"
    const sal = crypto.randomBytes(16), iv = crypto.randomBytes(12)
    const c = crypto.createCipheriv("aes-256-gcm", crypto.scryptSync(senha, sal, 32), iv)
    const dados = Buffer.concat([c.update(JSON.stringify({ greendocs: { email: "a@exemplo.com", senha: "S1" }, ponte: { url: "https://x.test", chave: "d".repeat(43) } }), "utf8"), c.final()])
    const arquivo = { tipo: "central-cofre", versao: 1, sal: sal.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), dados: dados.toString("base64") }
    const destino = novo()
    await destino.cofre.importar(senha, arquivo)
    expect(await destino.cofre.ambiente("greendocs")).toEqual({ GD_EMAIL: "a@exemplo.com", GD_PASSWORD: "S1" })
    expect(fs.readFileSync(destino.arq, "utf8")).not.toContain("ponte")
  })

  it.skipIf(process.platform === "win32")("permissões: chave e arquivo só do dono (0600)", async () => {
    const { arq, chave, cofre } = novo()
    await cofre.salvar("zeev", { usuario: "u", senha: SENHA })
    await cofre.salvar("zeev", { usuario: "u2" })
    expect(fs.statSync(chave).mode & 0o777).toBe(0o600)
    expect(fs.statSync(arq).mode & 0o777).toBe(0o600)
    expect(fs.statSync(`${arq}.bak`).mode & 0o777).toBe(0o600)
  })

  it.skipIf(process.platform === "win32")("permissões: backup semanal só do dono (0600)", async () => {
    const { dir, arq, chave, comp } = novo()
    const antes = process.env.CENTRAL_COFRE
    process.env.CENTRAL_COFRE = arq
    vi.resetModules()
    try {
      const m = await import("./cofre.mjs")
      const cofre = m.criarCofre(arq, { compartilhado: comp, plataforma: "linux", env: {}, chave })
      await cofre.salvar("backup", { senha: "senha-do-backup-1" })
      const feito = await m.backupSemanal(cofre, Date.parse("2026-10-01"))
      expect(path.dirname(feito)).toBe(path.join(dir, "backups"))
      expect(fs.statSync(feito).mode & 0o777).toBe(0o600)
    } finally {
      if (antes === undefined) delete process.env.CENTRAL_COFRE; else process.env.CENTRAL_COFRE = antes
    }
  })
})

describe("onde fica o cofre", () => {
  it("Windows: o mesmo caminho de sempre, mesmo com CENTRAL_LOCAL", () => {
    const env = { LOCALAPPDATA: path.join("C:", "Users", "x", "AppData", "Local"), CENTRAL_LOCAL: path.join("D:", "outro") }
    expect(caminhosCofre({ plataforma: "win32", env })).toMatchObject({ arquivo: path.join(env.LOCALAPPDATA, "CentralProjetos", "credenciais.json") })
    expect(caminhosCofre({ plataforma: "win32", env: { ...env, CENTRAL_COFRE: path.join("E:", "c.json") } }).arquivo).toBe(path.join("E:", "c.json"))
  })
  it("Linux: arquivo e chave na CENTRAL_LOCAL (no Railway, /data/local)", () => {
    expect(caminhosCofre({ plataforma: "linux", env: { CENTRAL_LOCAL: path.join("/data", "local") } }))
      .toEqual({ arquivo: path.join("/data", "local", "credenciais.json"), chave: path.join("/data", "local", "chave-cofre") })
  })
})
