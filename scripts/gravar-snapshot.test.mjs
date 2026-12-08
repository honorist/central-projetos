import { describe, expect, it } from "vitest"
import { blocoProvavel, dataISO, mesclarContratos, normalizar, numeroBR } from "./gravar-snapshot.mjs"

describe("numeroBR", () => {
  it("converte o formato do SAP", () => {
    expect(numeroBR("98.884,58")).toBe(98884.58)
    expect(numeroBR("1.234,00-")).toBe(-1234)
    expect(numeroBR("-0,50")).toBe(-0.5)
    expect(numeroBR("R$ 1.000.000,00")).toBe(1000000)
    expect(numeroBR("1.234")).toBe(1234)
    expect(numeroBR("12.5")).toBe(12.5)
    expect(numeroBR(42)).toBe(42)
    expect(numeroBR("")).toBe(0)
  })
  it("recusa lixo", () => {
    expect(() => numeroBR("abc")).toThrow()
  })
})

describe("dataISO", () => {
  it("aceita dd/mm/aaaa e ISO", () => {
    expect(dataISO("21/10/2026")).toBe("2026-10-21")
    expect(dataISO("21.10.2026")).toBe("2026-10-21")
    expect(dataISO("2026-10-21T13:00:00Z")).toBe("2026-10-21")
    expect(dataISO("")).toBeUndefined()
  })
})

describe("normalizar", () => {
  it("SAP: marca RC que ficou sem pendência desde a coleta anterior", () => {
    const anterior = { rcs: [{ rc: "100000001", pendentes: ["GC"] }, { rc: "100000002", pendentes: [] }] }
    const s = normalizar("sap", {
      peps: [{ pep: "504-E.00.0.00000", real: "1.000,00", compromisso: "500,00" }],
      rcs: [
        { rc: "100000001", valor: "10.000,00", pendentes: [] , liberadas: "GE,GC" },
        { rc: "100000002", valor: 5, pendentes: [] },
        { rc: "100000003", valor: "1,00", pendentes: "GT DC", criadaEm: "01/10/2026" },
      ],
    }, anterior, "2026-10-21")
    expect(s.peps[0]).toMatchObject({ real: 1000, compromisso: 500 })
    expect(s.rcs.map(r => r.liberadaDesdeOntem)).toEqual([true, false, false])
    expect(s.rcs[0].liberadas).toEqual(["GE", "GC"])
    expect(s.rcs[2].pendentes).toEqual(["GT", "DC"])
    expect(s.rcs[2].criadaEm).toBe("2026-10-01")
  })

  it("SAP: data de leitura de cada PEP passa adiante e, sem ela na entrada, fica a anterior", () => {
    const anterior = { rcs: [], pepsLidosEm: { "504-E.00.0.00000": "2026-10-01" } }
    expect(normalizar("sap", { peps: [], rcs: [], pepsLidosEm: { "504-E.00.0.00000": "2026-11-04" } }, anterior, "2026-11-04").pepsLidosEm).toEqual({ "504-E.00.0.00000": "2026-11-04" })
    expect(normalizar("sap", { peps: [], rcs: [] }, anterior, "2026-11-04").pepsLidosEm).toEqual({ "504-E.00.0.00000": "2026-10-01" })
    expect(normalizar("sap", { peps: [], rcs: [] }, null, "2026-11-04")).not.toHaveProperty("pepsLidosEm")
  })

  it("GreenDocs: calcula dias parados e marca quem passou de 7 dias", () => {
    const anterior = { itens: [{ item: "DOC-1", rev: "0", etapa: "Aprovação", diasParado: 6 }] }
    const s = normalizar("greendocs", {
      itens: [
        { item: "DOC-1", rev: 0, etapa: "Aprovação", desde: "14/10/2026", comQuem: "Fulano" },
        { item: "DOC-2", etapa: "Análise", desde: "2026-10-20", prazo: "2026-10-18" },
      ],
    }, anterior, "2026-10-21")
    expect(s.itens[0]).toMatchObject({ diasParado: 7, novoParado: true })
    expect(s.itens[1]).toMatchObject({ diasParado: 1, novoParado: false, atrasoDias: 3 })
  })

  it("GreenDocs: coleta com o bloco C não coletado (marca do coletor) mantém os documentos dos projetos da anterior", () => {
    const anterior = { itens: [{ item: "PRJ-1", bloco: "C", etapa: "Emissão", diasParado: 9 }, { item: "T-1", bloco: "B" }] }
    const s = normalizar("greendocs", { itens: [{ item: "T-2", bloco: "B", desde: "2026-10-20" }], blocoCNaoColetado: true }, anterior, "2026-10-21")
    expect(s.itens.map(i => i.item)).toEqual(["T-2", "PRJ-1"])
    const s2 = normalizar("greendocs", { itens: [{ item: "PRJ-2", bloco: "C" }] }, anterior, "2026-10-21")
    expect(s2.itens.map(i => i.item)).toEqual(["PRJ-2"])
  })

  it("GreenDocs: coleta só do Status Engenharia (sem itens) mantém todos os documentos e troca o status", () => {
    const anterior = { itens: [{ item: "PRJ-1", bloco: "C" }, { item: "T-1", bloco: "B" }], termos: [{ tipo: "TAP" }], statusEquipe: { pessoasTotal: 1 } }
    const s = normalizar("greendocs", { statusEquipe: { pessoasTotal: 45 } }, anterior, "2026-10-21")
    expect(s.itens.map(i => i.item)).toEqual(["PRJ-1", "T-1"])
    expect(s.termos).toEqual([{ tipo: "TAP" }])
    expect(s.statusEquipe).toEqual({ pessoasTotal: 45 })
  })

  it("Alocados: atrasado quando a previsão passou sem chegar a 100%", () => {
    const s = normalizar("alocados", {
      projetos: [
        { id: "a1", nome: "X", previsao: "2026-10-20", avanco: "80" },
        { id: "a2", nome: "Y", previsao: "2026-10-20", avanco: 100 },
      ],
    }, null, "2026-10-21")
    expect(s.projetos.map(a => a.atrasado)).toEqual([true, false])
    expect(s.backlog).toEqual([])
  })
})

