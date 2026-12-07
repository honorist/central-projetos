import { describe, expect, it } from "vitest"
import { criarLimite, montarVisitaZeev, normalizarPedidoVisita, origemDoPedido, paginaPublica, validarOrientacao, validarPagina } from "./orientacoes.mjs"
import { atenderAcaoZeevVisita, criarZeevVisita } from "./zeev-visita.mjs"

const HOJE = "2026-12-07"
const base = { empresa: " Empresa  X ", solicitante: { nome: "Ana", email: "ANA@X.COM" }, dataInicio: "2026-12-10", horarioEntrada: "08:00", horarioSaida: "17:00", motivo: "Visita técnica", visitantes: [{ nome: "Ana Souza", nascimento: "1990-05-01", email: "ana@x.com" }] }

describe("pedido de visita", () => {
  it("normaliza: espaços, email minúsculo, fim = início, estado novo, sem campos extras", () => {
    const p = normalizarPedidoVisita({ ...base, extra: "x", refeicao: "sim" }, { hoje: HOJE })
    expect(p).toEqual({ empresa: "Empresa X", solicitante: { nome: "Ana", email: "ana@x.com", telefone: "" }, dataInicio: "2026-12-10", dataFim: "2026-12-10", horarioEntrada: "08:00", horarioSaida: "17:00", refeicao: false, motivo: "Visita técnica", visitantes: [{ nome: "Ana Souza", nascimento: "1990-05-01", estrangeiro: false, email: "ana@x.com" }], estado: "novo" })
  })
  it.each([
    [{ empresa: "" }, "empresa"],
    [{ solicitante: { nome: "Ana", email: "x" } }, "email válido"],
    [{ dataInicio: "2026-12-01" }, "já passou"],
    [{ dataInicio: "2026-02-30" }, "data da visita"],
    [{ dataFim: "2026-12-09" }, "fim"],
    [{ horarioSaida: "07:00" }, "saída"],
    [{ horarioEntrada: "8h" }, "HH:MM"],
    [{ motivo: " " }, "motivo"],
    [{ visitantes: [] }, "pelo menos um"],
    [{ visitantes: [{ nome: "Ana", nascimento: "1990-05-01", email: "a@b.co" }] }, "nome completo"],
    [{ visitantes: [{ nome: "Ana Souza", nascimento: "2030-01-01", email: "a@b.co" }] }, "nascimento"],
    [{ visitantes: Array.from({ length: 21 }, () => base.visitantes[0]) }, "20"],
  ])("recusa %j", (troca, msg) => {
    expect(() => normalizarPedidoVisita({ ...base, ...troca }, { hoje: HOJE })).toThrow(new RegExp(msg, "i"))
  })
  it("monta o Acesso Visitantes do Zeev com os padrões e datas dd/mm/aaaa", () => {
    const p = normalizarPedidoVisita({ ...base, refeicao: true, solicitante: { nome: "Ana", email: "ana@x.com", telefone: "51 9999" }, visitantes: [{ ...base.visitantes[0], estrangeiro: true }] }, { hoje: HOJE })
    const f = montarVisitaZeev(p, { nomeSolicitante: "Fulano", matricula: "123", aprovador1: "Chefe", tipoEpi: "Completa" })
    expect(f.processo).toBe("visitantes")
    expect(f.valores).toMatchObject({ nome_solicitante: "Fulano", matricula: "123", aprovador1: "Chefe", tipo_acesso: "Visitantes", data_inicio: "10/12/2026", data_fim: "10/12/2026", refeicao: "Sim", tipo_epi: "Completa" })
    expect(f.valores.aprovador2).toBeUndefined()
    expect(f.valores.motivo).toContain("Empresa: Empresa X")
    expect(f.valores.motivo).toContain("51 9999")
    expect(f.linhas).toEqual([{ nome: "Ana Souza", nascimento: "01/05/1990", estrangeiro: "Sim", email: "ana@x.com" }])
  })
  it("sem matrícula ou aprovador nos padrões: pede para preencher", () => {
    const p = normalizarPedidoVisita(base, { hoje: HOJE })
    expect(() => montarVisitaZeev(p, { nomeSolicitante: "F", aprovador1: "C", tipoEpi: "E" })).toThrow(/matrícula/)
    expect(() => montarVisitaZeev(p, null)).toThrow(/padrões do Zeev/)
  })
})

