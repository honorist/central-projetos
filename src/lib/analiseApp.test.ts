import { describe, expect, it } from "vitest"
import { aplicarMelhoria, linhasDaSugestao, destinoAbaixo, destinoAcima, faixa, fimDoBloco, itensATratar, moverBloco, moverLinha, renumerar, naPrevencao, proximoNumero, pxg, semPrevencao, tituloApp, totalRisco } from "./analiseApp"
import type { AnaliseApp } from "./tipos"

const app = (linhas: AnaliseApp["linhas"]): AnaliseApp => ({ id: "app_1", criadoEm: "", atualizadoEm: "", projetoId: "p_1", linhas })

describe("APP: contas", () => {
  it("PxG multiplica as duas notas e é 0 quando falta uma", () => {
    expect(pxg({ uid: "a", p: 7, g: 10 })).toBe(70)
    expect(pxg({ uid: "a", p: 7 })).toBe(0)
    expect(pxg({ uid: "a" })).toBe(0)
  })
  it("nota fora de 1 a 10 não conta", () => {
    expect(pxg({ uid: "a", p: 11, g: 5 })).toBe(0)
    expect(pxg({ uid: "a", p: 0, g: 5 })).toBe(0)
  })
  it("faixas da legenda do formulário", () => {
    expect(faixa(0)).toBeNull()
    expect(faixa(30)).toBe("B")
    expect(faixa(40)).toBe("M")
    expect(faixa(60)).toBe("M")
    expect(faixa(70)).toBe("A")
  })
  it("total, itens a tratar (40 para cima) e os que ainda estão fora da prevenção", () => {
    const a = app([
      { uid: "1", p: 1, g: 3 },
      { uid: "2", p: 5, g: 8 },
      { uid: "3", p: 7, g: 10, prevencao: true },
      { uid: "4", p: 2, g: 3, prevencao: true },
    ])
    expect(totalRisco(a)).toBe(3 + 40 + 70 + 6)
    expect(itensATratar(a).map(l => l.uid)).toEqual(["2", "3"])
    expect(semPrevencao(a).map(l => l.uid)).toEqual(["2"])
    expect(naPrevencao(a).map(l => l.uid)).toEqual(["3", "4"])
  })
  it("APP sem linhas não quebra", () => {
    expect(totalRisco(app(undefined))).toBe(0)
    expect(itensATratar(app(undefined))).toEqual([])
  })
})

describe("APP: número sequencial por projeto", () => {
  const n = (numero?: string): AnaliseApp => ({ ...app([]), numero })
  it("primeira APP do projeto é a 001", () => {
    expect(proximoNumero([])).toBe("001")
    expect(proximoNumero([n(undefined), n("")])).toBe("001")
  })
  it("segue o maior número já usado, mesmo com buraco ou fora de ordem", () => {
    expect(proximoNumero([n("001"), n("002")])).toBe("003")
    expect(proximoNumero([n("005"), n("002")])).toBe("006")
    expect(proximoNumero([n("099")])).toBe("100")
  })
  it("número com texto conta pelo final", () => {
    expect(proximoNumero([n("REVAMP APP - 02"), n("1")])).toBe("003")
    expect(proximoNumero([n("sem número")])).toBe("001")
  })
})

