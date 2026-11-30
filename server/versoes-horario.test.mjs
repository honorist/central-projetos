import { describe, expect, it } from "vitest"
import { copiaVencida, deveGuardarCopia, ultimoMarco } from "./versoes-horario.mjs"

const em = (dia, h, m = 0) => new Date(2026, 10, dia, h, m) // novembro de 2026, hora local

describe("cópias de segurança do estudo FEL: uma às 11h e outra às 16h, por 2 meses", () => {
  it("o último marco que já passou: 11h ou 16h de hoje, ou 16h de ontem antes das 11h", () => {
    expect(ultimoMarco(em(11, 10, 59))).toEqual(em(10, 16))
    expect(ultimoMarco(em(11, 11, 0))).toEqual(em(11, 11))
    expect(ultimoMarco(em(11, 15, 59))).toEqual(em(11, 11))
    expect(ultimoMarco(em(11, 16, 0))).toEqual(em(11, 16))
    expect(ultimoMarco(em(11, 23, 30))).toEqual(em(11, 16))
  })
  it("guarda na primeira gravação depois de cada marco e não guarda de novo até o próximo", () => {
    // nunca houve cópia: guarda
    expect(deveGuardarCopia(null, em(11, 9))).toBe(true)
    // a última cópia é de antes das 11h: a primeira gravação a partir das 11h guarda
    expect(deveGuardarCopia(em(11, 9, 30), em(11, 11, 2))).toBe(true)
    // já guardou depois das 11h: as gravações seguintes não guardam
    expect(deveGuardarCopia(em(11, 11, 2), em(11, 11, 3))).toBe(false)
    expect(deveGuardarCopia(em(11, 11, 2), em(11, 15, 59))).toBe(false)
    // passou das 16h: guarda a da tarde, uma vez
    expect(deveGuardarCopia(em(11, 11, 2), em(11, 16, 20))).toBe(true)
    expect(deveGuardarCopia(em(11, 16, 20), em(11, 18))).toBe(false)
    // dia seguinte cedo: a cópia das 16h de ontem já existe, não guarda; se não existe, guarda
    expect(deveGuardarCopia(em(11, 16, 20), em(12, 8))).toBe(false)
    expect(deveGuardarCopia(em(11, 11, 2), em(12, 8))).toBe(true)
  })
  it("cópia com mais de 2 meses sai; com menos fica", () => {
    expect(copiaVencida(new Date(2026, 8, 10, 12), em(11, 12))).toBe(true)   // 10/09 visto em 11/11
    expect(copiaVencida(new Date(2026, 8, 12, 12), em(11, 12))).toBe(false)  // 12/09 visto em 11/11
    expect(copiaVencida(em(11, 11), em(11, 12))).toBe(false)
  })
})

describe("no armazém: o estudo FEL guarda uma cópia por marco, as outras coleções uma por gravação", () => {
  it("três gravações seguidas do estudo deixam uma cópia só; cópia com mais de 2 meses sai na próxima", async () => {
    const fs = await import("node:fs/promises"), os = await import("node:os"), path = await import("node:path")
    const { criarArmazem } = await import("./armazem.mjs")
    const raiz = await fs.mkdtemp(path.join(os.tmpdir(), "central-versoes-"))
    const a = criarArmazem(raiz)
    const dir = path.join(raiz, "_versoes", "gestaofel", "fel_f1")
    await a.salvar("gestaofel", { id: "fel_f1", estudo: "1", n: 0 })
    for (const n of [1, 2, 3]) await a.salvar("gestaofel", { id: "fel_f1", estudo: "1", n })
    expect((await fs.readdir(dir)).length).toBe(1)
    // envelhece a cópia: passa a ser de antes do último marco e de mais de 2 meses
    const [velha] = await fs.readdir(dir)
    const antiga = new Date(Date.now() - 70 * 86400000)
    await fs.utimes(path.join(dir, velha), antiga, antiga)
    await a.salvar("gestaofel", { id: "fel_f1", estudo: "1", n: 4 })
    const depois = await fs.readdir(dir)
    expect(depois.length).toBe(1)
    expect(depois[0]).not.toBe(velha)
    // coleção comum continua com uma cópia por gravação
    const t = await a.salvar("tarefas", { titulo: "x", status: "A fazer" })
    await a.salvar("tarefas", { ...t, titulo: "y" })
    await a.salvar("tarefas", { ...t, titulo: "z" })
    expect((await fs.readdir(path.join(raiz, "_versoes", "tarefas", t.id))).length).toBe(2)
    await fs.rm(raiz, { recursive: true, force: true })
  })
})