describe("normalizar rainbow", () => {
  it("guarda os contratos e os alertas da coleta", () => {
    const s = normalizar("rainbow", { dias: 60, contratos: [{ contrato: "4699999002", codigoRainbow: "004699999002", encontrado: true, empresas: [] }], alertas: ["x"] }, null, "2026-10-28")
    expect(s).toMatchObject({ data: "2026-10-28", ok: true, dias: 60, alertas: ["x"] })
    expect(s.contratos).toHaveLength(1)
  })
})

describe("memória do SAP entre coletas: falhas guardadas e data das partidas", () => {
  it("vêm da coleta quando ela traz; senão ficam as da anterior", async () => {
    const { normalizar } = await import("./gravar-snapshot.mjs")
    const anterior = { rcs: [], falhasSap: { "me33k:1": { em: "2026-11-10", motivo: "x" } }, partidasLidasEm: { "504-E.00.0.00000": "2026-11-10" } }
    const novo = normalizar("sap", { peps: [], rcs: [], falhasSap: {}, partidasLidasEm: { "504-E.00.0.00000": "2026-11-11" } }, anterior, "2026-11-11")
    expect(novo.falhasSap).toEqual({})
    expect(novo.partidasLidasEm).toEqual({ "504-E.00.0.00000": "2026-11-11" })
    const parcial = normalizar("sap", { peps: [], rcs: [] }, anterior, "2026-11-11")
    expect(parcial.falhasSap).toEqual(anterior.falhasSap)
    expect(parcial.partidasLidasEm).toEqual(anterior.partidasLidasEm)
    expect(normalizar("sap", { peps: [], rcs: [] }, null, "2026-11-11")).not.toHaveProperty("falhasSap")
  })
})

describe("--erro grava a falha à parte (29/11/2026)", () => {
  it("cria falha.json e não toca no ultimo.json", async () => {
    const { execFileSync } = await import("node:child_process")
    const fsp = await import("node:fs/promises")
    const os = await import("node:os")
    const path = await import("node:path")
    const dados = await fsp.mkdtemp(path.join(os.tmpdir(), "central-erro-"))
    const dir = path.join(dados, "integracoes", "zeev")
    await fsp.mkdir(dir, { recursive: true })
    const ultimo = JSON.stringify({ data: "2026-11-28", coletadoEm: "2026-11-28T11:00:00Z", solicitacoes: [{ id: "1" }] })
    await fsp.writeFile(path.join(dir, "ultimo.json"), ultimo)
    execFileSync(process.execPath, [path.join(import.meta.dirname, "gravar-snapshot.mjs"), "zeev", "--erro", "sem login"], { env: { ...process.env, CENTRAL_DADOS: dados } })
    expect(await fsp.readFile(path.join(dir, "ultimo.json"), "utf8")).toBe(ultimo)
    expect(JSON.parse(await fsp.readFile(path.join(dir, "falha.json"), "utf8"))).toMatchObject({ erro: "sem login" })
  }, 20000)
})

