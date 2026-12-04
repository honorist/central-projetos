import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { expect, it } from "vitest"
import { conferir } from "./conferir-versao.mjs"

const nota = versao => ({ versao, data: "2026-12-04", titulo: "T", itens: ["Item"] })
function pastaCrua(versao, textoNotas) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "conferir-versao-"))
  fs.writeFileSync(path.join(raiz, "package.json"), JSON.stringify({ version: versao }))
  if (textoNotas != null) fs.writeFileSync(path.join(raiz, "versoes.json"), textoNotas)
  return raiz
}
const pasta = (versao, notas) => pastaCrua(versao, JSON.stringify(notas))
const pastaSemNotas = versao => pastaCrua(versao, null)

it("passa com versão e nota iguais", () => expect(conferir({ raiz: pasta("1.9.0", [nota("1.9.0")]), arquivosMudados: [] })).toEqual([]))
it("falha com versão sem nota", () => expect(conferir({ raiz: pasta("1.10.0", [nota("1.9.0")]), arquivosMudados: [] })[0]).toContain("1.10.0"))
it("falha com JSON quebrado, citando o arquivo", () => expect(conferir({ raiz: pastaCrua("1.9.0", "[{"), arquivosMudados: [] })).toEqual(["versoes.json não é um JSON válido."]))
it("falha com versoes.json ausente", () => expect(conferir({ raiz: pastaSemNotas("1.9.0"), arquivosMudados: [] })).toEqual(["Falta o arquivo versoes.json."]))
it("falha com código mudado sem nota", () => expect(conferir({ raiz: pasta("1.9.0", [nota("1.9.0")]), arquivosMudados: ["src/App.tsx"] }))
  .toEqual(["Há código alterado sem nota: suba a versão no package.json e escreva a nota em versoes.json."]))
it("commit só de teste e docs não exige nota", () => expect(conferir({ raiz: pasta("1.9.0", [nota("1.9.0")]), arquivosMudados: ["src/a.test.ts", "docs/x.md"] })).toEqual([]))
it("sem git, pula a conferência de arquivos", () => expect(conferir({ raiz: pasta("1.9.0", [nota("1.9.0")]), arquivosMudados: null })).toEqual([]))
it("aceita versoes.json gravado com BOM", () => expect(conferir({ raiz: pastaCrua("1.9.0", "﻿" + JSON.stringify([nota("1.9.0")])), arquivosMudados: [] })).toEqual([]))
