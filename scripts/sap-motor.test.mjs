import { describe, expect, it } from "vitest"
import { alvDoTexto, celulasDoTexto, gravarChamadas, janelasParaAbrir, numSap, respostaDoMotor, resumoChamadas, tcodeDaChamada, TCODES, vaiPeloVivo } from "./sap-motor.mjs"

describe("motor do SAP (funções puras)", () => {
  it("número no formato do SAP: milhar com ponto, decimal com vírgula, negativo com traço no fim", () => {
    expect(numSap("2.800.000")).toBe(2800000)
    expect(numSap("1.234,56")).toBe(1234.56)
    expect(numSap("60.755-")).toBe(-60755)
    expect(numSap("  0,00 ")).toBe(0)
    expect(numSap("")).toBe(0)
    expect(numSap(undefined)).toBe(0)
    expect(numSap("abc")).toBe(0)
  })
  it("só transações de consulta na lista branca", () => {
    expect(TCODES).toEqual(expect.arrayContaining(["S_ALR_87013558", "ME5A", "ME53N"]))
    expect(TCODES.some(t => /^ME51|^ME21|^FB/.test(t))).toBe(false)
  })
})

describe("exportação do SAP para arquivo (em vez de ler célula a célula)", () => {
  it("ALV em texto com tabuladores: colunas pela posição, sem as colunas de marca nem a linha de total", () => {
    // trecho real das partidas de real (S_ALR_87013558), 05/11/2026; os títulos do arquivo vêm abreviados
    const texto = "﻿05.11.2026          Saída dinâmica de lista\r\n\r\n\r\n" +
      "\t\tDt.lçto.\tDenominação\tDoc.compra\t    Valor/MObj\tMdObj\r\n\r\n" +
      "\t\t15.12.2025\t@historico_automatico\t3799999001\t 2.070.382,10\tBRL\r\n" +
      "\t\t08.01.2026\tMontagem do skid\t3599999002\t   140.184,69\tBRL\r\n\r\n" +
      "\t*\t\t\t\t 2.210.566,79\tBRL\r\n"
    const colunas = [{ nome: "BUDAT", titulo: "Dt.lçto." }, { nome: "SGTXT", titulo: "Denominação" }, { nome: "EBELN", titulo: "Doc.compras" }, { nome: "WOGBTR", titulo: "Valor/MObj" }, { nome: "OWAER", titulo: "MdObj" }]
    const a = alvDoTexto(texto, colunas)
    expect(a.colunas).toBe(colunas)
    expect(a.linhas).toEqual([
      ["15.12.2025", "@historico_automatico", "3799999001", "2.070.382,10", "BRL"],
      ["08.01.2026", "Montagem do skid", "3599999002", "140.184,69", "BRL"],
    ])
    expect(a.total).toBe(2)
  })
  it("ALV: número de colunas do arquivo diferente da grade = erro (aí lê célula a célula)", () => {
    expect(() => alvDoTexto("\t\tA\tB\r\n\t\t1\t2\r\n", [{ nome: "A" }])).toThrow(/colunas/)
  })
  it("ALV vazio (só cabeçalho): nenhuma linha", () => {
    expect(alvDoTexto("\r\n\t\tA\tB\r\n", [{ nome: "A" }, { nome: "B" }]).linhas).toEqual([])
  })
  it("lista clássica não convertida: células com a mesma coluna e linha dos lbl[col,lin]", () => {
    // trecho real da carteira (S_ALR_87013558): lbl[4,15] = PEP, lbl[73,15] = Real
    const linhas = Array(15).fill("")
    linhas[13] = "|   Objeto                                                   |Orçamento |   Real   |"
    linhas[15] = "|   PEP 504-E.99.9.00002           Estação de medição d      |  620.000 |  457.757 |"
    linhas[16] = "| --  PEP 504-E.99.9.00002.703       Estação de medição d    |        0 |  457.757 |"
    linhas[14] = "-------------------------------------------------------------------- ---------- ----------"
    const cel = celulasDoTexto("﻿" + linhas.join("\r\n"))
    expect(cel).toContainEqual([4, 15, "PEP 504-E.99.9.00002"])
    expect(cel).toContainEqual([35, 15, "Estação de medição d"])
    expect(cel).toContainEqual([62, 15, "  620.000 "])
    expect(cel).toContainEqual([73, 15, "  457.757 "])
    expect(cel).toContainEqual([6, 16, "PEP 504-E.99.9.00002.703"])
    // moldura e traços não viram célula
    expect(cel.some(([, l]) => l === 14)).toBe(false)
    expect(cel.some(([, , t]) => /^-+$/.test(t.trim()))).toBe(false)
  })
})

describe("exportação: negativo no formato da grade", () => {
  it("o arquivo traz -292,12 e a grade mostra 292,12-: fica como a grade", () => {
    const a = alvDoTexto("\t\tA\tB\tC\r\n\t\t-292,12\t-1.234\t10-20\r\n", [{ nome: "A" }, { nome: "B" }, { nome: "C" }])
    expect(a.linhas).toEqual([["292,12-", "1.234-", "10-20"]])
  })
})

