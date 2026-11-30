import { describe, expect, it } from "vitest"
import { lerOrganizacao, pedidoOrganizar, temDataNoTexto } from "./notas-organizar.mjs"

const json = { decisoes: ["Trepanação fica com a Zeta"], combinados: [{ texto: "Enviar ET rev.1", quem: "Contratada Exemplo", prazo: "2026-12-05", evidencia: "até 05/12" }], riscos: ["Fornecedor sem data do skid"] }
const TEXTO = "Reunião: decidimos a Zeta. Contratada Exemplo envia a ET até 05/12. Skid sem data."

describe("organizar a nota (29/11/2026): leitura da resposta da IA", () => {
  it("JSON puro, dentro de ```json ou com texto em volta: mesmo resultado", () => {
    const esperado = lerOrganizacao(JSON.stringify(json), TEXTO)
    expect(esperado).toEqual({ ...json, combinados: [{ texto: "Enviar ET rev.1", quem: "Contratada Exemplo", prazo: "2026-12-05" }] })
    expect(lerOrganizacao("```json\n" + JSON.stringify(json) + "\n```", TEXTO)).toEqual(esperado)
    expect(lerOrganizacao("Claro! Aqui está:\n" + JSON.stringify(json) + "\nEspero ter ajudado.", TEXTO)).toEqual(esperado)
  })
  it("sem JSON ou JSON quebrado: listas vazias", () => {
    const vazio = { decisoes: [], combinados: [], riscos: [] }
    expect(lerOrganizacao("não consegui", TEXTO)).toEqual(vazio)
    expect(lerOrganizacao("{ decisoes: [", TEXTO)).toEqual(vazio)
  })
  it("prazo só fica com data válida E com o trecho do próprio combinado (evidencia) no registro e com data; a IA não inventa", () => {
    const r = (evidencia, prazo = "2026-12-02") => JSON.stringify({ combinados: [{ texto: "Ver isso", quem: "Gustavo", prazo, ...(evidencia !== undefined ? { evidencia } : {}) }] })
    expect(lerOrganizacao(r("até 02/12"), "o Gustavo vai ver isso").combinados[0].prazo).toBeNull()
    expect(lerOrganizacao(r("até 02/12"), "o Gustavo vê até 02/12").combinados[0].prazo).toBe("2026-12-02")
    expect(lerOrganizacao(r(undefined), "o Gustavo vê até 02/12").combinados[0].prazo).toBeNull()
    expect(lerOrganizacao(r("até 02/12", "02/12"), "até 02/12").combinados[0].prazo).toBeNull()
    expect(lerOrganizacao(r("até 31/02", "2026-02-31"), "até 31/02").combinados[0].prazo).toBeNull()
  })
  it("revisão final: a data de um combinado não vale para outro (\"Gustavo até 10/12; Ana revisa o P&ID\")", () => {
    const texto = "Gustavo manda o croqui até 10/12; Ana revisa o P&ID."
    const resp = JSON.stringify({ combinados: [
      { texto: "Mandar o croqui", quem: "Gustavo", prazo: "2026-12-10", evidencia: "até 10/12" },
      { texto: "Revisar o P&ID", quem: "Ana", prazo: "2026-12-10", evidencia: "Ana revisa o P&ID" },
      { texto: "Outra", quem: "Ana", prazo: "2026-12-10", evidencia: "trecho que não está no registro, até 10/12" },
    ] })
    expect(lerOrganizacao(resp, texto, "2026-11-29").combinados.map(c => c.prazo)).toEqual(["2026-12-10", null, null])
  })
  it("quem vazio, - ou ? vira null; apara espaços; tira vazios e repetidos; sem travessão", () => {
    const r = JSON.stringify({
      decisoes: ["  A — B  ", "a, b", ""],
      combinados: [{ texto: " Enviar ", quem: " - " }, { texto: "enviar", quem: "Contratada Exemplo" }, { texto: "Ligar", quem: "?" }, { texto: "Pedir", quem: "" }, { texto: "  " }],
      riscos: ["R1", "r1"],
    })
    const o = lerOrganizacao(r, "texto")
    expect(o.decisoes).toEqual(["A, B"])
    expect(o.combinados).toEqual([{ texto: "Enviar", quem: null, prazo: null }, { texto: "Ligar", quem: null, prazo: null }, { texto: "Pedir", quem: null, prazo: null }])
    expect(o.riscos).toEqual(["R1"])
  })
})