describe("página de orientação", () => {
  it("aceita o formato e recusa campo desconhecido, cor fora da lista e mapa sem https", () => {
    expect(validarPagina({ titulo: "T", etapas: [{ titulo: "E", prazo: "já" }], secoes: [{ titulo: "S", cor: "verde", contatos: [{ nome: "A" }] }], anexos: [{ nome: "a.pdf" }], endereco: { texto: "Rua", mapa: "https://x" }, capa: null })).toBeNull()
    expect(validarPagina({ outra: 1 })).toMatch(/desconhecido/)
    expect(validarPagina({ secoes: [{ titulo: "S", cor: "rosa" }] })).toMatch(/cor/)
    expect(validarPagina({ etapas: [{ titulo: " " }] })).toMatch(/título/)
    expect(validarPagina({ endereco: { mapa: "javascript:alert(1)" } })).toMatch(/https/)
    expect(validarPagina({ secoes: [{ titulo: "S", contatos: [{ cargo: "x" }] }] })).toMatch(/desconhecido/)
  })
  it("o id decide o formato e só existem crachá, visita e padrões do Zeev", () => {
    expect(validarOrientacao({ matricula: "1" }, "ori_zeev")).toBeNull()
    expect(validarOrientacao({ matricula: "1" }, "ori_cracha")).toMatch(/desconhecido/)
    expect(validarOrientacao({ titulo: "x" }, "ori_outra")).toMatch(/crachá e de visita/)
    expect(validarOrientacao({ id: "ori_cracha", criadoEm: "x", atualizadoEm: "y", titulo: "x" }, "ori_cracha")).toBeNull()
  })
  it("a versão pública só leva o conteúdo", () => {
    expect(paginaPublica({ id: "ori_cracha", criadoEm: "a", atualizadoEm: "b", titulo: "T", segredo: 1 })).toEqual({ titulo: "T", subtitulo: undefined, aviso: undefined, capa: undefined, logo: undefined, etapas: [], secoes: [], anexos: [], endereco: undefined, contato: undefined, formularioVisita: false, atualizadoEm: "b" })
  })
})

describe("limite do formulário", () => {
  it("por origem e no total, numa janela que anda", () => {
    let t = 0
    const l = criarLimite({ porOrigem: 2, total: 3, janelaMs: 100, agora: () => t })
    expect([l.tentar("a"), l.tentar("a"), l.tentar("a")]).toEqual([true, true, false])
    expect([l.tentar("b"), l.tentar("c")]).toEqual([true, false])
    t = 150
    expect(l.tentar("a")).toBe(true)
  })
  it("IP: X-Forwarded-For só atrás do proxy", () => {
    const req = { headers: { "x-forwarded-for": "1.2.3.4, 10.0.0.1" }, socket: { remoteAddress: "127.0.0.1" } }
    expect(origemDoPedido(req, { atrasDeProxy: true })).toBe("1.2.3.4")
    expect(origemDoPedido(req, { atrasDeProxy: false })).toBe("127.0.0.1")
  })
})

describe("Zeev do pedido de visita", () => {
  const form = { processo: "visitantes", valores: { a: "1" }, linhas: [] }
  it("validar e preencher chamam o MCP; preencher repetido em 2 min é recusado", async () => {
    const chamadas = []
    const mcp = async () => ({ prepararOuPreencher: async x => { chamadas.push(x.confirmado); return x.confirmado ? { etapa: "preenchido", ok: true } : { ok: true, resumo: [] } } })
    const z = criarZeevVisita({ importarMcp: mcp, agora: () => 0 })
    expect((await z.validar(form)).ok).toBe(true)
    expect((await z.preencher(form)).ok).toBe(true)
    await expect(z.preencher(form)).rejects.toThrow(/acabou de ser aberto/)
    expect(chamadas).toEqual([false, true])
    await expect(z.validar({ ...form, processo: "rc-capex" })).rejects.toThrow(/Acesso Visitantes/)
  })
  it("o PC só atende as duas ações do pedido de visita", async () => {
    const atender = atenderAcaoZeevVisita({ zeevVisita: { validar: async () => "v", preencher: async () => "p" } })
    expect(await atender("zeev:visita-validar", { form })).toBe("v")
    expect(await atender("zeev:visita-preencher", { form })).toBe("p")
    await expect(atender("zeev:preencher", {})).rejects.toThrow(/desconhecida/)
  })
})