describe("quantas janelas a coleta pode abrir (pedido do usuário: não atrapalhar o SAP dele)", () => {
  it("SAP aberto pelo usuário com 2 janelas ou mais: nenhuma (não mexe no SAP dele)", () => {
    expect(janelasParaAbrir({ pedidas: 2, existentes: 2, doUsuario: true })).toBe(0)
    expect(janelasParaAbrir({ pedidas: 1, existentes: 3, doUsuario: true })).toBe(0)
  })
  it("SAP aberto pelo usuário com 1 janela: só o que cabe no limite de 3 do SAP", () => {
    expect(janelasParaAbrir({ pedidas: 2, existentes: 1, doUsuario: true })).toBe(2)
    expect(janelasParaAbrir({ pedidas: 1, existentes: 1, doUsuario: true })).toBe(1)
  })
  it("SAP aberto pela coleta (login dela = 1 janela): as 2 dela", () => {
    expect(janelasParaAbrir({ pedidas: 2, existentes: 1, doUsuario: false })).toBe(2)
  })
  it("nunca passa do limite do SAP (o 'Número máximo de modos' empilhava avisos)", () => {
    expect(janelasParaAbrir({ pedidas: 2, existentes: 2, doUsuario: false })).toBe(1)
    expect(janelasParaAbrir({ pedidas: 2, existentes: 3, doUsuario: false })).toBe(0)
  })
})

describe("cronômetro das chamadas ao SAP", () => {
  it("a transação de cada chamada é a última aberta naquela janela", () => {
    const mapa = new Map()
    // janela nova: o id só vem na resposta
    expect(tcodeDaChamada({ acao: "abrir", tcode: "ME5A" }, undefined, { sessao: { id: "s1" } }, mapa)).toBe("ME5A")
    expect(tcodeDaChamada({ acao: "agir", sessao: "s1" }, "s1", {}, mapa)).toBe("ME5A")
    // troca de transação na mesma janela
    expect(tcodeDaChamada({ acao: "abrir", tcode: "ME53N", sessao: "s1" }, "s1", { sessao: { id: "s1" } }, mapa)).toBe("ME53N")
    expect(tcodeDaChamada({ acao: "ler_alv", sessao: "s1" }, "s1", {}, mapa)).toBe("ME53N")
    // outra janela não se mistura; chamada sem janela (status, logar) fica sem transação
    expect(tcodeDaChamada({ acao: "ler_tela", sessao: "s2" }, "s2", {}, mapa)).toBe("")
    expect(tcodeDaChamada({ acao: "status" }, undefined, { sessoes: [] }, mapa)).toBe("")
    // rótulo: a ME53N é aberta pela ME5A (duplo clique), então quem chama diz que aquela ME5A é o caminho da ME53N
    expect(tcodeDaChamada({ acao: "abrir", tcode: "ME5A", sessao: "s3" }, "s3", {}, mapa, "ME53N (pela ME5A)")).toBe("ME53N (pela ME5A)")
    expect(tcodeDaChamada({ acao: "agir", sessao: "s3" }, "s3", {}, mapa)).toBe("ME53N (pela ME5A)")
    expect(tcodeDaChamada({ acao: "abrir", tcode: "ME5A", sessao: "s3" }, "s3", {}, mapa)).toBe("ME5A")
    // abertura que falhou (sem resposta) ainda conta para a transação pedida
    expect(tcodeDaChamada({ acao: "abrir", tcode: "ME2N" }, undefined, undefined, mapa)).toBe("ME2N")
  })
  it("resumo por transação e ação: quantas, tempo total, a mais lenta e as falhas, do mais caro para o mais barato", () => {
    const r = resumoChamadas([
      { acao: "agir", tcode: "ME5A", ms: 1000, ok: true },
      { acao: "agir", tcode: "ME5A", ms: 3000, ok: false },
      { acao: "ler_alv", tcode: "ME5A", ms: 500, ok: true },
      { acao: "status", tcode: "", ms: 6000, ok: true },
      { acao: "abrir", tcode: "ME2N", ms: 2000, ok: true, dentro: 1700, tela: 900 },
      { acao: "abrir", tcode: "ME2N", ms: 1000, ok: true, dentro: 800, tela: 100 },
    ])
    // o que o sap.js mediu por dentro: leitura de tela somada e o resto (subir o motor) = ms - dentro
    expect(r.find(g => g.tcode === "ME2N")).toMatchObject({ n: 2, ms: 3000, tela: 1000, fora: 500 })
    expect(r.find(g => g.tcode === "")).toMatchObject({ tela: 0, fora: 0 })
    expect(r).toEqual([
      { tcode: "", acao: "status", n: 1, ms: 6000, max: 6000, falhas: 0, tela: 0, fora: 0 },
      { tcode: "ME5A", acao: "agir", n: 2, ms: 4000, max: 3000, falhas: 1, tela: 0, fora: 0 },
      { tcode: "ME2N", acao: "abrir", n: 2, ms: 3000, max: 2000, falhas: 0, tela: 1000, fora: 500 },
      { tcode: "ME5A", acao: "ler_alv", n: 1, ms: 500, max: 500, falhas: 0, tela: 0, fora: 0 },
    ])
    expect(resumoChamadas([])).toEqual([])
  })
})

