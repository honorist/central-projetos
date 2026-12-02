// "Trazer do GreenDocs" na nuvem pela ponte (02/12/2026).
import { describe, expect, it } from "vitest"
import { atenderAcaoGreendocs, criarDesenhosPelaPonte, projetoParaPonte } from "./greendocs-nuvem.mjs"

const ponteFalsa = (resposta = { situacao: "ok", resultado: { itens: [] } }) => {
  const pedidos = []
  return { pedidos, temChave: () => true, pedirAcao: (tarefa, carga) => { pedidos.push({ tarefa, carga }); return { id: "x" } }, aguardar: async () => resposta }
}
const projeto = { id: "p_1", nome: "Efluente", pasta: "2026 - Efluente", pep: "0504-E1", pepsFilhos: [], greendocsProjetos: ["GD 1"], notas: "x".repeat(100000) }

describe("Trazer do GreenDocs pela ponte", () => {
  it("a nuvem manda só o que o PC precisa do projeto (sem notas grandes) e devolve a resposta", async () => {
    const ponte = ponteFalsa()
    const d = criarDesenhosPelaPonte({ ponte })
    expect(await d.previa(projeto)).toEqual({ itens: [] })
    await d.baixar(projeto, [1, 2])
    expect(ponte.pedidos).toEqual([
      { tarefa: "greendocs:previa", carga: { projeto: { id: "p_1", nome: "Efluente", pasta: "2026 - Efluente", pep: "0504-E1", greendocsProjetos: ["GD 1"] } } },
      { tarefa: "greendocs:baixar", carga: { projeto: projetoParaPonte(projeto), docIds: [1, 2] } },
    ])
  })

  it("baixar que o PC ainda não terminou responde 'em andamento' (não segura a tela nem dá 502); prévia sem resposta é erro", async () => {
    expect(await criarDesenhosPelaPonte({ ponte: ponteFalsa(null) }).baixar(projeto, [1, 2, 3])).toEqual({ emAndamento: true, total: 3, feitos: [], falhas: [], pasta: "2026 - Efluente" })
    await expect(criarDesenhosPelaPonte({ ponte: ponteFalsa(null) }).previa(projeto)).rejects.toThrow(/não respondeu/)
  })

  it("no PC: chama o de sempre e, depois de baixar, pede a lista nova; carga ruim é recusada", async () => {
    const chamadas = []
    let listaNova = 0
    const desenhosGd = { previa: async p => { chamadas.push(["previa", p.id]); return { itens: [] } }, baixar: async (p, ids) => { chamadas.push(["baixar", ids]); return { feitos: [] } } }
    const atender = atenderAcaoGreendocs({ desenhosGd, aoBaixar: () => { listaNova++ } })
    await atender("greendocs:previa", { projeto: { id: "p_1", pasta: "P" } })
    await atender("greendocs:baixar", { projeto: { id: "p_1", pasta: "P" }, docIds: ["3", 4] })
    expect(chamadas).toEqual([["previa", "p_1"], ["baixar", [3, 4]]])
    expect(listaNova).toBe(1)
    await expect(atender("greendocs:baixar", { projeto: { id: "p_1", pasta: "P" }, docIds: [] })).rejects.toThrow(/de 1 a 5000/)
    await expect(atender("greendocs:previa", { projeto: { id: "p_1" } })).rejects.toThrow(/pasta/)
  })
})