describe("temDataNoTexto", () => {
  it.each(["até 05/12", "dia 5", "amanhã", "na sexta", "semana que vem", "2026-12-02", "até segunda-feira", "fim do mês", "hoje à tarde", "até hoje", "até 05.12.2026", "em 15 dias", "prazo de duas semanas", "na próxima quinta"])("tem data: %s", t => {
    expect(temDataNoTexto(t)).toBe(true)
  })
  it.each(["o Gustavo vai ver isso", "Contratada Exemplo envia a ET", "R$ 5.000", "segunda opção é trocar a válvula", "tubo de 3/4 pol", "tubo de 1/2\"", "hoje o sistema parou", "quinta caldeira", "RC 109999009", "rev. 1"])("sem data: %s", t => {
    expect(temDataNoTexto(t)).toBe(false)
  })
})

describe("pedidoOrganizar", () => {
  it("leva o texto, a data do registro, o projeto, o cadastro e as regras de não inventar e de prazo nulo", () => {
    const p = pedidoOrganizar("Contratada Exemplo envia a ET", { data: "2026-11-29", projeto: "Reforma da casa de bombas", pessoas: ["Gustavo Lima Prado"] })
    expect(p).toContain("Contratada Exemplo envia a ET")
    expect(p).toContain("2026-11-29")
    expect(p).toContain("Reforma da casa de bombas")
    expect(p).toContain("Gustavo Lima Prado")
    expect(p).toMatch(/não invente/i)
    expect(p).toMatch(/prazo.*null/i)
    expect(p).toMatch(/evidencia/)
    expect(p).not.toMatch(/[—–]/)
  })
  it("corta texto e cadastro gigantes", () => {
    const p = pedidoOrganizar("x".repeat(30000), { data: "2026-11-29", projeto: "P", pessoas: Array.from({ length: 500 }, (_, i) => `Pessoa ${i}`) })
    expect(p).not.toContain("x".repeat(20001))
    expect(p).not.toContain("Pessoa 250")
  })
})

describe("a Central faz a conta da data, não a IA (29/11/2026: a IA pôs 'na sexta' em 02/12, uma quarta)", () => {
  const REG = "2026-11-29" // domingo
  const um = (evidencia, prazo, texto = evidencia) => lerOrganizacao(JSON.stringify({ combinados: [{ texto: "x", quem: "eu", prazo, evidencia }] }), texto, REG).combinados[0].prazo
  it.each([
    ["na sexta", "2026-12-02", "2026-12-04"],
    ["até segunda-feira", "2026-12-01", "2026-11-30"],
    ["na próxima quinta", "2026-12-01", "2026-12-03"],
    ["amanhã", "2026-12-05", "2026-11-30"],
    ["depois de amanhã", "2026-12-05", "2026-12-01"],
    ["até hoje", "2026-12-05", "2026-11-29"],
    ["em 15 dias", "2026-12-01", "2026-12-14"],
    ["prazo de duas semanas", "2026-12-01", "2026-12-13"],
    ["até 05/12", "2026-12-06", "2026-12-05"],
    ["até 05.12.2026", "2026-12-06", "2026-12-05"],
    ["até 10/01", "2026-01-10", "2027-01-10"],
    ["dia 5", "2026-11-05", "2026-12-05"],
    ["dia 30", "2026-12-30", "2026-11-30"],
    ["fim do mês", "2026-12-15", "2026-11-30"],
  ])("%s: IA disse %s, fica %s", (ev, ia, certo) => {
    expect(um(ev, ia)).toBe(certo)
  })
  it("vago (semana que vem): fica a data da IA só se cair na semana seguinte", () => {
    expect(um("semana que vem", "2026-12-08")).toBe("2026-12-08")
    expect(um("semana que vem", "2026-12-30")).toBeNull()
  })
})
