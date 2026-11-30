import { describe, expect, it } from "vitest"
import { haQuanto, textoAguardandoPc, textoPcVisto } from "./ponte"

const agora = Date.parse("2026-11-30T12:00:00Z")
const antes = (ms: number) => new Date(agora - ms).toISOString()
const MIN = 60000

describe("texto da ponte com o PC", () => {
  it("há quanto tempo, em min, h ou dias", () => {
    expect(haQuanto(antes(20000), agora)).toBe("agora")
    expect(haQuanto(antes(3 * MIN), agora)).toBe("há 3 min")
    expect(haQuanto(antes(59 * MIN), agora)).toBe("há 59 min")
    expect(haQuanto(antes(2 * 60 * MIN), agora)).toBe("há 2 h")
    expect(haQuanto(antes(25 * 60 * MIN), agora)).toBe("há 1 dia")
    expect(haQuanto(antes(2 * 24 * 60 * MIN + 5 * MIN), agora)).toBe("há 2 dias")
  })

  it("quando o PC foi visto (o PC só aparece quando alguém clica: sumir não quer dizer desligado)", () => {
    expect(textoPcVisto(antes(3 * MIN), agora)).toBe("PC visto há 3 min")
    expect(textoPcVisto(antes(10000), agora)).toBe("PC visto agora")
    expect(textoPcVisto(antes(2 * 24 * 60 * MIN), agora)).toBe("PC visto há 2 dias")
    expect(textoPcVisto(null, agora)).toBe("o PC ainda não se conectou")
    expect(textoPcVisto(undefined, agora)).toBe("o PC ainda não se conectou")
  })

  it("botão chamando o PC ou já coletando lá", () => {
    expect(textoAguardandoPc({ situacao: "pendente", pedidoEm: antes(10000), pcVistoEm: antes(3 * MIN) }, agora)).toBe("Chamando o PC (visto há 3 min)")
    expect(textoAguardandoPc({ situacao: "pendente", pedidoEm: antes(10000), pcVistoEm: antes(2 * 24 * 60 * MIN) }, agora)).toBe("Chamando o PC (visto há 2 dias)")
    expect(textoAguardandoPc({ situacao: "pendente", pedidoEm: antes(10000), pcVistoEm: null }, agora)).toBe("Chamando o PC (ainda não se conectou)")
    expect(textoAguardandoPc({ situacao: "rodando", pedidoEm: antes(9 * MIN), iniciadoEm: antes(7 * MIN), pcVistoEm: antes(MIN) }, agora)).toBe("Coletando no PC, começou há 7 min")
  })
})
