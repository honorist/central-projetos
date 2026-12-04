import { describe, expect, it, beforeEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { copiarCronograma, copiarCronogramas } from "./cronograma-copiar.mjs"

let carteira, raiz
beforeEach(() => {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), "cron-"))
  carteira = path.join(t, "carteira"); raiz = path.join(t, "projetos")
  fs.mkdirSync(carteira); fs.mkdirSync(path.join(raiz, "2026 - Obra", "03 – Cronogramas"), { recursive: true })
  fs.writeFileSync(path.join(carteira, "obra.mpp"), "v1")
})
const p = { nome: "Obra", cronograma: "obra.mpp", pasta: "2026 - Obra" }
const destino = () => path.join(raiz, "2026 - Obra", "03 – Cronogramas", "obra.mpp")
const op = () => ({ pastaCronogramas: carteira, raiz })

describe("copiarCronograma", () => {
  it("copia para a pasta 03 que já existe", async () => {
    expect(await copiarCronograma(p, op())).toBe("copiado")
    expect(fs.readFileSync(destino(), "utf8")).toBe("v1")
  })
  it("não copia de novo quando o do projeto está em dia", async () => {
    await copiarCronograma(p, op())
    expect(await copiarCronograma(p, op())).toBe("igual")
  })
  it("atualiza quando o da carteira é mais novo", async () => {
    await copiarCronograma(p, op())
    fs.writeFileSync(path.join(carteira, "obra.mpp"), "v2 maior")
    fs.utimesSync(path.join(carteira, "obra.mpp"), new Date(), new Date(Date.now() + 60000))
    expect(await copiarCronograma(p, op())).toBe("atualizado")
    expect(fs.readFileSync(destino(), "utf8")).toBe("v2 maior")
  })
  it("não mexe quando o do projeto é mais novo que o da carteira", async () => {
    await copiarCronograma(p, op())
    fs.writeFileSync(destino(), "editado no projeto")
    fs.utimesSync(destino(), new Date(), new Date(Date.now() + 60000))
    expect(await copiarCronograma(p, op())).toBe("igual")
    expect(fs.readFileSync(destino(), "utf8")).toBe("editado no projeto")
  })
  it("cria a pasta 03 com o nome padrão quando falta", async () => {
    fs.rmSync(path.join(raiz, "2026 - Obra", "03 – Cronogramas"), { recursive: true })
    expect(await copiarCronograma(p, op())).toBe("copiado")
    expect(fs.existsSync(destino())).toBe(true)
  })
  it("cronograma em subpasta da carteira vai só com o nome do arquivo", async () => {
    fs.mkdirSync(path.join(carteira, "sub")); fs.writeFileSync(path.join(carteira, "sub", "x.mpp"), "a")
    expect(await copiarCronograma({ ...p, cronograma: path.join("sub", "x.mpp") }, op())).toBe("copiado")
    expect(fs.existsSync(path.join(raiz, "2026 - Obra", "03 – Cronogramas", "x.mpp"))).toBe(true)
  })
  it("sem cronograma, sem pasta ligada ou pasta que não existe: nada a fazer", async () => {
    expect(await copiarCronograma({ ...p, cronograma: undefined }, op())).toBe("nada")
    expect(await copiarCronograma({ ...p, pasta: undefined }, op())).toBe("nada")
    expect(await copiarCronograma({ ...p, pasta: "não existe" }, op())).toBe("nada")
    expect(fs.existsSync(path.join(raiz, "não existe"))).toBe(false)
  })
  it("arquivo sumiu da carteira: nada, sem erro", async () => {
    expect(await copiarCronograma({ ...p, cronograma: "outro.mpp" }, op())).toBe("nada")
  })
})

describe("copiarCronogramas", () => {
  it("pula arquivados, conta o que copiou e junta os erros sem parar", async () => {
    const r = await copiarCronogramas([p, { ...p, nome: "Velho", arquivado: true }, { nome: "Fora", cronograma: path.join("..", "fora.mpp"), pasta: "2026 - Obra" }], op())
    expect(r.copiados).toBe(1)
    expect(r.erros).toEqual(["Fora: Cronograma fora da pasta da carteira"])
  })
})
