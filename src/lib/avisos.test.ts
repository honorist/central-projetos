import { describe, expect, it } from "vitest"
import type { Snapshots, StatusIntegracoes } from "./tipos"
import { avisosAgora, avisosNovos } from "./avisos"

const snaps = {
  sap: { data: "2026-10-28", coletadoEm: "", ok: true, peps: [], rcs: [{ rc: "109999003", item: "10", valor: 1, descricao: "Termopares", liberadaDesdeOntem: true }, { rc: "2", valor: 1 }] },
  zeev: null, alocados: null, engv10: null, outlook: null, rainbow: null,
  greendocs: { data: "", coletadoEm: "", ok: true, itens: [{ item: "DOC-1", diasParado: 16, comQuem: "Bia", docId: 9 }, { item: "DOC-2", diasParado: 3 }, { item: "DOC-3", diasParado: 40, concluido: true }] },
} as unknown as Snapshots
const status = { fontes: { sap: { data: "2026-10-28", coletadoEm: "2026-10-28T12:00:00Z", ok: true, erro: null }, zeev: { data: "2026-10-28", coletadoEm: "2026-10-28T11:00:00Z", ok: false, erro: "sessão vencida" } }, rotina: null } as unknown as StatusIntegracoes

describe("avisos do Windows", () => {
  it("RC liberada, documento com 15+ dias parado e coleta que falhou", () => {
    expect(avisosAgora(snaps, status).map(a => [a.titulo, a.rota])).toEqual([
      ["RC 109999003 liberada", "/financeiro"],
      ["Documento parado há 16 dias", "/documentos/9"],
      ["Coleta do Zeev falhou", "/integracoes"],
    ])
  })
  it("primeira vez só marca como visto; depois avisa só o que é novo", () => {
    const atuais = avisosAgora(snaps, status)
    const primeira = avisosNovos(atuais, null)
    expect(primeira.novos).toEqual([])
    expect(primeira.vistos).toHaveLength(3)
    const depois = avisosNovos([...atuais, { chave: "rc:9:1:2026-10-29", titulo: "RC 9 liberada", corpo: "" }], primeira.vistos)
    expect(depois.novos.map(a => a.titulo)).toEqual(["RC 9 liberada"])
  })
})