describe("cronômetro das chamadas: gravação", () => {
  it("uma linha por coleta em sap-chamadas-<mês>.jsonl, com o resumo e a lista; sem chamadas não grava", async () => {
    const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path")
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "central-chamadas-"))
    try {
      gravarChamadas(pasta, { lista: [] })
      expect(fs.readdirSync(pasta)).toEqual([])
      const lista = [{ t: 0, acao: "abrir", tcode: "ME5A", sessao: "s1", ms: 1200, ok: true }, { t: 1200, acao: "ler_alv", tcode: "ME5A", sessao: "s1", ms: 300, ok: true }]
      gravarChamadas(pasta, { inicio: Date.UTC(2026, 10, 11, 11, 0, 0), rotulo: "--rc 1", lista })
      const [arq] = fs.readdirSync(pasta)
      expect(arq).toMatch(/^sap-chamadas-\d{4}-\d{2}\.jsonl$/)
      const linhas = fs.readFileSync(path.join(pasta, arq), "utf8").trim().split("\n")
      expect(linhas).toHaveLength(1)
      expect(JSON.parse(linhas[0])).toMatchObject({ rotulo: "--rc 1", inicio: "2026-11-11T11:00:00.000Z", chamadas: 2, somaMs: 1500, lista, resumo: [{ tcode: "ME5A", acao: "abrir", n: 1, ms: 1200 }, { tcode: "ME5A", acao: "ler_alv", n: 1, ms: 300 }] })
    } finally { fs.rmSync(pasta, { recursive: true, force: true }) }
  })
})

describe("motor vivo (um processo por janela)", () => {
  it("só vão pelo vivo as ações de uma janela já aberta; abrir janela nova, status, login e fechar não", () => {
    const ligado = { ligado: true }
    expect(vaiPeloVivo({ acao: "agir", sessao: "s1" }, ligado)).toBe(true)
    expect(vaiPeloVivo({ acao: "abrir", tcode: "ME5A", sessao: "s1" }, ligado)).toBe(true)
    expect(vaiPeloVivo({ acao: "ler_alv", sessao: "s1" }, ligado)).toBe(true)
    expect(vaiPeloVivo({ acao: "abrir", tcode: "ME5A" }, ligado)).toBe(false)
    expect(vaiPeloVivo({ acao: "status" }, ligado)).toBe(false)
    expect(vaiPeloVivo({ acao: "logar" }, ligado)).toBe(false)
    expect(vaiPeloVivo({ acao: "fechar", sessao: "s1" }, ligado)).toBe(false)
    expect(vaiPeloVivo({ acao: "fechar_conexao", conexao: "c" }, ligado)).toBe(false)
    expect(vaiPeloVivo({ acao: "agir", sessao: "s1" }, { ligado: false })).toBe(false)
  })
  it("resposta do sap.js: devolve o r com o tempo escondido, e o erro do SAP vira exceção", () => {
    const r = respostaDoMotor('\uFEFF{"ok":true,"r":{"sessao":{"id":"s1"}},"ms":{"total":900,"tela":300}}')
    expect(r).toEqual({ sessao: { id: "s1" } })
    expect(r.__ms).toEqual({ total: 900, tela: 300 })
    expect(() => respostaDoMotor('{"ok":false,"erro":"Campo nao encontrado: x"}')).toThrow("Campo nao encontrado: x")
    expect(() => respostaDoMotor("lixo")).toThrow(/Saída inválida/)
    // status não tem "r": devolve o objeto inteiro
    expect(respostaDoMotor('{"ok":true,"sessoes":[]}')).toMatchObject({ sessoes: [] })
  })
})

describe("janela do SAP travada (02/12/2026: 12 x 4 min parados nas janelas presas)", () => {
  it("abrir/status/fechar esperam até 90 s; relatório e login, 4 min", async () => {
    const { limiteDaChamada } = await import("./sap-motor.mjs")
    expect(limiteDaChamada({ acao: "abrir" })).toBe(90000)
    expect(limiteDaChamada({ acao: "status" })).toBe(90000)
    expect(limiteDaChamada({ acao: "agir" })).toBe(240000)
    expect(limiteDaChamada({ acao: "logar" })).toBe(240000)
  })
  it("janela presa: a próxima chamada falha na hora, sem ir ao SAP", async () => {
    const { motor, _marcarTravada, sessaoTravada } = await import("./sap-motor.mjs")
    _marcarTravada("/app/con[9]/ses[9]")
    expect(sessaoTravada("/app/con[9]/ses[9]")).toBe(true)
    const t0 = Date.now()
    await expect(motor({ acao: "abrir", tcode: "ME5A", sessao: "/app/con[9]/ses[9]" })).rejects.toThrow(/travada/)
    expect(Date.now() - t0).toBeLessThan(500)
    _marcarTravada("/app/con[9]/ses[9]", false)
  })
})
