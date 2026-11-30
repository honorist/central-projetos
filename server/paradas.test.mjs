import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { PARADAS_VAZIAS, gravarParadas, lerParadas, normalizarParadas } from "./paradas.mjs"

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "paradas-"))

describe("paradas gerais", () => {
  it("normaliza: tira data inválida, duração fora de 1..365, ids repetidos e vazios", () => {
    expect(normalizarParadas({ G1: { inicio: "2027-03-15", duracaoDias: "14", projetoIds: ["p_a", "p_a", ""], obs: "  lavagem  " }, G2: { inicio: "15/03/2027", duracaoDias: 0 } }))
      .toEqual({ G1: { inicio: "2027-03-15", duracaoDias: 14, projetoIds: ["p_a"], obs: "lavagem" }, G2: { projetoIds: [] } })
  })
  it("recusa janela que termina antes de começar", () => {
    expect(() => normalizarParadas({ G1: { janelaInicio: "2027-03-20", janelaFim: "2027-03-18" } })).toThrow("A janela de atividade termina antes de começar")
  })
  it("janela só dentro da parada, e só com a parada definida", () => {
    expect(normalizarParadas({ G1: { inicio: "2027-03-15", duracaoDias: 14, janelaInicio: "2027-03-15", janelaFim: "2027-03-28" } }).G1.janelaFim).toBe("2027-03-28")
    expect(() => normalizarParadas({ G1: { inicio: "2027-03-15", duracaoDias: 14, janelaInicio: "2027-03-10", janelaFim: "2027-03-20" } })).toThrow("A janela de atividade precisa ficar dentro da parada (15/03/2027 a 28/03/2027)")
    expect(() => normalizarParadas({ G1: { inicio: "2027-03-15", duracaoDias: 14, janelaInicio: "2027-03-16", janelaFim: "2027-03-29" } })).toThrow("dentro da parada")
    expect(() => normalizarParadas({ G1: { janelaInicio: "2027-03-16", janelaFim: "2027-03-20" } })).toThrow("Defina o início e a duração da parada antes da janela de atividade")
  })
  it("lê o que já estava gravado mesmo com a janela fora (só a gravação nova recusa)", () => {
    const arq = path.join(tmp, "antigo.json")
    fs.writeFileSync(arq, JSON.stringify({ G1: { inicio: "2027-03-15", duracaoDias: 14, janelaInicio: "2027-03-10", janelaFim: "2027-03-20", projetoIds: ["p_a"] } }))
    expect(lerParadas(arq).G1).toMatchObject({ janelaInicio: "2027-03-10", projetoIds: ["p_a"] })
  })
  it("sem arquivo devolve as vazias", () => {
    expect(lerParadas(path.join(tmp, "nao-existe.json"))).toEqual(PARADAS_VAZIAS)
  })
  it("grava, devolve atualizadoEm e recusa versão velha com 409", async () => {
    const arq = path.join(tmp, "paradas.json")
    const a = await gravarParadas(arq, { G1: { inicio: "2027-03-15", duracaoDias: 14 } }, undefined)
    expect(lerParadas(arq).atualizadoEm).toBe(a.atualizadoEm)
    expect(lerParadas(arq).G1.duracaoDias).toBe(14)
    await new Promise(r => setTimeout(r, 5))
    await gravarParadas(arq, { G2: { inicio: "2027-06-01", duracaoDias: 10 } }, a.atualizadoEm)
    await expect(gravarParadas(arq, { G1: {} }, a.atualizadoEm)).rejects.toMatchObject({ codigo: 409, message: "As paradas foram alteradas em outro PC; recarregue" })
  })
})
