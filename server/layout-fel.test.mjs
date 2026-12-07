// Conta de linhas dos textos do mês do report do estudo em FEL (decisão de 11/11/2026: o gerador não reduz
// foto nem letra sozinho; a tela avisa que está longo e o usuário pode reduzir a fonte daquele report).
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"
import { CAMINHO_PADRAO, RAIZ_APP } from "./config.mjs"
import { FONTE_MINIMA, FONTE_PADRAO, FOTO_MINIMA, fonteTextosFel, layoutTextosFel } from "./layout-fel.mjs"

const linhas = n => Array.from({ length: n }, (_, i) => `Entrega ${i + 1}`)
// casos comparados entre o gerador e o espelho da tela
const CASOS = [
  {},
  { destaque: "Destaque", entregas: ["a", "    recuado", "", "b"], proximos: ["c"], riscos: "r1\n\nr2\n", apoio: [] },
  { entregas: linhas(12), proximos: linhas(3), riscos: "risco", apoio: ["apoio 1", "apoio 2"], fotos: [{ legenda: "Legenda" }, {}] },
  { destaque: "x", entregas: linhas(30), proximos: [], riscos: "", apoio: [], fotos: [{}] },
  { entregas: ["Linha muito comprida ".repeat(20), "\tcom tabulação"], proximos: ["  "], riscos: "a\r\nb", apoio: [""] },
  // markdown (07/12/2026): no limite exato de uma linha, as marcações não podem contar como letras
  { destaque: "**x**", entregas: [`**${"a".repeat(75)}**`, `# ${"a".repeat(75)}`, `    - ${"b".repeat(60)}`], proximos: ["*c*"], riscos: `*${"r".repeat(157)}*`, apoio: [] },
  ...[14, 13, 12, 11, 10, 9, 15, 12.5, "12", null].map(fonte => ({ destaque: "x", entregas: linhas(26), proximos: linhas(5), riscos: "r", apoio: ["a"], fotos: [{ legenda: "L" }], fonte })),
]

function arquivoEspelho() {
  try {
    const fonte = JSON.parse(fs.readFileSync(CAMINHO_PADRAO, "utf8")).gestaoFel?.fonte
    if (!fonte) return null
    const arq = path.resolve(RAIZ_APP, fonte, "src", "lib", "layoutReportFel.ts")
    return fs.existsSync(arq) ? arq : null
  } catch { return null }
}

describe("conta de linhas dos textos do mês (report do estudo em FEL)", () => {
  it("fonte: a escolhida, inteira de 10 a 14 pt; qualquer outra coisa vale 14", () => {
    expect([FONTE_PADRAO, FONTE_MINIMA, FOTO_MINIMA]).toEqual([14, 10, 1.2])
    expect([14, 13, 10].map(fonteTextosFel)).toEqual([14, 13, 10])
    expect([undefined, null, 9, 15, 12.5, "12", NaN].map(fonteTextosFel)).toEqual([14, 14, 14, 14, 14, 14, 14])
  })

  it("mede sem as marcações de markdown: **, # e - não contam como letras (07/12/2026)", () => {
    const e = "a".repeat(75), r = "a".repeat(157)
    // linhas suficientes para passar da altura mínima dos quadros (1,2 e 0,6 pol.)
    const com = layoutTextosFel({ entregas: Array(4).fill([`**${e}**`, `# ${e}`]).flat(), riscos: Array(4).fill(`*${r}*`).join("\n") })
    const sem = layoutTextosFel({ entregas: Array(8).fill(e), riscos: Array(4).fill(r).join("\n") })
    expect([com.hEP, com.hRA]).toEqual([sem.hEP, sem.hRA])
    expect(com.tEnt.split("\n")[0]).toBe(`**${e}**`)
  })

  it("texto curto cabe; as imagens ficam com o que sobra até perto do rodapé", () => {
    const l = layoutTextosFel({ entregas: ["a"], proximos: ["b"], riscos: "c", apoio: [] })
    expect(l.cabe).toBe(true)
    expect(l.linhasAMais).toBe(0)
    expect(l.hFotos).toBeCloseTo(l.sobra, 10)
    expect(l.yFotos + l.hFotos).toBeCloseTo(14.8, 10)
  })

  it("cada linha a mais desce as imagens uma linha de 14 pt; quando sobra menos que o mínimo delas, não cabe", () => {
    const de = n => layoutTextosFel({ entregas: linhas(n), proximos: [], riscos: "", apoio: [] })
    expect(de(11).yFotos - de(10).yFotos).toBeCloseTo((14 * 1.2) / 72, 10)
    // o maior número de linhas que ainda cabe: com uma a mais, as imagens passam do fim do slide
    let n = 1
    while (de(n + 1).cabe) n++
    expect(de(n).sobra).toBeGreaterThanOrEqual(FOTO_MINIMA)
    expect(de(n + 1).sobra).toBeLessThan(FOTO_MINIMA)
    expect(de(n + 1).linhasAMais).toBe(1)
    expect(de(n + 5).linhasAMais).toBe(5)
    expect(de(n + 1).hFotos).toBe(FOTO_MINIMA) // as imagens não encolhem abaixo do mínimo
  })

  it("fonte menor escolhida no report: o mesmo texto ocupa menos e volta a caber", () => {
    const texto = { entregas: linhas(34), proximos: [], riscos: "", apoio: [] }
    expect(layoutTextosFel(texto).cabe).toBe(false)
    expect(layoutTextosFel({ ...texto, fonte: 10 }).cabe).toBe(true)
    expect(layoutTextosFel({ ...texto, fonte: 10 }).fonte).toBe(10)
    expect(layoutTextosFel({ ...texto, fonte: 13 }).hEP).toBeLessThan(layoutTextosFel(texto).hEP)
  })

  it("legenda nas imagens tira a altura dela do que sobra", () => {
    const base = { entregas: ["a"], proximos: [], riscos: "", apoio: [] }
    expect(layoutTextosFel(base).sobra - layoutTextosFel({ ...base, fotos: [{ legenda: "L" }] }).sobra).toBeCloseTo(0.36, 10)
  })

  // o espelho mora no app da Gestão FEL (gestaoFel.fonte da config/central.json deste PC); sem a configuração
  // real ou sem a pasta do app, o teste é pulado
  const espelho = arquivoEspelho()
  it.skipIf(!espelho)("o espelho da tela da Gestão FEL (layoutReportFel.ts) dá exatamente a mesma conta", async () => {
    const tela = await import(/* @vite-ignore */ pathToFileURL(espelho).href)
    expect([tela.FONTE_PADRAO, tela.FONTE_MINIMA, tela.FOTO_MINIMA]).toEqual([FONTE_PADRAO, FONTE_MINIMA, FOTO_MINIMA])
    for (const caso of CASOS) expect(tela.layoutTextosFel(caso), JSON.stringify(caso).slice(0, 80)).toEqual(layoutTextosFel(caso))
    expect(tela.layoutTextosFel(CASOS[2], false)).toEqual(layoutTextosFel(CASOS[2], false))
  })
})
