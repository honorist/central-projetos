import { describe, expect, it } from "vitest"
import { listaComReserva, resumoComReserva } from "./cronogramas.mjs"

const snap = { coletadoEm: "2026-11-30T11:00:00.000Z", pc: "PC-TRABALHO", pasta: "pasta-c", arquivos: ["X.mpp"], resumos: { "X.mpp": { previsto: 10, realizado: 5, arquivo: "X.mpp" } } }
const falha = () => { throw new Error("ENOENT: no such file or directory, scandir 'pasta-c'") }

describe("cronogramas fora da rede (30/11/2026)", () => {
  it("lista: pasta abre = a lista de agora; não abre = a da última coleta, com quando e onde", async () => {
    expect(await listaComReserva({ listar: () => ["Y.mpp"], pasta: "pasta-c", snapshot: async () => snap })).toEqual({ pasta: "pasta-c", arquivos: ["Y.mpp"] })
    expect(await listaComReserva({ listar: falha, pasta: "pasta-c", snapshot: async () => snap })).toEqual({ pasta: "pasta-c", arquivos: ["X.mpp"], daColeta: { coletadoEm: snap.coletadoEm, pc: "PC-TRABALHO" } })
  })
  it("lista sem coleta guardada: o aviso da rede, sem o erro técnico", async () => {
    await expect(listaComReserva({ listar: falha, pasta: "pasta-c", snapshot: async () => null })).rejects.toThrow(/rede interna.*PC do trabalho/)
  })
  it("resumo: lê na hora; não dá = o da última coleta; sem ele = aviso", async () => {
    expect(await resumoComReserva({ ler: async a => ({ previsto: 1, arquivo: a }), arquivo: "X.mpp", snapshot: async () => snap })).toEqual({ previsto: 1, arquivo: "X.mpp" })
    expect(await resumoComReserva({ ler: async () => falha(), arquivo: "X.mpp", snapshot: async () => snap })).toEqual({ previsto: 10, realizado: 5, arquivo: "X.mpp", daColeta: { coletadoEm: snap.coletadoEm, pc: "PC-TRABALHO" } })
    await expect(resumoComReserva({ ler: async () => falha(), arquivo: "Z.mpp", snapshot: async () => snap })).rejects.toThrow(/rede interna/)
  })
})
