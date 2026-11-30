import { afterEach, describe, expect, it, vi } from "vitest"
import { alterarCampos, horasUteis, lerOs } from "./alocados-portal.mjs"

// portal falso: guarda o documento da OS e as chamadas feitas (nada sai para a internet)
function portalFalso(campos) {
  const chamadas = []
  vi.stubGlobal("fetch", async (url, opt = {}) => {
    const u = new URL(url)
    chamadas.push({ caminho: u.pathname.split("/documents")[1], metodo: opt.method ?? "GET", headers: opt.headers, query: u.searchParams, corpo: opt.body ? JSON.parse(opt.body) : undefined })
    const corpo = opt.method === "PATCH" ? {} : { fields: Object.fromEntries(Object.entries(campos).map(([k, v]) => [k, typeof v === "number" ? { integerValue: String(v) } : { stringValue: v }])) }
    return { ok: true, status: 200, text: async () => JSON.stringify(corpo) }
  })
  return chamadas
}

const OS = { name: "Rede UG1", status: "Em Execução", avanco: "40%", completion: 40, inicio: "2026-10-01", previsao: "2026-10-21", entrega: "2026-10-24", projetista: "JULIO", disciplina: "Mecânica", solicitante: "Vitor", observacoes: "[01/10/26 – Contratada Exemplo] início" }

afterEach(() => vi.unstubAllGlobals())

describe("portal dos alocados: edição", () => {
  it("lê a OS como está no portal", async () => {
    portalFalso(OS)
    expect(await lerOs("113")).toMatchObject({ id: "113", nome: "Rede UG1", avanco: 40, previsao: "2026-10-21", projetista: "JULIO" })
  })

  it("grava só o que mudou, com horas da nova data Contratada Exemplo e comentário datado", async () => {
    const ch = portalFalso(OS)
    const r = await alterarCampos("113", { status: "Em Execução", previsao: "2026-10-28", entrega: "2026-10-30", projetista: "JULIO", comentario: "Combinado na reunião" }, { usuario: "Ana", hoje: new Date(2026, 9, 23) })
    expect(r.mudancas.map(m => m.campo)).toEqual(["previsao", "entrega", "comentario"])
    const patch = ch.find(c => c.metodo === "PATCH" && c.caminho.startsWith("/projects/"))
    expect(patch.query.getAll("updateMask.fieldPaths").sort()).toEqual(["entrega", "hours", "obs", "observacoes", "previsao"])
    expect(patch.corpo.fields.hours).toEqual({ integerValue: String(horasUteis("2026-10-01", "2026-10-30")) })
    expect(patch.corpo.fields.observacoes.stringValue).toBe("[01/10/26 – Contratada Exemplo] início\n[23/10/26] Combinado na reunião")
    const feed = ch.find(c => c.caminho.startsWith("/activities/"))
    expect(feed.corpo.fields.text.stringValue).toContain("Previsão (SLA): 21/10/26 -> 28/10/26")
  })

  it("Concluído põe o avanço em 100% nos três campos", async () => {
    const ch = portalFalso(OS)
    await alterarCampos("113", { status: "Concluído" })
    const f = ch.find(c => c.metodo === "PATCH" && c.caminho.startsWith("/projects/")).corpo.fields
    expect([f.status.stringValue, f.avanco.stringValue, f["AVANÇO"].stringValue, f.completion.integerValue]).toEqual(["Concluído", "100%", "100%", "100"])
  })

  it("nada mudou: não grava; valor inválido: erro antes de tocar no portal", async () => {
    const ch = portalFalso(OS)
    expect((await alterarCampos("113", { previsao: "2026-10-21", avanco: 40 })).semMudanca).toBe(true)
    expect(ch.some(c => c.metodo === "PATCH")).toBe(false)
    await expect(alterarCampos("113", { previsao: "21/10/2026" })).rejects.toThrow("AAAA-MM-DD")
    await expect(alterarCampos("113", { avanco: 140 })).rejects.toThrow("0 a 100")
    await expect(alterarCampos("113", { status: "Pronto" })).rejects.toThrow("Status inválido")
  })

  it("horas: dias úteis x 8", () => {
    expect(horasUteis("2026-10-19", "2026-10-25")).toBe(40)
    expect(horasUteis("", "2026-10-25")).toBe(0)
  })

  it("envia Bearer token quando ALOCADOS_TOKEN está configurado", async () => {
    const ch = portalFalso(OS)
    vi.stubEnv("ALOCADOS_TOKEN", "segredo-contratada")
    try {
      await lerOs("113")
      expect(ch[0].headers).toMatchObject({ Authorization: "Bearer segredo-contratada" })
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