describe("outlook: enviados vão para o snapshot (29/11/2026)", () => {
  it("normalizar mantém enviados", () => {
    const e = [{ assunto: "a", para: "b", cc: "", data: "2026-11-29T10:00:00" }]
    expect(normalizar("outlook", { emails: [], agenda: [], enviados: e }, null, "2026-11-29").enviados).toEqual(e)
    expect(normalizar("outlook", { emails: [], agenda: [] }, null, "2026-11-29").enviados).toEqual([])
  })
})

describe("rotina.json por fonte: uma rodada não apaga os alertas da outra (revisão 29/11)", () => {
  it("a rodada do SAP troca só os alertas do SAP", async () => {
    const { execFileSync } = await import("node:child_process")
    const fsp = await import("node:fs/promises")
    const os = await import("node:os")
    const path = await import("node:path")
    const dados = await fsp.mkdtemp(path.join(os.tmpdir(), "central-rotina-"))
    const dir = path.join(dados, "integracoes")
    await fsp.mkdir(dir, { recursive: true })
    await fsp.writeFile(path.join(dir, "rotina.json"), JSON.stringify({ porFonte: { zeev: ["Zeev: sem login"], sap: ["SAP: velho"] }, alertas: ["Zeev: sem login", "SAP: velho"] }))
    const entrada = path.join(dados, "entrada.json")
    await fsp.writeFile(entrada, JSON.stringify({ porFonte: { sap: ["SAP: novo"] } }))
    const script = path.join(import.meta.dirname, "gravar-snapshot.mjs")
    execFileSync(process.execPath, [script, "rotina", entrada], { env: { ...process.env, CENTRAL_DADOS: dados } })
    const r = JSON.parse(await fsp.readFile(path.join(dir, "rotina.json"), "utf8"))
    expect(r.porFonte).toEqual({ zeev: ["Zeev: sem login"], sap: ["SAP: novo"] })
    expect(r.alertas).toEqual(["SAP: novo", "Zeev: sem login"])
  }, 20000)
})

describe("GreenDocs: catálogo, participantes e concluídos lidos aos poucos (29/11/2026)", () => {
  it("guarda os participantes do documento, o catálogo novo e soma os participantes dos concluídos com os da coleta anterior", () => {
    const anterior = { itens: [], participantesConcluidos: { "AX-1": [{ nome: "Ana", empresa: "EMPX" }], "AX-2": [{ nome: "Bia", empresa: "Contratada Exemplo" }] }, catalogoGd: [{ nome: "velho", itens: 1 }] }
    const s = normalizar("greendocs", {
      itens: [{ item: "D1", bloco: "C", projeto: "AX-1", participantes: [{ nome: "Caio", empresa: "EMPX" }] }],
      catalogoGd: [{ nome: "AX-1", itens: 3 }],
      participantesConcluidos: { "AX-1": [{ nome: "Ana", empresa: "EMPX" }, { nome: "Davi", empresa: "Contratada Exemplo" }] },
    }, anterior, "2026-11-29")
    expect(s.itens[0].participantes).toEqual([{ nome: "Caio", empresa: "EMPX" }])
    expect(s.catalogoGd).toEqual([{ nome: "AX-1", itens: 3 }])
    expect(s.participantesConcluidos).toEqual({ "AX-1": [{ nome: "Ana", empresa: "EMPX" }, { nome: "Davi", empresa: "Contratada Exemplo" }], "AX-2": [{ nome: "Bia", empresa: "Contratada Exemplo" }] })
  })
  it("coleta sem catálogo (só Status Engenharia): ficam os da anterior", () => {
    const anterior = { itens: [], catalogoGd: [{ nome: "X", itens: 2 }], participantesConcluidos: { X: [{ nome: "Ana", empresa: "EMPX" }] } }
    const s = normalizar("greendocs", { itens: [] }, anterior, "2026-11-29")
    expect(s.catalogoGd).toEqual([{ nome: "X", itens: 2 }])
    expect(s.participantesConcluidos).toEqual({ X: [{ nome: "Ana", empresa: "EMPX" }] })
  })
})

