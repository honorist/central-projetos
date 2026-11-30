import { describe, expect, it } from "vitest"
import { confirmar, registrarHospede, type Pedido } from "./confirmar"

describe("confirmar", () => {
  it("sem hospedeiro montado não confirma nada", async () => {
    registrarHospede(null)
    expect(await confirmar({ titulo: "Apagar?" })).toBe(false)
  })
  it("entrega a pergunta ao hospedeiro e devolve a resposta dele", async () => {
    let visto: Pedido | undefined
    registrarHospede(p => { visto = p; p.responder(true) })
    expect(await confirmar({ titulo: "Apagar?", acao: "Apagar", perigo: true })).toBe(true)
    expect(visto).toMatchObject({ titulo: "Apagar?", acao: "Apagar", perigo: true })
    registrarHospede(p => p.responder(false))
    expect(await confirmar({ titulo: "Apagar?" })).toBe(false)
    registrarHospede(null)
  })
})
