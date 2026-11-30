import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { criarCofre } from "./cofre.mjs"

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

  it("senha que não abre (outro usuário/PC) vira erro claro", async () => {
    const arq = path.join(tmp, "estragado.json")
    fs.writeFileSync(arq, JSON.stringify({ versao: 1, sistemas: { zeev: { usuario: "x", senha: "00ff" } } }))
    await expect(criarCofre(arq).ambiente("zeev")).rejects.toThrow(/não abre/)
  }, 30000)
})

describe("chave compartilhada entre os PCs (Groq, 29/11/2026)", () => {
  it("grava na pasta de dados (OneDrive), abre em outro PC, nunca volta para a tela; as outras senhas seguem no PC", async () => {
    const local = path.join(tmp, "pc1.json"), comp = path.join(tmp, "dados", "integracoes", "segredos-compartilhados.json")
    const pc1 = criarCofre(local, { compartilhado: comp })
    const r = await pc1.salvar("groq", { chave: "sk-123", modelo: "m1" })
    expect(JSON.stringify(r)).not.toContain("sk-123")
    expect(r.sistemas.find(s => s.id === "groq").completo).toBe(true)
    expect(fs.existsSync(local)).toBe(false) // nada do Groq no arquivo do PC
    // o outro PC (outro arquivo local, mesma pasta de dados) lê sem DPAPI
    const pc2 = criarCofre(path.join(tmp, "pc2.json"), { compartilhado: comp })
    expect(await pc2.ambiente("groq")).toEqual({ GROQ_API_KEY: "sk-123", GROQ_MODEL: "m1" })
    // chave vazia mantém; apagar limpa nos dois
    await pc2.salvar("groq", { chave: "", modelo: "m2" })
    expect(await pc1.ambiente("groq")).toEqual({ GROQ_API_KEY: "sk-123", GROQ_MODEL: "m2" })
    await pc1.apagar("groq")
    expect(await pc2.ambiente("groq")).toEqual({})
  })
})

describe("fora do Windows (servidor Linux): credenciais pelas variáveis de ambiente", () => {
  const env = { ENGV10_EMAIL: "conta@exemplo.com", ENGV10_PASSWORD: "segredo-de-teste-1", GD_EMAIL: "outra@exemplo.com", GROQ_API_KEY: "chave-de-teste-9" }
  const cofre = () => criarCofre(path.join(tmp, "linux.json"), { compartilhado: path.join(tmp, "linux-comp.json"), plataforma: "linux", env })

  it("ambiente() lê das variáveis de ambiente, sem PowerShell nem DPAPI", async () => {
    expect(await cofre().ambiente("engv10")).toEqual({ ENGV10_EMAIL: "conta@exemplo.com", ENGV10_PASSWORD: "segredo-de-teste-1" })
    expect(await cofre().ambiente("greendocs")).toEqual({ GD_EMAIL: "outra@exemplo.com" })
    expect(await cofre().ambiente("groq")).toEqual({ GROQ_API_KEY: "chave-de-teste-9" })
    expect(await cofre().ambiente("zeev")).toEqual({})
    expect(await cofre().ambiente("outlook")).toEqual({})
  })

  it("resumo: cada sistema 'definido pelo servidor', só leitura, sem nenhum valor", async () => {
    const r = await cofre().resumo()
    expect(r.servidor).toBe(true)
    const texto = JSON.stringify(r)
    for (const v of Object.values(env)) expect(texto).not.toContain(v)
    const eng = r.sistemas.find(s => s.id === "engv10")
    expect(eng.completo).toBe(true)
    expect(eng.servidor).toBe(true)
    expect(r.sistemas.find(s => s.id === "zeev").completo).toBe(false)
    expect(r.sistemas.some(s => s.id === "backup")).toBe(false) // backup do cofre é coisa do PC
  })

  it("gravar, apagar e backup recusam com mensagem clara e não criam arquivo", async () => {
    await expect(cofre().salvar("engv10", { senha: "x" })).rejects.toThrow(/variáveis de ambiente/)
    await expect(cofre().apagar("engv10")).rejects.toThrow(/variáveis de ambiente/)
    await expect(cofre().exportar("senha-longa-1")).rejects.toThrow(/variáveis de ambiente/)
    await expect(cofre().importar("senha-longa-1", { tipo: "central-cofre" })).rejects.toThrow(/variáveis de ambiente/)
    expect(fs.existsSync(path.join(tmp, "linux.json"))).toBe(false)
  })
})
