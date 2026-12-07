import { describe, expect, it } from "vitest"
import { choques, conferirNota, proximaVersao } from "./frente.mjs"

describe("orquestrador das frentes", () => {
  it("recurso sobe o número do meio, correção sobe o último", () => {
    expect(proximaVersao("0.11.0", "recurso")).toBe("0.12.0")
    expect(proximaVersao("0.11.3", "correcao")).toBe("0.11.4")
  })
  it("nota da frente: tipo, título, 1 a 6 itens, sem travessão", () => {
    expect(conferirNota({ tipo: "correcao", titulo: "T", itens: ["a"] })).toEqual([])
    expect(conferirNota({ tipo: "x", titulo: "", itens: [] })).toHaveLength(3)
    expect(conferirNota({ tipo: "recurso", titulo: "T", itens: ["a — b"] })[0]).toMatch(/travessão/)
    expect(conferirNota(null)[0]).toMatch(/objeto/)
  })
  it("aponta o arquivo que mais de uma frente está mexendo", () => {
    expect(choques({ a: ["x.ts", "y.ts"], b: ["y.ts"], c: ["z.ts"] })).toEqual({ "y.ts": ["a", "b"] })
  })
})

describe("publicar espera a coleta do PC terminar (07/12/2026)", () => {
  it("acha coletores e o gravar-snapshot na linha de comando dos node", async () => {
    const { coletasRodando } = await import("./frente.mjs")
    expect(coletasRodando([
      String.raw`node.exe app\scripts\sap-coletar.mjs tmp\sap.json --so rcs`,
      "node scripts/gravar-snapshot.mjs sap /tmp/x.json",
      "node server/server.mjs", "node scripts/frente.mjs publicar x", "", undefined,
    ])).toEqual(["sap-coletar", "gravar-snapshot"])
    expect(coletasRodando(["node server/server.mjs"])).toEqual([])
  })
})
