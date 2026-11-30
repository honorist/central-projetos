import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"
import { CAMINHO_PADRAO, lerConfig } from "../server/config.mjs"

// o cálculo do Status Engenharia é do MCP do GreenDocs (mcps.greendocs da config/central.json deste PC),
// fora do repositório: sem ele, os testes do cálculo são pulados
function arquivoMotor() {
  try {
    const arq = path.join(lerConfig(CAMINHO_PADRAO).mcps.greendocs, "status_engenharia.mjs")
    return fs.existsSync(arq) ? arq : null
  } catch { return null }
}
const ARQ_MOTOR = arquivoMotor()
const { etapaMultipla, mesmasEtapas, montarDados, precisaReler } = ARQ_MOTOR ? await import(pathToFileURL(ARQ_MOTOR).href) : {}
const comMotor = describe.runIf(!!ARQ_MOTOR)
import { limitador } from "./greendocs-status.mjs"

describe("limitador das páginas da varredura", () => {
  it("não deixa mais de n chamadas no ar e devolve resultados e erros de cada uma", async () => {
    const limite = limitador(2)
    let ativos = 0, pico = 0
    const tarefa = (v, falha) => limite(async () => {
      pico = Math.max(pico, ++ativos)
      await new Promise(r => setTimeout(r, 5))
      ativos--
      if (falha) throw new Error(`falhou ${v}`)
      return v
    })
    const res = await Promise.allSettled([1, 2, 3, 4, 5].map(v => tarefa(v, v === 3)))
    expect(pico).toBe(2)
    expect(res.map(r => r.status === "fulfilled" ? r.value : r.reason.message)).toEqual([1, 2, "falhou 3", 4, 5])
  })
})

comMotor("cache do status (etapa Múltipla)", () => {
  it("relê quando há etapa Múltipla aberta ou mais de uma etapa aberta", () => {
    expect(etapaMultipla([{ a: "[DE] Para Comentários - Desenhos (Múltipla)", e: null }])).toBe(true)
    expect(etapaMultipla([{ a: "Aprovação", e: null }, { a: "Comentários", e: null }])).toBe(true)
    expect(etapaMultipla([{ a: "Aprovação Preliminar", e: null }, { a: "Emissão", e: "2026-10-01" }])).toBe(false)
  })
})

comMotor("montarDados", () => {
  const pessoa = (nome, { co = [], ab = [], nomesGd = [nome] } = {}) => ({ nome, cargo: "", nomesGd, ab, co, abDocs: new Set(ab.map(r => r.docId)), coDocs: new Set(co.map(r => r.docId)) })
  const pend = (docId, dias) => ({ docId, item: `I-${docId}`, rev: "0", titulo: "T", projeto: "P", etapa: "Comentários", desde: "2026-10-01", dias, quem: ["X"] })
  const conc = docId => ({ docId, item: `C-${docId}`, rev: "0", titulo: "T", projeto: "P", etapa: "Aprovação", acao: "Aprovar", fim: "2026-10-20T10:00:00", etapaAtual: "Aprovado" })

  it("todos aparecem: com pendência, zerado com entregas e sem movimento", () => {
    const tiago = pessoa("Tiago Ramos", { ab: [pend(1, 15), pend(2, 3)], co: [conc(9)] })
    const edgar = pessoa("Edgar Moreira", { co: [conc(10), conc(11)] })
    const renato = pessoa("Renato Quintela", { nomesGd: [] })
    const linhas = [{ nome: "Tiago Ramos", membros: [tiago], ab: tiago.ab, itens: 2, concl: 1, grupo: false, faixas: [1, 1, 0, 0, 0], antigo: 15, onde: "Comentários · P" }]
    const d = montarDados({ linhas, semPend: [renato, edgar], equipe: [tiago, edgar, renato], dias: 7, periodo: "15/10 a 22/10", agora: Date.parse("2026-10-22T12:00:00Z"), totalItens: 10 })
    expect(d.pessoas.map(p => [p.nome, p.situacao])).toEqual([
      ["Tiago Ramos", "pendente"], ["Edgar Moreira", "zerado"], ["Renato Quintela", "sem movimento"],
    ])
    expect(d.pessoasTotal).toBe(3)
    expect(d.pessoasZeradas).toBe(1)
    expect(d.pessoas[0].itensPendentes[0]).toMatchObject({ item: "I-1", dias: 15 })
    expect(d.pessoas[1]).toMatchObject({ concluidos: 2, pendentes: 0 })
    expect(d.pessoas[2].encontradoNoGreenDocs).toBe(false)
  })
})

comMotor("status: reler só o que a listagem mostra que mudou", () => {
  const agora = Date.parse("2026-11-06T12:00:00Z"), desde = agora - 7 * 864e5
  const ins = [{ a: "Revisão", s: "2026-10-01", e: null, ac: "", r: ["Ana"], x: [] }]
  const c = { t: agora - 10 * 864e5, w: agora - 120 * 864e5, inst: 7, resp: "Ana", ins }
  const item = { ID_BPMInstanciaAtual: 7, Responsavel: "Ana", NomeAtividade: "Revisão" }
  it("parado e com o mesmo responsável: usa o guardado, mesmo com 10 dias (antes relia após 7)", () => {
    expect(precisaReler(c, item, { agora, desde })).toBe(false)
  })
  it("relê quando andou, trocou o responsável, sem guardado ou Múltipla lida há mais de 1 h", () => {
    expect(precisaReler(c, { ...item, ID_BPMInstanciaAtual: 8 }, { agora, desde })).toBe(true)
    expect(precisaReler(c, { ...item, Responsavel: "Bruno" }, { agora, desde })).toBe(true)
    expect(precisaReler(undefined, item, { agora, desde })).toBe(true)
    const mult = { ...c, ins: [{ ...ins[0], a: "Para Comentários (Múltipla)" }] }
    expect(precisaReler(mult, item, { agora, desde })).toBe(true)
    expect(precisaReler({ ...mult, t: agora - 10 * 60e3 }, item, { agora, desde })).toBe(false)
    expect(precisaReler({ ...mult, t: agora - 10 * 60e3 }, { ...item, ID_BPMInstanciaAtual: 9 }, { agora, desde })).toBe(true) // andou: relê já
  })
  it("entrada antiga sem instância: compara pela etapa aberta", () => {
    const velho = { ...c, inst: undefined, resp: undefined }
    expect(precisaReler(velho, item, { agora, desde })).toBe(false)
    expect(precisaReler(velho, { ...item, NomeAtividade: "Aprovação" }, { agora, desde })).toBe(true)
  })
  it("conferência: compara abertas e concluídas no período; fechada antiga não conta", () => {
    const antiga = { a: "Criação", s: "2026-01-01", e: "2026-01-02", ac: "Enviar", r: ["Ana"], x: [] }
    expect(mesmasEtapas([...ins, antiga], ins, desde)).toBe(true)
    expect(mesmasEtapas(ins, [{ ...ins[0], r: ["Bruno"] }], desde)).toBe(false)
    expect(mesmasEtapas(ins, [...ins, { a: "Aprovação", s: "2026-11-05", e: "2026-11-06T10:00:00Z", ac: "Aprovar", r: ["Ana"], x: ["Ana"] }], desde)).toBe(false)
  })
})
