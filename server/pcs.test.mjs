import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"
import { criarPcs, resumoColetas } from "./pcs.mjs"

describe("saúde dos PCs", () => {
  it("listar ignora coletor.json e <PC>-diagnostico.json, que moram na mesma pasta", async () => {
    const dados = await fs.mkdtemp(path.join(os.tmpdir(), "pcs-"))
    const dir = path.join(dados, "_pcs")
    await fs.mkdir(dir)
    await fs.writeFile(path.join(dir, "coletor.json"), JSON.stringify({ pc: "OUTRO", inicio: "2026-10-24T08:00:00Z", ate: "2026-10-24T09:00:00Z" }))
    await fs.writeFile(path.join(dir, "OUTRO-diagnostico.json"), JSON.stringify({ pc: "OUTRO", quando: "2026-10-23T23:08:00Z", ok: true, falhas: 0, itens: [] }))
    await fs.writeFile(path.join(dir, "OUTRO.json"), JSON.stringify({ pc: "OUTRO", visto: "2026-10-24T08:46:00Z", servidorDesde: "2026-10-24T00:46:00Z", coletas: {}, backupCofre: null }))
    await fs.writeFile(path.join(dir, "quebrado.json"), "{")
    const pcs = criarPcs({ dados, historicoExecucoes: () => [] })
    const lista = await pcs.listar()
    expect(lista.map(p => p.pc)).toEqual(["OUTRO"])
    expect(lista[0].backupCofre).toBeNull()
    await fs.rm(dados, { recursive: true, force: true })
  })

  it("fonte pulada fica registrada como pulada, sem data de ok (29/11/2026)", () => {
    expect(resumoColetas([{ tarefa: "sap", estado: "pulado", fim: "2026-11-29T11:00:02Z" }])).toEqual({ sap: { pulado: "2026-11-29T11:00:02Z" } })
  })

  it("guarda a última coleta boa e a última falha de cada fonte", () => {
    expect(resumoColetas([
      { tarefa: "sap", estado: "ok", fim: "2026-10-22T08:10:00Z" },
      { tarefa: "sap", estado: "erro", fim: "2026-10-23T08:10:00Z" },
      { tarefa: "zeev", estado: "ok", fim: "2026-10-23T08:20:00Z" },
    ])).toEqual({ sap: { ok: "2026-10-22T08:10:00Z", falha: "2026-10-23T08:10:00Z" }, zeev: { ok: "2026-10-23T08:20:00Z" } })
  })
})

describe("backup semanal do cofre", () => {
  it("só grava com a senha guardada, uma vez por semana, e fica com os 8 últimos", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cofre-bkp-"))
    process.env.CENTRAL_COFRE = path.join(dir, "credenciais.json")
    vi.resetModules() // o cofre lê a pasta na carga: recarrega com a pasta temporária
    const { backupSemanal, DIR_BACKUPS } = await import("./cofre.mjs")
    expect(DIR_BACKUPS.startsWith(dir)).toBe(true)
    let senha = ""
    const cofre = { ambiente: async () => (senha ? { COFRE_BACKUP_SENHA: senha } : {}), exportar: async s => ({ tipo: "central-cofre", s: s.length }) }
    expect(await backupSemanal(cofre, Date.parse("2026-10-01"))).toBeNull()
    senha = "senha-forte-1"
    expect(path.basename(await backupSemanal(cofre, Date.parse("2026-10-01")))).toBe("cofre-2026-10-01.json")
    expect(await backupSemanal(cofre, Date.parse("2026-10-05"))).toBeNull()
    for (let d = 8; d <= 80; d += 8) await backupSemanal(cofre, Date.parse("2026-10-01") + d * 86400000)
    const arqs = (await fs.readdir(DIR_BACKUPS)).sort()
    expect(arqs).toHaveLength(8)
    expect(arqs[0]).toBe("cofre-2026-10-25.json")
    delete process.env.CENTRAL_COFRE
    await fs.rm(dir, { recursive: true, force: true })
  })
})
