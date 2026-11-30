import { describe, expect, it } from "vitest"
import { lerMelhoria, lerRiscos, pedidoMelhorarRisco, pedidoRiscos } from "./app-ia.mjs"

const ctx = { servico: "Troca da válvula de GN", local: "Caldeira de recuperação 2", etapas: ["Isolar a linha"] }

describe("APP com IA (29/11/2026): riscos e medidas a partir da atividade", () => {
  it("o pedido leva a atividade, o serviço, o local, as etapas que já existem e as regras (não inventar, P e G de 1 a 10, hierarquia de controles, sem travessão)", () => {
    const p = pedidoRiscos("Vamos trocar a válvula com a linha despressurizada", ctx)
    for (const t of ["Vamos trocar a válvula", "Troca da válvula de GN", "Caldeira de recuperação 2", "Isolar a linha"]) expect(p).toContain(t)
    expect(p).toMatch(/1 a 10/)
    expect(p).toMatch(/PREPARATIVO.*EXECUÇÃO/)
    expect(p).toMatch(/elimina/i)
    expect(p).not.toMatch(/[—–]/)
  })
  it("lerRiscos: JSON em volta de texto; P e G só inteiros de 1 a 10; fase do formulário; textos limpos, sem travessão; no máximo 30 linhas", () => {
    const resp = "Segue:\n" + JSON.stringify({ linhas: [
      { etapa: " Isolar a linha ", fase: "execução", problema: "Vazamento de GN — explosão", p: 4, g: 9, motivo: "gás inflamável", causa: "Bloqueio mal feito", acao: "Bloqueio e etiquetagem (LOTO) com dupla verificação" },
      { etapa: "Içar a válvula", fase: "outra coisa", problema: "Queda da carga", p: 12, g: "8", motivo: "", causa: "", acao: "" },
      { etapa: "", problema: "  " },
    ] }) + "\nfim"
    expect(lerRiscos(resp)).toEqual([
      { etapa: "Isolar a linha", fase: "EXECUÇÃO", problema: "Vazamento de GN, explosão", p: 4, g: 9, motivo: "gás inflamável", causa: "Bloqueio mal feito", acao: "Bloqueio e etiquetagem (LOTO) com dupla verificação" },
      { etapa: "Içar a válvula", fase: null, problema: "Queda da carga", p: null, g: 8, motivo: null, causa: null, acao: null },
    ])
    const muitas = JSON.stringify({ linhas: Array.from({ length: 40 }, (_, i) => ({ etapa: `E${i}`, problema: `P${i}` })) })
    expect(lerRiscos(muitas)).toHaveLength(30)
    expect(lerRiscos("não sei")).toEqual([])
  })
})

describe("APP com IA: melhorar um risco já escrito e sugerir medidas", () => {
  it("o pedido leva a linha (etapa, problema, causa e ação que já existem) e manda manter o sentido", () => {
    const p = pedidoMelhorarRisco({ etapa: "Içar", problema: "pode cair", causa: "", acao: "" }, ctx)
    expect(p).toContain("pode cair")
    expect(p).toContain("Içar")
    expect(p).toMatch(/mantenha o sentido/i)
    expect(p).not.toMatch(/[—–]/)
  })
  it("lerMelhoria: devolve o problema melhorado, causa, ação, P, G e motivo; resposta vazia ou sem problema é null", () => {
    expect(lerMelhoria(JSON.stringify({ problema: "Queda da carga durante o içamento", causa: "Cinta danificada", acao: "Inspecionar cintas; isolar a área", p: 3, g: 8, motivo: "carga pesada" })))
      .toEqual({ problema: "Queda da carga durante o içamento", causa: "Cinta danificada", acao: "Inspecionar cintas; isolar a área", p: 3, g: 8, motivo: "carga pesada" })
    expect(lerMelhoria("nada")).toBeNull()
    expect(lerMelhoria(JSON.stringify({ problema: "" }))).toBeNull()
  })
})

describe("NR certa para cada assunto (29/11/2026: a IA citou NR-13 para bloqueio e NR-35/NR-12 para içamento)", () => {
  it("o pedido diz o que cada NR cobre, inclusive a NR-11 de içamento, e manda não trocar o nome do produto do texto", () => {
    const p = pedidoRiscos("troca de válvula de gás natural", {})
    expect(p).toMatch(/NR-10[^\n]*eletricidade/i)
    expect(p).toMatch(/NR-11[^\n]*(içamento|movimentação)/i)
    expect(p).toMatch(/NR-13[^\n]*(vasos|tubula)/i)
    expect(p).toMatch(/NR-35[^\n]*altura/i)
    expect(p).toMatch(/NR-33[^\n]*confinado/i)
    expect(p).toMatch(/nome do produto/i)
    expect(pedidoMelhorarRisco({ problema: "x" }, {})).toMatch(/NR-11/)
  })
})
