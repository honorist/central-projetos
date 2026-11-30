import { describe, expect, it } from "vitest"
import { favoritosDe, juntarFavoritos, TELA_FAVORITOS, visoesDaTela, visoesDeProjetos, visoesQueFaltamSubir } from "./preferencias"
import type { Visao } from "./tipos"

const v = (x: Partial<Visao>) => ({ id: x.nome ?? "v", nome: "v", tipo: "tabela", criadoEm: "", atualizadoEm: "", ...x }) as Visao
const lista = [
  v({ nome: "Minha carteira", filtros: { fase: "Execução" } }),
  v({ nome: "EMPX", tela: "pessoas", estado: { busca: "empx" } }),
  v({ nome: "Atrasados", tela: "documentos", estado: { ordem: "dias" } }),
  v({ nome: "Favoritos", tela: TELA_FAVORITOS, estado: ["p1", "p2"] }),
]

describe("preferências que valem nos dois PCs (guardadas na coleção de visões)", () => {
  it("as visões da lista de Projetos não se misturam com as das outras telas nem com os favoritos", () => {
    expect(visoesDeProjetos(lista).map(x => x.nome)).toEqual(["Minha carteira"])
    expect(visoesDaTela(lista, "pessoas").map(x => x.nome)).toEqual(["EMPX"])
    expect(visoesDaTela(lista, "tarefas")).toEqual([])
  })
  it("favoritos: a lista de ids gravada; sem registro (ou estragado), vazio", () => {
    expect(favoritosDe(lista)).toEqual(["p1", "p2"])
    expect(favoritosDe([])).toEqual([])
    expect(favoritosDe([v({ tela: TELA_FAVORITOS, estado: "x" })])).toEqual([])
    expect(favoritosDe([v({ tela: TELA_FAVORITOS, estado: ["p1", 3, null] })])).toEqual(["p1"])
  })
  it("migração: sobem só as visões locais que ainda não existem com aquele nome naquela tela", () => {
    const locais = [{ nome: "EMPX", estado: { busca: "outra" } }, { nome: "Contratada Exemplo", estado: { busca: "contratada" } }]
    expect(visoesQueFaltamSubir(locais, lista, "pessoas")).toEqual([{ nome: "Contratada Exemplo", estado: { busca: "contratada" } }])
    expect(visoesQueFaltamSubir(locais, lista, "tarefas")).toEqual(locais)
    expect(visoesQueFaltamSubir([], lista, "pessoas")).toEqual([])
  })
  it("migração dos favoritos: junta os deste PC com os já sincronizados, sem repetir", () => {
    expect(juntarFavoritos(["p1", "p2"], ["p2", "p9"])).toEqual(["p1", "p2", "p9"])
    expect(juntarFavoritos([], ["p9"])).toEqual(["p9"])
  })
})
