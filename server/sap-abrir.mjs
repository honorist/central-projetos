// Abrir o SAP Logon no PC pelo menu "Link rápido" do topo (07/12/2026). Só no PC com Windows: a nuvem não
// tem SAP GUI. Só abre a janela do SAP Logon; não loga nem roda transação (isso é da coleta, sap-motor.mjs).

import { spawn } from "node:child_process"

/**
 * Abre o SAP Logon e devolve { status, ok } ou { status, erro } para a rota responder.
 * achar: devolve o caminho do saplogon.exe ("" se o SAP GUI não está instalado); lancar: o spawn (injetado nos testes).
 */
export async function abrirSap({ nuvem = false, achar, lancar = spawn } = {}) {
  if (nuvem) return { status: 409, erro: "O SAP só abre na Central do PC do trabalho" }
  // o sap-motor lê a configuração dos MCPs ao ser carregado: só entra quando alguém pede para abrir o SAP
  achar ??= (await import("../scripts/sap-motor.mjs")).acharSapLogon
  const exe = achar()
  if (!exe) return { status: 404, erro: "O SAP GUI não está instalado neste PC" }
  try {
    lancar(exe, [], { detached: true, stdio: "ignore" }).on("error", () => {}).unref()
  } catch (e) {
    return { status: 500, erro: `Não deu para abrir o SAP: ${e.message}` }
  }
  return { status: 200, ok: true }
}
