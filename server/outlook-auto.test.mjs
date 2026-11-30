import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-outlook-auto-"))
process.env.TEMP = process.env.TMP = tmp
process.env.CENTRAL_COFRE = path.join(tmp, "credenciais.json")
process.env.CENTRAL_DADOS = path.join(tmp, "dados")
const { estadoOutlookAuto, iniciarOutlookAuto } = await import("./outlook-auto.mjs")

describe("Outlook automático", () => {
  it("fora do Windows não liga (sem COM do Outlook nem tasklist) e a tela não diz que está ativo", () => {
    expect(iniciarOutlookAuto({ plataforma: "linux" })).toBe(false)
    const s = estadoOutlookAuto()
    expect(s.ativo).toBe(false)
    expect(s.motivo).toMatch(/só no Windows/)
  })
})
