import { describe, expect, it } from "vitest"
import { etiquetas, montarRede, nomesConhecidos, relacionadas, segmentar, tagsDoTexto, trechoDaBusca } from "./rede"
import type { Nota } from "./tipos"

const nota = (id: string, texto: string, extra: Partial<Nota> = {}): Nota =>
  ({ id, titulo: `Reunião ${id}`, data: "2026-10-23", texto, criadoEm: "", atualizadoEm: "", ...extra })

describe("rede de reuniões", () => {
  it("tira #tags do texto, sem confundir com OS #766413 nem com âncora no meio da palavra", () => {
    expect(tagsDoTexto("Tags: #termopares #parada-geral\nOS #766413 e a#b")).toEqual(["termopares", "parada-geral"])
  })
  it("@ com nome conhecido de várias palavras (sem acento também) e @ de uma palavra só", () => {
    const conhecidos = nomesConhecidos([nota("1", "", { participantes: ["Clarice Fontes", "Pessoa 2"] })], [{ nome: "Mateus Lemos" }])
    expect(conhecidos).toEqual(["Clarice Fontes", "Mateus Lemos"])
    const s = segmentar("Combinado com @clarice fontes e @Bruna, ver #caldeira.", conhecidos)
    expect(s.filter(x => x.tipo !== "texto").map(x => [x.tipo, x.texto, "valor" in x ? x.valor : ""])).toEqual([
      ["pessoa", "@clarice fontes", "Clarice Fontes"], ["pessoa", "@Bruna", "Bruna"], ["tag", "#caldeira", "caldeira"],
    ])
    expect(s.map(x => x.texto).join("")).toBe("Combinado com @clarice fontes e @Bruna, ver #caldeira.")
  })
  it("e-mail não vira pessoa", () => {
    expect(segmentar("mande para joao@exemplo.com", []).every(x => x.tipo === "texto")).toBe(true)
  })
  it("rede liga reuniões pela tag e pela pessoa em comum; eu fico fora", () => {
    const notas = [
      nota("a", "Resumo com @Clarice Fontes.\nTags: #termopares", { participantes: ["Clarice Fontes", "Ana Souza"] }),
      nota("b", "Tags: #termopares #rc", { participantes: ["Mateus Lemos"] }),
    ]
    const c = nomesConhecidos(notas)
    const r = montarRede(notas, [], c)
    expect(r.nos.find(n => n.id === "t:termopares")?.grau).toBe(2)
    expect(r.nos.some(n => /hon/i.test(n.rotulo))).toBe(false)
    expect(montarRede(notas, [], c, { soLigados: true }).nos.map(n => n.id).sort()).toEqual(["r:a", "r:b", "t:termopares"])
    expect(relacionadas(notas[0], notas, c).map(x => x.comuns)).toEqual([["#termopares"]])
    expect(etiquetas(notas[0], c).pessoas).toEqual(["Clarice Fontes", "Ana Souza"])
  })
  it("busca acha a linha da transcrição, sem acento", () => {
    expect(trechoDaBusca(nota("x", "", { transcricao: "[00:00:01] Eu: oi\n[00:12:30] Carla: a requisição sai sexta" }), ["requisicao"]))
      .toBe("[00:12:30] Carla: a requisição sai sexta")
  })
})