describe("bloco provável do item do GreenDocs (empresa.codigoDocumento da configuração)", () => {
  it("comigo = A; termo pelo título ou pelo número -U-<código>-; o resto fica sem bloco", () => {
    expect(blocoProvavel({ comQuem: "Ana Souza", item: "000-E-XXX-0001" })).toBe("A")
    expect(blocoProvavel({ comQuem: "Outra Pessoa", item: "000-U-XXX-0001" })).toBe("B")
    expect(blocoProvavel({ comQuem: "Outra Pessoa", titulo: "Termo de Abertura", item: "1" })).toBe("B")
    expect(blocoProvavel({ comQuem: "Outra Pessoa", item: "000-U-YYY-0001" })).toBeUndefined()
  })
})

describe("normalizar cronogramas (30/11/2026)", () => {
  it("guarda pasta, nomes, resumos, erros e o PC que leu", () => {
    const s = normalizar("cronogramas", { pasta: "pasta-c", arquivos: ["A.mpp"], resumos: { "A.mpp": { previsto: 1 } }, erros: { "B.mpp": "x" }, pc: "PC1", alertas: ["y"] }, null, "2026-11-30")
    expect(s).toMatchObject({ data: "2026-11-30", ok: true, pasta: "pasta-c", arquivos: ["A.mpp"], resumos: { "A.mpp": { previsto: 1 } }, erros: { "B.mpp": "x" }, pc: "PC1", alertas: ["y"] })
  })
})

describe("Rainbow: um contrato só mesclado no snapshot (07/12/2026)", () => {
  const anterior = {
    coletadoEm: "2026-12-07T10:00:00.000Z", dias: 60,
    contratos: [{ contrato: "4699990001", empresas: [{ nome: "A" }] }, { contrato: "4699990002", empresas: [] }],
    alertas: ["contrato 4699990001 não encontrado no Rainbow", "contrato 4699990002: X não foi lida"],
  }
  it("troca só o contrato vindo; os outros, a ordem e a hora da coleta completa ficam", () => {
    const s = normalizar("rainbow", { parcial: true, dias: 60, contratos: [{ contrato: "4699990001", empresas: [{ nome: "B" }] }], alertas: [] }, anterior, "2026-12-07")
    expect(s.contratos.map(c => c.contrato)).toEqual(["4699990001", "4699990002"])
    expect(s.contratos[0].empresas[0].nome).toBe("B")
    expect(s.coletadoEm).toBe(anterior.coletadoEm)
    expect(s.alertas).toEqual(["contrato 4699990002: X não foi lida"])
    expect(Object.keys(s.atualizadoEm)).toEqual(["4699990001"])
  })
  it("contrato novo entra no fim; coleta completa continua substituindo tudo", () => {
    expect(mesclarContratos(anterior.contratos, [{ contrato: "004699990003" }]).map(c => c.contrato)).toEqual(["4699990001", "4699990002", "004699990003"])
    const cheio = normalizar("rainbow", { dias: 60, contratos: [{ contrato: "1" }] }, anterior, "2026-12-07")
    expect(cheio.contratos).toEqual([{ contrato: "1" }])
  })
})

describe("SAP: desde quando cada valor fica da coleta anterior (08/12/2026)", () => {
  it("vem da coleta quando ela traz; senão fica o da anterior", async () => {
    const { normalizar } = await import("./gravar-snapshot.mjs")
    const anterior = { rcs: [], mantidoDesde: { "me5a:A": "2026-12-01" } }
    expect(normalizar("sap", { peps: [], rcs: [], mantidoDesde: {} }, anterior, "2026-12-08").mantidoDesde).toEqual({})
    expect(normalizar("sap", { peps: [], rcs: [] }, anterior, "2026-12-08").mantidoDesde).toEqual(anterior.mantidoDesde)
    expect(normalizar("sap", { peps: [], rcs: [] }, null, "2026-12-08")).not.toHaveProperty("mantidoDesde")
  })
})

