// Busca dos contratos escolhidos: erro do servidor tem que chegar à tela como erro (com nova tentativa).
import { afterEach, describe, expect, it, vi } from "vitest"
import { QueryClient } from "@tanstack/react-query"
import { consultaContratosAcompanhados } from "./consultas"

afterEach(() => { vi.unstubAllGlobals() })

describe("contratos escolhidos", () => {
  it("erro na busca vira erro, não null guardado no cache", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ erro: "servidor fora" }), { status: 500 })))
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await expect(qc.fetchQuery(consultaContratosAcompanhados)).rejects.toThrow("servidor fora")
    const estado = qc.getQueryState(consultaContratosAcompanhados.queryKey)
    expect(estado?.status).toBe("error")
    expect(estado?.data).toBeUndefined()
  })

  it("lista null do servidor (nenhuma escolha) continua null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ lista: null }), { status: 200 })))
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    expect(await qc.fetchQuery(consultaContratosAcompanhados)).toBeNull()
  })
})
