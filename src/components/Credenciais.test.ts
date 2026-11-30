import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import type { Credenciais } from "@/lib/api"
import { PainelCofre } from "./Credenciais"

const cofre: Credenciais = {
  arquivo: "%LOCALAPPDATA%\\CentralProjetos\\cred.json",
  sistemas: [
    { id: "greendocs", rotulo: "GreenDocs", campos: [{ chave: "GD_EMAIL", rotulo: "E-mail", secreto: false, opcional: false, definido: true, valor: "a@b.com" }, { chave: "GD_SENHA", rotulo: "Senha", secreto: true, opcional: false, definido: true }], completo: true, salvoEm: "2026-11-29T10:00:00Z" },
    { id: "zeev", rotulo: "Zeev", campos: [{ chave: "ZEEV_SENHA", rotulo: "Senha", secreto: true, opcional: false, definido: false }], completo: false, salvoEm: null },
  ],
}
const tela = (master: boolean) => renderToStaticMarkup(createElement(PainelCofre, { cofre, master, aoMudar: () => {} }))

describe("senhas dos sistemas: só o master grava", () => {
  it("quem não é master vê só a situação de cada sistema, sem gravar, testar, apagar nem backup", () => {
    const html = tela(false)
    expect(html).toContain("Só o master mexe nas senhas dos sistemas.")
    expect(html).toContain("GreenDocs")
    expect(html).toContain("guardada")
    expect(html).toContain("falta senha")
    for (const proibido of ["Guardar", "Testar", "Apagar", "Exportar backup", "Restaurar de um arquivo", "<input", "<form"]) {
      expect(html, proibido).not.toContain(proibido)
    }
  })
  it("o master vê as ações", () => {
    const html = tela(true)
    expect(html).not.toContain("Só o master mexe nas senhas dos sistemas.")
    for (const acao of ["Guardar", "Testar", "Apagar", "Exportar backup", "Restaurar de um arquivo"]) expect(html, acao).toContain(acao)
  })
})

describe("senhas no servidor Linux: cofre cifrado com a chave do servidor, editável pelo master", () => {
  const linux: Credenciais = {
    arquivo: "/data/local/credenciais.json",
    cifra: "aes-256-gcm",
    sistemas: [
      { id: "engv10", rotulo: "EngV10", campos: [{ chave: "email", rotulo: "E-mail", secreto: false, opcional: false, definido: true, valor: "a@b.com" }, { chave: "senha", rotulo: "Senha", secreto: true, opcional: false, definido: true, servidor: true }], completo: true, salvoEm: "2026-11-30T10:00:00Z" },
      { id: "rainbow", rotulo: "Rainbow", campos: [{ chave: "usuario", rotulo: "Usuário", secreto: false, opcional: false, definido: true, servidor: true }, { chave: "senha", rotulo: "Senha", secreto: true, opcional: false, definido: true, servidor: true }], completo: true, salvoEm: null },
      { id: "zeev", rotulo: "Zeev", campos: [{ chave: "senha", rotulo: "Senha", secreto: true, opcional: false, definido: false }], completo: false, salvoEm: null },
    ],
  }
  const html = renderToStaticMarkup(createElement(PainelCofre, { cofre: linux, master: true, aoMudar: () => {} }))
  it("o master grava pela tela de novo (formulário, testar, apagar, backup)", () => {
    for (const acao of ["Guardar", "Testar", "Apagar", "Exportar backup", "Restaurar de um arquivo", "<form"]) expect(html, acao).toContain(acao)
    expect(html).not.toContain("Protegidas pelo Windows")
    expect(html).toContain("AES-256-GCM")
    expect(html).toContain("falta senha")
  })
  it("campo que vem da variável de ambiente fica travado e diz 'definido pelo servidor'", () => {
    expect(html).toContain("definido pelo servidor")
    // EngV10: e-mail editável, senha travada; Rainbow inteiro do servidor
    const travados = html.match(/<input[^>]*disabled=""[^>]*>/g) ?? []
    expect(travados).toHaveLength(3)
    for (const t of travados) expect(t).toContain("definido pelo servidor")
  })
})
