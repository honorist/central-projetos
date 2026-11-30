import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { iniciarAgenda, lerHorarios, precisaRodar, ultimoHorario } from "./agenda.mjs"

const H = ["08:00", "13:00"]
const d = (dia, h, m = 0) => new Date(2026, 10, dia, h, m)

describe("coleta agendada dentro do servidor (30/11/2026)", () => {
  it("lê só horários HH:MM válidos", () => {
    expect(lerHorarios(" 08:00, 13:00,25:00,abc,")).toEqual(["08:00", "13:00"])
    expect(lerHorarios(undefined)).toEqual([])
  })
  it("último horário que passou: hoje ou ontem", () => {
    expect(ultimoHorario(d(30, 7, 59), H)).toEqual(d(29, 13))
    expect(ultimoHorario(d(30, 9), H)).toEqual(d(30, 8))
    expect(ultimoHorario(d(30, 20), H)).toEqual(d(30, 13))
  })
  it("ao acordar roda uma vez se perdeu um horário; não roda de novo depois", () => {
    expect(precisaRodar(d(30, 15), H, d(30, 9))).toBe(true) // dormiu às 13h
    expect(precisaRodar(d(30, 15), H, d(30, 14))).toBe(false)
    expect(precisaRodar(d(30, 7), H, d(29, 13, 5))).toBe(false) // nada passou desde a última
    expect(precisaRodar(d(30, 10), H, null)).toBe(true)
    expect(precisaRodar(d(30, 10), [], null)).toBe(false)
  })
  it("grava a última rodada no disco e respeita depois de 'acordar' (novo processo)", () => {
    const arquivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "agenda-")), "agenda.json")
    const rodadas = []
    const intervalo = globalThis.setInterval
    let tique
    globalThis.setInterval = f => { tique = f; return { unref() {} } }
    try {
      let agora = d(30, 15)
      iniciarAgenda({ horarios: H, arquivo, rodar: t => rodadas.push(t), agora: () => agora })
      tique()
      // "acordou" de novo mais tarde, sem horário novo no meio
      agora = d(30, 18)
      iniciarAgenda({ horarios: H, arquivo, rodar: t => rodadas.push(t), agora: () => agora })
      // passou das 8h do dia seguinte
      agora = d(31, 8, 30)
      tique()
    } finally { globalThis.setInterval = intervalo }
    expect(rodadas).toEqual([d(30, 15), d(31, 8, 30)])
    expect(typeof iniciarAgenda({ horarios: [], rodar: () => {}, arquivo })).toBe("function")
  })
})
