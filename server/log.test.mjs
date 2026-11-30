import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-log-"))
process.env.CENTRAL_LOGS = tmp
const { arquivoDoDia, logar, podarLogs } = await import("./log.mjs")

describe("log persistente", () => {
  it("grava uma linha JSON por evento no arquivo do dia, com PC e pid", () => {
    logar("erro", "teste", "algo deu errado", { codigo: 7 })
    const linhas = fs.readFileSync(arquivoDoDia(), "utf8").trim().split("\n")
    const ultimo = JSON.parse(linhas.at(-1))
    expect(ultimo).toMatchObject({ nivel: "erro", origem: "teste", msg: "algo deu errado", codigo: 7, pid: process.pid, pc: os.hostname() })
    expect(ultimo.t).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })
  it("poda só os arquivos com mais de 30 dias (eventos, log de coleta e histórico mensal)", () => {
    const mesAtual = new Date().toISOString().slice(0, 7)
    for (const n of ["central-2020-01-01.jsonl", "coleta-zeev-20200101T120000.log", "execucoes-2020-01.jsonl", `execucoes-${mesAtual}.jsonl`, "coleta-sap-99991231T000000.log"]) fs.writeFileSync(path.join(tmp, n), "x\n")
    podarLogs()
    expect(fs.existsSync(path.join(tmp, "central-2020-01-01.jsonl"))).toBe(false)
    expect(fs.existsSync(path.join(tmp, "coleta-zeev-20200101T120000.log"))).toBe(false)
    expect(fs.existsSync(path.join(tmp, "execucoes-2020-01.jsonl"))).toBe(false)
    expect(fs.existsSync(path.join(tmp, `execucoes-${mesAtual}.jsonl`))).toBe(true)
    expect(fs.existsSync(path.join(tmp, "coleta-sap-99991231T000000.log"))).toBe(true)
    expect(fs.existsSync(arquivoDoDia())).toBe(true)
  })
})