describe("APP: ID automático por nível", () => {
  const l = (uid: string, nivel?: number) => ({ uid, nivel })
  const ids = (linhas: { uid: string; nivel?: number }[]) => renumerar(linhas).map(x => x.idTexto)
  it("nível conta 1, 2, 3 e subnível conta dentro do de cima", () => {
    expect(ids([l("a"), l("b", 2), l("c", 2), l("d"), l("e", 2), l("f", 3), l("g", 3), l("h", 2)])).toEqual(["1", "1.1", "1.2", "2", "2.1", "2.1.1", "2.1.2", "2.2"])
  })
  it("linha não pula nível e a primeira é sempre nível 1", () => {
    const r = renumerar([l("a", 2), l("b", 3), l("c", 9)])
    expect(r.map(x => x.idTexto)).toEqual(["1", "1.1", "1.1.1"])
    expect(r.map(x => x.nivel)).toEqual([1, 2, 3])
  })
  it("linha que já está certa não é copiada", () => {
    const certa = { uid: "a", nivel: 1, idTexto: "1" }
    expect(renumerar([certa])[0]).toBe(certa)
  })
  it("mover leva os subníveis junto e o ID acompanha o lugar novo", () => {
    const linhas = renumerar([l("a"), l("a1", 2), l("a2", 2), l("b"), l("b1", 2), l("c")])
    const movida = renumerar(moverBloco(linhas, 0, 6)) // a (com a1 e a2) para o fim
    expect(movida.map(x => `${x.uid}=${x.idTexto}`)).toEqual(["b=1", "b1=1.1", "c=2", "a=3", "a1=3.1", "a2=3.2"])
    const sub = renumerar(moverBloco(linhas, 2, 5)) // a2 para dentro do b, depois do b1
    expect(sub.map(x => `${x.uid}=${x.idTexto}`)).toEqual(["a=1", "a1=1.1", "b=2", "b1=2.1", "a2=2.2", "c=3"])
  })
  it("soltar dentro do próprio bloco ou fora da lista não muda nada", () => {
    const linhas = renumerar([l("a"), l("a1", 2), l("b")])
    expect(moverBloco(linhas, 0, 1)).toBe(linhas)
    expect(moverBloco(linhas, 0, 2)).toBe(linhas)
    expect(moverBloco(linhas, 0, 9)).toBe(linhas)
    expect(fimDoBloco(linhas, 0)).toBe(2)
  })
  it("setas: o bloco pula o bloco vizinho inteiro; na ponta não tem para onde ir", () => {
    const linhas = renumerar([l("a"), l("a1", 2), l("b"), l("b1", 2), l("b2", 2)])
    expect(destinoAcima(linhas, 0)).toBeNull()
    expect(destinoAbaixo(linhas, 2)).toBeNull()
    expect(renumerar(moverBloco(linhas, 2, destinoAcima(linhas, 2)!)).map(x => x.uid)).toEqual(["b", "b1", "b2", "a", "a1"])
    expect(renumerar(moverBloco(linhas, 0, destinoAbaixo(linhas, 0)!)).map(x => x.uid)).toEqual(["b", "b1", "b2", "a", "a1"])
    // subnível troca com o irmão
    expect(renumerar(moverBloco(linhas, 4, destinoAcima(linhas, 4)!)).map(x => x.uid)).toEqual(["a", "a1", "b", "b2", "b1"])
    expect(renumerar(moverBloco(linhas, 3, destinoAbaixo(linhas, 3)!)).map(x => x.uid)).toEqual(["a", "a1", "b", "b2", "b1"])
  })
})

describe("APP: arrumação", () => {
  it("move a linha e ignora posição fora da lista", () => {
    expect(moverLinha(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"])
    expect(moverLinha(["a", "b", "c"], 2, 1)).toEqual(["a", "c", "b"])
    const lista = ["a", "b"]
    expect(moverLinha(lista, 0, 5)).toBe(lista)
    expect(moverLinha(lista, 0, -1)).toBe(lista)
  })
  it("título: número e serviço, ou o aviso de sem título", () => {
    expect(tituloApp({ ...app([]), numero: "001", servico: "Bloqueio do GN" })).toBe("001 · Bloqueio do GN")
    expect(tituloApp({ ...app([]), servico: " Bloqueio " })).toBe("Bloqueio")
    expect(tituloApp(app([]))).toBe("APP sem título")
  })
})

describe("APP com IA (29/11/2026): sugestão vira linha, medidas na Prevenção", () => {
  it("linhasDaSugestao: cada sugestão vira linha de nível 1 com etapa, fase, problema, P, G, causa e ação; com medida já vai para a Prevenção", () => {
    const ls = linhasDaSugestao([
      { etapa: "Isolar a linha", fase: "EXECUÇÃO", problema: "Vazamento de GN", p: 4, g: 9, motivo: "gás", causa: "Bloqueio mal feito", acao: "LOTO com dupla verificação" },
      { etapa: null, fase: null, problema: "Atraso na entrega", p: null, g: null, motivo: null, causa: null, acao: null },
    ])
    expect(ls[0]).toMatchObject({ nivel: 1, etapa: "Isolar a linha", fase: "EXECUÇÃO", problema: "Vazamento de GN", p: 4, g: 9, causa: "Bloqueio mal feito", acao: "LOTO com dupla verificação", prevencao: true })
    expect(ls[0].uid).toBeTruthy()
    expect(ls[1]).toMatchObject({ nivel: 1, problema: "Atraso na entrega" })
    expect(ls[1].prevencao).toBeFalsy()
    expect("p" in ls[1]).toBe(false)
    expect(ls[0].uid).not.toBe(ls[1].uid)
  })
  it("aplicarMelhoria: troca problema, causa e ação; P e G só quando vieram; com ação marca a Prevenção; não mexe em responsável e prazo", () => {
    const l = { uid: "x", etapa: "Içar", problema: "pode cair", p: 5, g: 5, responsavel: "Gustavo", prazo: "2026-12-05" }
    expect(aplicarMelhoria(l, { problema: "Queda da carga", causa: "Cinta danificada", acao: "Inspecionar cintas", p: 3, g: 8, motivo: "m" }))
      .toEqual({ problema: "Queda da carga", causa: "Cinta danificada", acao: "Inspecionar cintas", p: 3, g: 8, prevencao: true })
    expect(aplicarMelhoria(l, { problema: "Queda", causa: null, acao: null, p: null, g: null, motivo: null })).toEqual({ problema: "Queda" })
  })
})
