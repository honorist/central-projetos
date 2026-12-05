import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { iniciarMedicao, lerMemoriaCgroup } from "./memoria.mjs"

const MB = 1048576
function cgroup(atual, stat) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "cgroup-"))
  if (atual != null) fs.writeFileSync(path.join(raiz, "memory.current"), `${atual}\n`)
  if (stat != null) fs.writeFileSync(path.join(raiz, "memory.stat"), stat)
  return raiz
}

describe("lerMemoriaCgroup", () => {
  it("separa o programa (anon) do cache de arquivo", () => {
    const raiz = cgroup(240656384, "anon 68063232\nfile 162406400\nkernel 5726208\n")
    expect(lerMemoriaCgroup(raiz)).toEqual({ totalMb: 230, programaMb: 65, cacheMb: 155 })
  })
  it("sem cgroup legível devolve null", () => {
    expect(lerMemoriaCgroup(cgroup(null, null))).toBeNull()
    expect(lerMemoriaCgroup(path.join(os.tmpdir(), "nao-existe-cgroup"))).toBeNull()
  })
})

describe("iniciarMedicao", () => {
  const leitor = valores => { let i = 0; return () => { const v = valores[Math.min(i++, valores.length - 1)]; return v == null ? null : { totalMb: v + 50, programaMb: v, cacheMb: 50 } } }

  it("guarda o pico e grava uma linha só ao parar", () => {
    const linhas = []
    let tique = () => {}
    const agendar = fn => { tique = fn; return { parar: () => { tique = () => {} } } }
    const parar = iniciarMedicao("zeev", { ler: leitor([100, 300, 200]), agendar, rodando: () => 2, log: m => linhas.push(m) })
    tique() // amostra do relógio: 300
    parar() // amostra final: 200
    parar()
    expect(linhas).toEqual(["zeev: pico programa 300 MB, total 350 MB, cache 50 MB, coletas juntas 2"])
  })
  it("sem cgroup não grava nada nem lança erro", () => {
    const linhas = []
    const parar = iniciarMedicao("zeev", { ler: () => null, agendar: () => ({ parar() {} }), log: m => linhas.push(m) })
    expect(() => parar()).not.toThrow()
    expect(linhas).toEqual([])
  })
})
