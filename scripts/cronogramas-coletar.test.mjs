import { describe, expect, it } from "vitest"
import { coletar } from "./cronogramas-coletar.mjs"

describe("coleta dos cronogramas (PC com a pasta da carteira, 30/11/2026)", () => {
  const projetos = [
    { id: "p1", nome: "A", cronograma: "GB-1 - A.mpp" },
    { id: "p2", nome: "B", cronograma: "GB-2 - B.mpp", arquivado: true },
    { id: "p3", nome: "C" },
    { id: "p4", nome: "D", cronograma: "GB-4 - D.mpp" },
    { id: "p5", nome: "E", cronograma: "GB-1 - A.mpp" },
  ]
  const lidos = []
  const ler = async arq => { lidos.push(arq); if (arq === "GB-4 - D.mpp") throw new Error("não abriu"); return { previsto: 50, realizado: 40, arquivo: arq } }
  it("lista os nomes e lê só os ligados a projeto não arquivado, um por arquivo", async () => {
    const r = await coletar({ projetos, pasta: "pasta-carteira", listar: () => ["GB-1 - A.mpp", "GB-2 - B.mpp", "GB-4 - D.mpp", "GB-9 - colega.mpp"], ler })
    expect(lidos).toEqual(["GB-1 - A.mpp", "GB-4 - D.mpp"])
    expect(r.pasta).toBe("pasta-carteira")
    expect(r.arquivos).toEqual(["GB-1 - A.mpp", "GB-2 - B.mpp", "GB-4 - D.mpp", "GB-9 - colega.mpp"])
    expect(Object.keys(r.resumos)).toEqual(["GB-1 - A.mpp"])
    expect(r.erros).toEqual({ "GB-4 - D.mpp": "não abriu" })
    expect(r.alertas).toEqual(["Cronograma GB-4 - D.mpp: não abriu"])
  })
  it("pasta fora do alcance: erro com o aviso da rede", async () => {
    await expect(coletar({ projetos, pasta: "pasta-carteira", listar: () => { throw new Error("ENOENT: no such file") }, ler })).rejects.toThrow(/rede/)
  })
})
