import { describe, expect, it } from "vitest"
import { documentosDaNorma, etapaDoProjeto, ETAPAS_NORMA, resumoDocumentos } from "./normaProjeto"
import type { Projeto } from "./tipos"

const arq = (dir: string, modificado = "2026-11-01T10:00:00.000Z") => ({ dir, modificado })
const linha = (l: ReturnType<typeof documentosDaNorma>, chave: string) => l.find(x => x.chave === chave)!

describe("etapaDoProjeto", () => {
  it("usa a etapa gravada quando existe", () => {
    expect(etapaDoProjeto({ fase: "Execução", etapaNorma: "Engenharia" } as Projeto)).toBe("Engenharia")
  })
  it("sem etapa gravada, tira da fase", () => {
    expect(etapaDoProjeto({ fase: "FEL 2" } as Projeto)).toBe("Estudo")
    expect(etapaDoProjeto({ fase: "Ideia" } as Projeto)).toBe("Estudo")
    expect(etapaDoProjeto({ fase: "Execução" } as Projeto)).toBe("Implantação")
    expect(etapaDoProjeto({ fase: "Comissionamento" } as Projeto)).toBe("Comissionamento")
    expect(etapaDoProjeto({ fase: "Encerrado" } as Projeto)).toBe("Encerramento")
    expect(etapaDoProjeto({} as Projeto)).toBe("Estudo")
  })
  it("são sete etapas, na ordem da norma", () => {
    expect(ETAPAS_NORMA).toEqual(["Estudo", "Planejamento", "Suprimentos", "Engenharia", "Implantação", "Comissionamento", "Encerramento"])
  })
})

describe("documentosDaNorma", () => {
  it("conta os arquivos pela numeração da pasta, com qualquer traço no nome", () => {
    const l = documentosDaNorma([arq("02 – Termo de Abertura"), arq("02 - Termo de Abertura\\antigos"), arq("03 – Cronogramas")], "Implantação")
    expect(linha(l, "02")).toMatchObject({ arquivos: 2, situacao: "ok", etapa: "Planejamento" })
    expect(linha(l, "03").arquivos).toBe(1)
  })
  it("pasta vazia de etapa já passada: falta; da etapa atual: pendente; de etapa futura: futuro", () => {
    const l = documentosDaNorma([], "Engenharia")
    expect(linha(l, "02").situacao).toBe("falta")
    expect(linha(l, "05").situacao).toBe("pendente")
    expect(linha(l, "14").situacao).toBe("futuro")
  })
  it("subpastas da 13 contam à parte; o resto da 13 fica na 13", () => {
    const l = documentosDaNorma([arq("13 – Implantação\\06 - Comissionamento"), arq("13 – Implantação\\04 - RDOs"), arq("13 – Implantação")], "Encerramento")
    expect(linha(l, "13/06")).toMatchObject({ arquivos: 1, etapa: "Comissionamento" })
    expect(linha(l, "13").arquivos).toBe(2)
    expect(linha(l, "13/07").situacao).toBe("falta")
  })
  it("não se aplica tira a pasta da conta, mesmo vazia", () => {
    const l = documentosDaNorma([], "Encerramento", { naoSeAplica: ["11"] })
    expect(linha(l, "11").situacao).toBe("nsa")
  })
  it("Estudo vale pelo EngV10 mesmo com a pasta 01 vazia", () => {
    expect(linha(documentosDaNorma([], "Implantação", { estudoNoEngV10: true }), "01")).toMatchObject({ situacao: "ok", origem: "EngV10" })
    expect(linha(documentosDaNorma([], "Implantação"), "01").situacao).toBe("falta")
  })
  it("guarda a data do arquivo mais recente da pasta", () => {
    const l = documentosDaNorma([arq("09 – Contratos", "2026-01-01T00:00:00.000Z"), arq("09 – Contratos", "2026-05-02T00:00:00.000Z")], "Implantação")
    expect(linha(l, "09").ultimo).toBe("2026-05-02T00:00:00.000Z")
  })
  it("pasta sem número e arquivo solto na raiz não quebram nem contam", () => {
    const l = documentosDaNorma([arq(""), arq("Trepanação"), arq("99 - Outra")], "Implantação")
    expect(l.reduce((s, x) => s + x.arquivos, 0)).toBe(0)
  })
})

describe("resumoDocumentos", () => {
  it("conta só as pastas até a etapa atual, sem as que não se aplicam", () => {
    const l = documentosDaNorma([arq("02 – Termo de Abertura")], "Planejamento", { naoSeAplica: ["03"], estudoNoEngV10: true })
    expect(resumoDocumentos(l, "Planejamento")).toEqual({ esperadas: 2, comArquivo: 2, faltam: 0, pendentes: 0 })
  })
  it("separa o que falta (etapa passada) do pendente (etapa atual)", () => {
    const r = resumoDocumentos(documentosDaNorma([], "Planejamento"), "Planejamento")
    expect(r).toEqual({ esperadas: 3, comArquivo: 0, faltam: 1, pendentes: 2 })
  })
  it("pasta de etapa futura que já tem arquivo não entra na conta", () => {
    const l = documentosDaNorma([arq("14 – Termo de Recebimento Provisório")], "Estudo", { estudoNoEngV10: true })
    expect(resumoDocumentos(l, "Estudo")).toEqual({ esperadas: 1, comArquivo: 1, faltam: 0, pendentes: 0 })
  })
})
