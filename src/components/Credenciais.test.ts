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

describe("senhas no servidor (fora do Windows): definidas pelas variáveis de ambiente", () => {
  const servidor: Credenciais = {
    arquivo: "variáveis de ambiente do servidor",
    servidor: true,
    sistemas: [
      { id: "engv10", rotulo: "EngV10", campos: [{ chave: "email", rotulo: "E-mail", secreto: false, opcional: false, definido: true }, { chave: "senha", rotulo: "Senha", secreto: true, opcional: false, definido: true }], completo: true, salvoEm: null, servidor: true },
      { id: "zeev", rotulo: "Zeev", campos: [{ chave: "senha", rotulo: "Senha", secreto: true, opcional: false, definido: false }], completo: false, salvoEm: null, servidor: true },
    ],
  }
  it("mesmo o master vê só a situação: 'definido pelo servidor', sem formulário nem backup", () => {
    const html = renderToStaticMarkup(createElement(PainelCofre, { cofre: servidor, master: true, aoMudar: () => {} }))
    expect(html).toContain("definido pelo servidor")
    expect(html).toContain("variáveis de ambiente")
    expect(html).toContain("falta senha")
    for (const proibido of ["Guardar", "Testar", "Apagar", "Exportar backup", "Restaurar de um arquivo", "<input", "<form", "Senhas sem backup"]) {
      expect(html, proibido).not.toContain(proibido)
    }
  })
})
