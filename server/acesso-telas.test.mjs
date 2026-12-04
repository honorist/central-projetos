// As telas do menu têm uma fonte só (src/lib/acesso.ts); a lista do servidor precisa ser a mesma (04/12/2026).
import { expect, it } from "vitest"
import { TELAS_MENU } from "../src/lib/acesso.ts"
import { ABAS_CENTRAL } from "./acesso.mjs"

it("o servidor conhece exatamente as telas do menu", () => {
  expect([...ABAS_CENTRAL].sort()).toEqual(TELAS_MENU.map(t => t.id).sort())
})
