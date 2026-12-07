// Abre o SAP e deixa logado (menu Link rápido, 07/12/2026): sobe o SAP Logon se preciso e faz o login com a
// senha do cofre (SAP_USER/SAP_PASSWORD no ambiente). Se já houver sessão logada, não faz nada. Não fecha nada
// no fim (é o contrário da coleta): a janela fica para o usuário. Imprime uma linha JSON com o resultado.
//
// Uso: node scripts/sap-logar.mjs

import { garantirLogado } from "./sap-motor.mjs"

try {
  const r = await garantirLogado()
  console.log(JSON.stringify({ ok: true, jaEstava: !r.abertoAqui, sessoes: r.sessoes.filter(s => s.usuario).length }))
  process.exit(0)
} catch (e) {
  console.log(JSON.stringify({ ok: false, erro: String(e.message ?? e).slice(0, 200) }))
  process.exit(1)
}
