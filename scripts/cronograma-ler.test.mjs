import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { caminhoCronograma, listarCronogramas, resumoCronograma } from "./cronograma-ler.mjs"

// JSON no formato do MPXJ, com as colunas do modelo da Engenharia na linha principal
const json = (topoExtra = {}, comColunas = true) => ({
  property_values: { status_date: "2026-09-30T17:00:00.0" },
  custom_fields: comColunas ? [
    { field_type_class: "task", field_type: "number2", field_alias: "% Prev. Fís.-EAP" },
    { field_type_class: "task", field_type: "number3", field_alias: "% Concl. Fís.-EAP" },
    { field_type_class: "task", field_type: "date1", field_alias: "Dt Status" },
  ] : [],
  tasks: [
    { name: "Projeto X", outline_level: 0, summary: true, baseline_start: "2026-01-01T08:00:00.0", baseline_finish: "2026-04-30T17:00:00.0", start: "2026-01-01T08:00:00.0", finish: "2026-06-15T17:00:00.0", number2: 80, number3: 60, date1: "2026-03-31T17:00:00.0", percent_complete: 55, ...topoExtra },
    { name: "Fase", outline_level: 1, summary: true },
    { name: "Engenharia", outline_level: 2, baseline_cost: 40, baseline_start: "2026-01-01T08:00:00.0", baseline_finish: "2026-01-31T17:00:00.0", percent_complete: 100 },
    { name: "Montagem", outline_level: 2, baseline_cost: 60, baseline_start: "2026-02-01T08:00:00.0", baseline_finish: "2026-04-30T17:00:00.0", percent_complete: 30 },
    { name: "Aprovação", outline_level: 2, milestone: true, finish: "2026-01-05T08:00:00.0", percent_complete: 100 },
    { name: "Término", outline_level: 2, milestone: true, finish: "2026-06-15T17:00:00.0" },
  ],
})

describe("cronograma (MS Project via MPXJ)", () => {
  it("usa as colunas % Prev./% Concl. Fís. e a Dt Status da linha principal, pelo nome da coluna", () => {
    const r = resumoCronograma(json())
    expect(r).toMatchObject({ dataStatus: "2026-03-31", previsto: 80, realizado: 60, desvio: -20, baseline: "2026-04-30", tendencia: "2026-06-15" })
    expect(r.fonte).toMatch(/colunas/)
    expect(r.marcos).toEqual([{ nome: "Aprovação", data: "2026-01-05", concluido: true }, { nome: "Término", data: "2026-06-15", concluido: false }])
  })

  it("curva prevista mês a mês pela linha de base com os pesos, na escala do % Prev. da data de status", () => {
    const r = resumoCronograma(json())
    expect(r.curvaPrevista.map(c => c.mes)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"])
    expect(r.curvaPrevista.at(-1).previsto).toBe(100)
    // jan: só a Engenharia (40% do peso) completa; escala = 80 / previsto calculado em 31/03
    expect(r.curvaPrevista[0].previsto).toBeLessThan(r.curvaPrevista[1].previsto)
  })

  it("sem as colunas do modelo: valor agregado pelos pesos e a data de status do projeto", () => {
    const r = resumoCronograma(json({}, false))
    expect(r.dataStatus).toBe("2026-09-30")
    expect(r.realizado).toBe(58) // 40×100% + 60×30%
    expect(r.previsto).toBe(100) // em 30/09 a linha de base já tinha terminado
    expect(r.fonte).toMatch(/pesos/)
  })

  it("pacotes da EAP: os níveis 1 e 2 que não são marco, com o % do modelo ou o do Project e os términos", () => {
    const j = json()
    j.tasks[1] = { ...j.tasks[1], number3: 45, finish: "2026-06-15T17:00:00.0", baseline_finish: "2026-04-30T17:00:00.0" }
    j.tasks.push({ name: "Detalhe", outline_level: 3, percent_complete: 10 }, { name: "Fase 2", outline_level: 1, summary: true, percent_complete: 5 })
    expect(resumoCronograma(j).pacotes).toEqual([
      { nome: "Fase", nivel: 1, realizado: 45, termino: "2026-06-15", baseline: "2026-04-30" },
      { nome: "Engenharia", nivel: 2, realizado: 100, termino: undefined, baseline: "2026-01-31" },
      { nome: "Montagem", nivel: 2, realizado: 30, termino: undefined, baseline: "2026-04-30" },
      { nome: "Fase 2", nivel: 1, realizado: 5, termino: undefined, baseline: undefined },
    ])
  })
  it("pacotes da EAP: quando o nível 1 é só o próprio projeto, os pacotes começam no nível de baixo", () => {
    const j = json()
    j.tasks.push({ name: "Solda", outline_level: 3, percent_complete: 10 }, { name: "Marco fino", outline_level: 3, milestone: true })
    expect(resumoCronograma(j).pacotes.map(p => [p.nome, p.nivel])).toEqual([["Engenharia", 1], ["Montagem", 1], ["Solda", 2]])
  })
  it("só abre cronograma de dentro da pasta da carteira; a lista é só de nomes", () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "central-crono-teste-"))
    fs.writeFileSync(path.join(pasta, "GB-1 - Meu projeto.mpp"), "x")
    fs.writeFileSync(path.join(pasta, "~$GB-1 - Meu projeto.mpp"), "x") // arquivo de trava do Project
    fs.mkdirSync(path.join(pasta, "ENCERRADOS"))
    fs.writeFileSync(path.join(pasta, "ENCERRADOS", "GB-0 - Velho.mpp"), "x")
    fs.writeFileSync(path.join(pasta, "planilha.xlsx"), "x")
    expect(listarCronogramas(pasta)).toEqual(["ENCERRADOS\\GB-0 - Velho.mpp", "GB-1 - Meu projeto.mpp"])
    expect(caminhoCronograma("GB-1 - Meu projeto.mpp", pasta)).toBe(path.join(pasta, "GB-1 - Meu projeto.mpp"))
    expect(() => caminhoCronograma("..\\fora.mpp", pasta)).toThrow(/fora da pasta/)
    expect(() => caminhoCronograma(path.join(path.parse(process.cwd()).root, "Windows", "a.mpp"), pasta)).toThrow(/fora da pasta/)
    expect(() => caminhoCronograma("planilha.xlsx", pasta)).toThrow(/fora da pasta/)
  })
})
