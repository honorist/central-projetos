import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"
import { MAX_LINHAS_OFICIAL, gerarAppXlsx, pxg } from "./app-xlsx.mjs"
import { temModelosReais, usarMarcaDeTeste } from "./marca-teste.mjs"

usarMarcaDeTeste()
// os modelos xlsx levam a marca (config/marca, fora do repositório): sem eles, os testes dos modelos são pulados
const comModelo = it.skipIf(!temModelosReais())

const JSZip = createRequire(import.meta.url)("jszip")

const APP = {
  numero: "007", responsavel: "Fulano", data: "10/02/2026", depto: "Engenharia",
  servico: "Bloqueio do recebimento de gás <teste & escape>", local: "Energia", quando: "Durante a PG",
  riscoNaoExecutar: "Não comparar a medição.",
  linhas: [
    { uid: "a", idTexto: "1", etapa: "Preparação" },
    { uid: "b", idTexto: "1.1", etapa: "Identificar a linha", duracao: "0,5h", fase: "PREPARATIVO", problema: "Linha errada", p: 1, g: 3 },
    { uid: "c", idTexto: "2.1", etapa: "Fechar válvulas", duracao: "1h", critica: true, fase: "EXECUÇÃO", problema: "Linha pressurizada", p: 7, g: 10, prevencao: true, causa: "Bypass aberto", acao: "LOTO", responsavel: "Operação", prazo: "Na atividade", status: "Em andamento", evidencia: "Foto" },
  ],
  assinaturas: [{ nome: "Fulano", cargo: "Especialista" }, { nome: "Beltrano", cargo: "Coordenador" }, { nome: "" }],
}

async function abrir(formato, app = APP) {
  const { buffer, nome } = await gerarAppXlsx(app, formato)
  const zip = await JSZip.loadAsync(buffer)
  const ler = n => zip.file(n).async("string")
  return { nome, zip, analise: await ler("xl/worksheets/sheet1.xml"), prevencao: await ler("xl/worksheets/sheet2.xml"), wb: await ler("xl/workbook.xml") }
}
/** XML da célula (ou undefined se não existe). */
const cel = (xml, ref) => new RegExp(`<c r="${ref}"[^>]*?(?:/>|>[\\s\\S]*?</c>)`).exec(xml)?.[0]

