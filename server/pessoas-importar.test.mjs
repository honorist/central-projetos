import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { candidatosImportacao, pessoasDoOrganograma } from "./pessoas-importar.mjs"
import { validarProjeto } from "./esquema.mjs"

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-pessoas-"))
const html = `<script>const DADOS = { "pessoas": [
{"id":"ana","nome":"Ana Souza","cargo":"Gerente","reportaA":null,"empresa":"EMPX","papel":"gerencia"},
{"id":"joao","nome":"Joaquim Leme","cargo":"Consultor","reportaA":"ana","empresa":"TAUMONTAGENS","papel":"consultor","grupo":"MECÂNICO","carteira":["p-1","e-2"]},
{"id":"tst","nome":"Pedro Alves","cargo":"Técnico de segurança","reportaA":"ana","empresa":"TAUMONTAGENS","grupo":"SEGURANÇA"},
{"id":"vaga","nome":"A definir","cargo":"Projetista","reportaA":"joao","empresa":"Contratada Exemplo"},
{"id":"arthur","nome":"Arthur Obra","cargo":"Coordenador projetos","reportaA":"ana","empresa":"TAUMONTAGENS"},
{"id":"sup","nome":"Sueli Campo","cargo":"Supervisor projetos","reportaA":"arthur","empresa":"TAUMONTAGENS"},
{"id":"mon","nome":"Marta Compras","cargo":"Especialista de compras","reportaA":"ana","empresa":"EMPX","grupo":"COMPRAS"},
{"id":"temp","nome":"Temporário Um","cargo":"Projetista","empresa":"Contratada Exemplo","temporario":true}
]};
const GRUPOS_VISUAIS = [ { titulo: 'Equipe de obras', raizes: ['arthur'] } ];</script>`

describe("importação de pessoas (só leitura)", () => {
  it("lê o Organograma: sem vagas nem temporários; divisão pela árvore (obras = Implantação, compras = Suprimentos)", () => {
    const r = pessoasDoOrganograma(html)
    expect(r.map(p => p.nome)).toEqual(["Ana Souza", "Joaquim Leme", "Pedro Alves", "Arthur Obra", "Sueli Campo", "Marta Compras"])
    const div = Object.fromEntries(r.map(p => [p.nome, p.divisao]))
    expect(div).toMatchObject({ "Ana Souza": "Engenharia", "Joaquim Leme": "Engenharia", "Arthur Obra": "Implantação", "Sueli Campo": "Implantação", "Marta Compras": "EMPX – Suprimentos" })
    expect(r[0]).toEqual({ nome: "Ana Souza", cargo: "Gerente", empresa: "EMPX", divisao: "Engenharia", origem: "organograma" })
  })
  it("junta a Status Engenharia e os apelidos do GreenDocs como outros nomes", () => {
    const org = path.join(tmp, "organograma.html"), st = path.join(tmp, "equipe-status.json"), ap = path.join(tmp, "apelidos.json")
    fs.writeFileSync(org, html)
    fs.writeFileSync(st, JSON.stringify([{ nome: "Ana Souza", nomesGreenDocs: ["ANA S SOUZA"] }, { nome: "Maria Nova", cargo: "Projetista", nomesGreenDocs: [] }]))
    fs.writeFileSync(ap, JSON.stringify({ "Joaquim Leme": ["Joao L. Lima"] }))
    const r = candidatosImportacao({ organograma: org, equipeStatus: st, apelidos: ap })
    expect(r.pessoas.find(p => p.nome === "Ana Souza").outrosNomes).toEqual(["ANA S SOUZA"])
    expect(r.pessoas.find(p => p.nome === "Joaquim Leme").outrosNomes).toEqual(["Joao L. Lima"])
    expect(r.pessoas.find(p => p.nome === "Maria Nova")).toMatchObject({ cargo: "Projetista", origem: "greendocs" })
    expect(candidatosImportacao({ organograma: path.join(tmp, "nao-existe.html") }).fontes[0].erro).toBeTruthy()
  })
  it("esquema do projeto aceita a equipe e recusa área ou campo errado", () => {
    expect(validarProjeto({ nome: "X", equipe: [{ pessoaId: "u_1", area: "Operação", funcao: "Cliente interno", reportaA: "u_2" }] })).toBeNull()
    expect(validarProjeto({ nome: "X", equipe: [{ pessoaId: "u_1", funcao: "Consultor" }], organogramaAjustes: { u_1: { ajuste: { dx: 8 } } } })).toBeNull() // área agora é opcional
    expect(validarProjeto({ nome: "X", equipe: [{ pessoaId: "u_1", area: "RH" }] })).toMatch(/área/)
    expect(validarProjeto({ nome: "X", equipe: [{ pessoaId: "u_1", area: "Operação", cor: "x" }] })).toMatch(/campo desconhecido/)
    expect(validarProjeto({ nome: "X", equipe: [{ area: "Operação" }] })).toMatch(/pessoaId/)
    expect(validarProjeto({ nome: "X", organogramaAjustes: [] })).toMatch(/objeto/)
  })
})