describe("GreenDocs: o que vem reaproveitado da coleta anterior (08/12/2026)", () => {
  it("dias parado sempre recalculados de 'desde': o número velho do item reaproveitado não vale", () => {
    const s = normalizar("greendocs", { itens: [
      { item: "000-201-00001", bloco: "C", etapa: "[DE] Emissão", desde: "2026-12-01", diasParado: 326, novoParado: true, atrasoDias: 40 },
    ] }, { itens: [] }, "2026-12-08")
    expect(s.itens[0]).toMatchObject({ desde: "2026-12-01", diasParado: 7 })
    expect(s.itens[0].atrasoDias).toBeUndefined()
  })
  it("sem 'desde' (coleta antiga), fica o número que veio", () => {
    const s = normalizar("greendocs", { itens: [{ item: "000-201-00002", bloco: "C", diasParado: 4 }] }, null, "2026-12-08")
    expect(s.itens[0].diasParado).toBe(4)
  })
  it("bloco C vazio de verdade (todos fecharam): os documentos da anterior não voltam", () => {
    const anterior = { itens: [{ item: "000-201-00003", bloco: "C", etapa: "[DE] Emissão", comQuem: "Pessoa Um" }] }
    const s = normalizar("greendocs", { itens: [{ item: "000-U-XXX-0001", bloco: "B" }] }, anterior, "2026-12-08")
    expect(s.itens.map(i => i.item)).toEqual(["000-U-XXX-0001"])
  })
  it("bloco C não coletado (marca explícita do coletor): os da anterior ficam, com data de mantido e prazo de 7 dias", () => {
    const anterior = { itens: [
      { item: "000-201-00003", bloco: "C", etapa: "[DE] Emissão" },
      { item: "000-201-00004", bloco: "C", etapa: "[DE] Emissão", mantidoDesde: "2026-12-01" },
    ] }
    const s = normalizar("greendocs", { itens: [], blocoCNaoColetado: true }, anterior, "2026-12-08")
    expect(s.itens.map(i => [i.item, i.mantidoDesde])).toEqual([["000-201-00003", "2026-12-08"]])
    expect(s.alertas?.join(" ")).toMatch(/1 documento\(s\) mantido\(s\) há 7 dias ou mais saíram/)
  })
  it("a marca de mantido passa para o snapshot (a próxima rodada sabe desde quando)", () => {
    const s = normalizar("greendocs", { itens: [{ item: "000-201-00005", bloco: "C", desde: "2026-12-01", mantidoDesde: "2026-12-05" }] }, null, "2026-12-08")
    expect(s.itens[0].mantidoDesde).toBe("2026-12-05")
  })
})

describe("SAP: a marca de RC mantida passa para o snapshot (08/12/2026)", () => {
  it("mantidoDesde fica na RC", () => {
    const s = normalizar("sap", { peps: [], rcs: [{ rc: "10001", valor: 1, mantidoDesde: "2026-12-05" }, { rc: "10002", valor: 1 }] }, null, "2026-12-08")
    expect(s.rcs.map(r => r.mantidoDesde)).toEqual(["2026-12-05", undefined])
  })
})

describe("bloco C não coletado com documentos de projeto fechado na entrada (08/12/2026, revisão)", () => {
  it("o que já veio na entrada não é trocado pelo da anterior nem ganha marca de mantido", () => {
    const anterior = { itens: [
      { item: "000-201-00010", bloco: "C", etapa: "[DE] Emissão", mantidoDesde: "2026-11-20" },
      { item: "000-201-00011", bloco: "C", etapa: "[DE] Emissão" },
    ] }
    const s = normalizar("greendocs", { itens: [{ item: "000-201-00010", bloco: "C", etapa: "[DE] Emissão" }], blocoCNaoColetado: true }, anterior, "2026-12-08")
    expect(s.itens.map(i => [i.item, i.mantidoDesde])).toEqual([["000-201-00010", undefined], ["000-201-00011", "2026-12-08"]])
  })
})

describe("SAP: RC com itens ocultos pelo SAP (08/12/2026)", () => {
  it("itensOcultos passa para a RC gravada; sem a marca, o campo não existe", async () => {
    const { normalizar } = await import("./gravar-snapshot.mjs")
    const s = normalizar("sap", { peps: [], rcs: [{ rc: "1000000001", itensOcultos: true }, { rc: "1000000002" }] }, null, "2026-12-08")
    expect(s.rcs[0].itensOcultos).toBe(true)
    expect(s.rcs[1]).not.toHaveProperty("itensOcultos")
  })
})
