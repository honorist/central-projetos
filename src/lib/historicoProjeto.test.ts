import { describe, expect, it } from "vitest"
import { mudancaDaEquipe, valorDoHistorico } from "./historicoProjeto"

const pessoas = [{ id: "a", nome: "Ana" }, { id: "b", nome: "Bruno" }, { id: "c", nome: "Caio" }]

describe("histórico do projeto: valores legíveis", () => {
  it("vazio, texto, número e lista de textos", () => {
    expect(valorDoHistorico(undefined)).toBe("vazio")
    expect(valorDoHistorico("")).toBe("vazio")
    expect(valorDoHistorico("Execução")).toBe("Execução")
    expect(valorDoHistorico(162000)).toBe("162000")
    expect(valorDoHistorico(["x", "y"])).toBe("x, y")
    expect(valorDoHistorico([])).toBe("vazio")
  })
  it("lista de objetos e objeto não viram [object Object]", () => {
    expect(valorDoHistorico([{ data: "2026-11-04", tipo: "fase", texto: "Passou para Execução" }])).toBe('{"data":"2026-11-04","tipo":"fase","texto":"Passou para Execução"}')
    expect(valorDoHistorico({ a: 1 })).toBe('{"a":1}')
  })
})

describe("mudança na equipe, em palavras", () => {
  it("quem entrou, quem saiu, quem mudou de função e quem mudou a quem responde", () => {
    const antes = [{ pessoaId: "a", funcao: "Gerente" }, { pessoaId: "b", funcao: "Engenheiro", reportaA: "a" }]
    const depois = [{ pessoaId: "a", funcao: "Patrocinador" }, { pessoaId: "c", funcao: "Projetista", reportaA: "a" }]
    expect(mudancaDaEquipe(antes, depois, pessoas)).toBe("entrou: Caio (Projetista); saiu: Bruno; mudou de função: Ana (Gerente → Patrocinador)")
    expect(mudancaDaEquipe([{ pessoaId: "b", reportaA: "a" }], [{ pessoaId: "b", reportaA: "c" }], pessoas)).toBe("mudou a quem responde: Bruno")
  })
  it("pessoa fora do cadastro aparece como tal; sem diferença de pessoas ou função, diz que foi só a ordem", () => {
    expect(mudancaDaEquipe([], [{ pessoaId: "zz" }], pessoas)).toBe("entrou: pessoa fora do cadastro")
    expect(mudancaDaEquipe([{ pessoaId: "a" }, { pessoaId: "b" }], [{ pessoaId: "b" }, { pessoaId: "a" }], pessoas)).toBe("só a ordem mudou")
    expect(mudancaDaEquipe(undefined, undefined, pessoas)).toBe("só a ordem mudou")
  })
})