describe("APP em Excel", () => {
  it("PxG do servidor é o mesmo da tela", () => {
    expect(pxg({ p: 7, g: 10 })).toBe(70)
    expect(pxg({ p: 7 })).toBe(0)
    expect(pxg({ p: 12, g: 2 })).toBe(0)
  })

  comModelo("FR-PC-0309: cabeçalho, linhas com fórmula, sobras recolhidas e prevenção", async () => {
    const { nome, zip, analise, prevencao, wb } = await abrir("oficial")
    expect(nome).toMatch(/^APP 007 - .*\(FR-PC-0309\)\.xlsx$/)
    expect(cel(analise, "B1")).toContain("Número: 007")
    expect(cel(analise, "B5")).toContain("&lt;teste &amp; escape&gt;")
    expect(cel(analise, "C6")).toContain("QUANDO: Durante a PG")
    // etapa "1" numera a coluna A; o ID "1.1" vai na D junto do problema
    expect(cel(analise, "A8")).toContain("<v>1</v>")
    expect(cel(analise, "D9")).toContain("1.1")
    expect(cel(analise, "C10")).toContain("EXECUÇÃO")
    // a etapa usa a cópia do estilo 15 com quebra de linha (o original cortava o texto comprido)
    const estilos = await zip.file("xl/styles.xml").async("string")
    const xfs = [.../<cellXfs count="(\d+)">([\s\S]*?)<\/cellXfs>/.exec(estilos)[2].matchAll(/<xf\b(?:[^>]*\/>|[^>]*>[\s\S]*?<\/xf>)/g)].map(x => x[0])
    expect(Number(/<cellXfs count="(\d+)"/.exec(estilos)[1])).toBe(xfs.length)
    const sEtapa = Number(/\ss="(\d+)"/.exec(cel(analise, "B10"))[1])
    expect(sEtapa).toBeGreaterThan(15)
    expect(xfs[sEtapa]).toContain('wrapText="1"')
    expect(xfs[sEtapa].replace(' wrapText="1"', "")).toBe(xfs[15])
    expect(cel(analise, "H10")).toBe('<c r="H10" s="16"><f>F10*G10</f><v>70</v></c>')
    expect(/<row r="10"[^>]*>/.exec(analise)[0]).not.toContain("hidden")
    expect(/<row r="11"[^>]*>/.exec(analise)[0]).toContain('hidden="1"')
    expect(cel(analise, "E110")).toContain("Fulano - Especialista")
    expect(cel(analise, "E111")).toContain("Beltrano - Coordenador")
    expect(cel(analise, "E112")).toBeUndefined() // assinatura sem nome não entra
    expect(analise).not.toContain('t="shared"')
    expect(cel(prevencao, "C2")).toContain("2.1")
    expect(cel(prevencao, "F2")).toContain("LOTO")
    expect(cel(prevencao, "K2")).toContain("Foto")
    expect(wb).toContain('fullCalcOnLoad="1"')
    expect(zip.file("xl/calcChain.xml")).toBeNull()
  })

  comModelo("modelo da pasta App: linhas, total, bloco do risco deslocado e assinaturas em duas colunas", async () => {
    const { nome, analise, prevencao, wb } = await abrir("pasta")
    expect(nome).toContain("(Modelo pasta App)")
    expect(cel(analise, "E3")).toContain("Resp.: Fulano")
    expect(cel(analise, "E12")).toContain(">x<")
    expect(cel(analise, "J12")).toBe('<c r="J12" s="63"><f>H12*I12</f><v>70</v></c>')
    expect(cel(analise, "J10")).toBe('<c r="J10" s="63"/>') // etapa sem nota: sem fórmula
    // 3 linhas: total na 13, legenda 14 a 16, risco 17, texto 18 a 20
    expect(cel(analise, "J13")).toBe('<c r="J13" s="63"><f>SUM(J10:J12)</f><v>73</v></c>')
    expect(cel(analise, "B18")).toContain("Não comparar a medição.")
    expect(analise).toContain('<mergeCell ref="B18:J20"/>')
    expect(analise).toContain('<autoFilter ref="B8:J13"')
    expect(cel(analise, "C25")).toContain("Fulano - Especialista")
    expect(cel(analise, "G25")).toContain("Beltrano - Coordenador")
    expect(wb).toContain("$B$8:$J$13")
    expect(cel(prevencao, "A2")).toContain("2.1")
    expect(cel(prevencao, "D2")).toContain("LOTO")
  })

  comModelo("prazo em data sai dd/mm/aaaa e a evidência leva a descrição e os nomes dos anexos", async () => {
    const app = { ...APP, linhas: [{ ...APP.linhas[2], prazo: "2026-12-05", evidencia: "Foto do bloqueio", anexos: ["bloqueio.jpg", "ata.pdf"] }] }
    const oficial = await abrir("oficial", app)
    expect(cel(oficial.prevencao, "I2")).toContain(">05/12/2026<")
    expect(cel(oficial.prevencao, "K2")).toContain("Foto do bloqueio\nAnexo: bloqueio.jpg\nAnexo: ata.pdf")
    const pasta = await abrir("pasta", app)
    expect(cel(pasta.prevencao, "F2")).toContain(">05/12/2026<")
    // prazo antigo em texto continua saindo como foi escrito
    expect(cel((await abrir("pasta")).prevencao, "F2")).toContain("Na atividade")
  })

  comModelo("APP vazia gera os dois formatos sem erro", async () => {
    for (const f of ["oficial", "pasta"]) expect((await gerarAppXlsx({}, f)).buffer.length).toBeGreaterThan(5000)
  })

  comModelo("recusa formato desconhecido e APP maior que o modelo oficial", async () => {
    await expect(gerarAppXlsx(APP, "pdf")).rejects.toThrow(/Formato desconhecido/)
    const grande = { linhas: Array.from({ length: MAX_LINHAS_OFICIAL + 1 }, (_, i) => ({ uid: String(i), etapa: "x" })) }
    await expect(gerarAppXlsx(grande, "oficial")).rejects.toThrow(/82 linhas/)
    expect((await gerarAppXlsx(grande, "pasta")).buffer.length).toBeGreaterThan(5000)
  })
})
