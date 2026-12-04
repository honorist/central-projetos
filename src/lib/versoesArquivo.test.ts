// O versoes.json de verdade: este teste faz o npm test falhar quando a versão sobe sem nota (04/12/2026).
import { expect, it } from "vitest"
import pacote from "../../package.json"
import notas from "../../versoes.json"
import { validarNotas } from "./notasVersao"

it("a versão do package.json tem nota em versoes.json e o arquivo está certo", () => {
  expect(validarNotas(notas, pacote.version)).toEqual([])
})
