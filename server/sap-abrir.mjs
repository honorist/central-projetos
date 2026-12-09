// Abrir o SAP no PC pelo menu "Link rápido" do topo (07/12/2026). Só no PC com Windows: a nuvem não tem SAP GUI
// e pede ao PC pela ponte (ação "sap:abrir"). Abre e deixa logado (senha do cofre): sobe o SAP Logon se preciso
// e faz o login só se não houver sessão logada. Nada é fechado depois.

import { execFile } from "node:child_process"
import path from "node:path"
import { marcarSapDoUsuario } from "../scripts/sap-usuario.mjs"

const SCRIPT = path.join(import.meta.dirname, "..", "scripts", "sap-logar.mjs")
export const ESPERA_SAP_MS = 150000
export const PC_NAO_ABRIU_SAP = "O PC do trabalho não respondeu a tempo: confira se o SAP abriu lá"

/** Roda o sap-logar.mjs num processo à parte (o motor do SAP não fica no servidor). Devolve a linha JSON dele. */
export function logarPorProcesso(env, { rodar = execFile } = {}) {
  return new Promise(ok => {
    rodar(process.execPath, [SCRIPT], { env, windowsHide: true, timeout: ESPERA_SAP_MS - 10000 }, (err, out) => {
      const linha = String(out ?? "").trim().split(/\r?\n/).reverse().find(l => l.startsWith("{"))
      try { return ok(JSON.parse(linha)) } catch { /* sem JSON */ }
      ok({ ok: false, erro: err?.killed ? "o SAP demorou demais para abrir" : String(err?.message ?? "o login no SAP falhou").slice(0, 200) })
    })
  })
}

/**
 * Abre o SAP e deixa logado; devolve { status, ok, jaEstava } ou { status, erro } para a rota responder.
 * nuvem: pede ao PC pela ponte. achar: caminho do saplogon.exe ("" sem SAP GUI). logar: faz o login (injetado nos testes).
 */
export async function abrirSap({ nuvem = false, ponte = null, achar, logar, ambiente = async () => ({}), espera = ESPERA_SAP_MS } = {}) {
  if (nuvem) {
    if (!ponte?.temChave()) return { status: 409, erro: "A ponte com o PC não está configurada: o SAP só abre no PC do trabalho" }
    const { id } = ponte.pedirAcao("sap:abrir", {})
    const r = await ponte.aguardar(id, espera)
    if (!r) return { status: 504, erro: PC_NAO_ABRIU_SAP }
    if (r.situacao !== "ok") return { status: 502, erro: r.erro || "não deu para abrir o SAP no PC" }
    return { status: 200, ok: true, jaEstava: !!r.resultado?.jaEstava }
  }
  // o sap-motor lê a configuração dos MCPs ao ser carregado: só entra quando alguém pede para abrir o SAP
  achar ??= (await import("../scripts/sap-motor.mjs")).acharSapLogon
  if (!achar()) return { status: 404, erro: "O SAP GUI não está instalado neste PC" }
  logar ??= async () => logarPorProcesso({ ...process.env, ...(await ambiente().catch(() => ({}))) })
  const r = await logar()
  if (!r?.ok) return { status: 502, erro: `Não deu para abrir o SAP logado: ${r?.erro ?? "falhou"}` }
  return { status: 200, ok: true, jaEstava: !!r.jaEstava }
}

/** Lado do PC: a ação "sap:abrir" que a nuvem pede. */
export function atenderAcaoSap({ abrir, marcar = marcarSapDoUsuario }) {
  return async tarefa => {
    if (tarefa !== "sap:abrir") throw new Error(`ação desconhecida: ${tarefa}`)
    marcar() // a coleta que estiver rodando não fecha este SAP no fim
    const r = await abrir()
    if (!r.ok) throw new Error(r.erro)
    return { jaEstava: r.jaEstava }
  }
}
