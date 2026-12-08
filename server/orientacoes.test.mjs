import { describe, expect, it } from "vitest"
import { centroDoPedido, cpfValido, criarLimite, montarVisitaZeev, normalizarPedidoVisita, opcoesEpiPublicas, origemDoPedido, paginaPublica, validarOrientacao, validarPagina, validarVisita } from "./orientacoes.mjs"
import { atenderAcaoZeevVisita, criarZeevVisita } from "./zeev-visita.mjs"

// CPF de teste montado na hora (um CPF válido escrito no código cairia na varredura de dados pessoais)
const comDigitos = b => { let d = b; for (const n of [9, 10]) { let soma = 0; for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i); const r = (soma * 10) % 11; d += r === 10 ? 0 : r } return d }
const CPF = comDigitos("123456789")
const CPF_FMT = `${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)}-${CPF.slice(9)}`
const HOJE = "2026-12-07"
const base = { empresa: " Empresa  X ", dataInicio: "2026-12-10", horarioEntrada: "08:00", horarioSaida: "17:00", motivo: "Visita técnica", visitantes: [{ nome: "Ana Souza", nascimento: "1990-05-01", documento: CPF_FMT, email: "ana@x.com" }] }

// 08/12/2026: sem dados de quem pede, tipo da EPI escolhido no formulário e pedido suspeito (isca) gravado.
describe("pedido de visita: sem solicitante, tipo da EPI e suspeito", () => {
  const pad = { nomeSolicitante: "F", matricula: "1", aprovador1: "C", tipoEpi: "Padrão" }
  it("não exige nem guarda dados de quem pede (telefone, nome e email do solicitante)", () => {
    const p = normalizarPedidoVisita({ ...base, solicitante: { nome: "X", email: "x@x.com", telefone: "1" } }, { hoje: HOJE })
    expect(p.solicitante).toBeUndefined()
  })
  it("o contato do Zeev são os emails dos visitantes, sem repetir", () => {
    const p = normalizarPedidoVisita({ ...base, visitantes: [base.visitantes[0], { ...base.visitantes[0], nome: "Bia Souza", email: "bia@x.com" }, base.visitantes[0]] }, { hoje: HOJE })
    expect(montarVisitaZeev(p, pad).valores.motivo).toMatch(/Empresa: Empresa X\nContato: ana@x.com, bia@x.com$/)
  })
  it("pedido antigo com solicitante continua valendo e mostra o contato antigo", () => {
    const antigo = { ...normalizarPedidoVisita(base, { hoje: HOJE }), solicitante: { nome: "Ana", email: "ana@x.com", telefone: "51 9999" } }
    expect(validarVisita(antigo)).toBeNull()
    expect(montarVisitaZeev(antigo, pad).valores.motivo).toContain("Contato: Ana, ana@x.com, 51 9999")
  })
  it("validarVisita aceita suspeito e tipoEpi, e recusa tipos errados", () => {
    expect(validarVisita({ ...normalizarPedidoVisita(base, { hoje: HOJE }), suspeito: true, tipoEpi: "A" })).toBeNull()
    expect(validarVisita({ empresa: "x", suspeito: "sim" })).toMatch(/suspeito/)
    expect(validarVisita({ empresa: "x", tipoEpi: 3 })).toMatch(/tipoEpi/)
  })
  it("validarVisita aceita o estado liberado e zeev com liberadoEm; recusa o resto", () => {
    const v = normalizarPedidoVisita(base, { hoje: HOJE })
    expect(validarVisita({ ...v, estado: "liberado", zeev: { preparadoEm: "2026-12-08T10:00:00.000Z", liberadoEm: "2026-12-08T12:00:00.000Z" } })).toBeNull()
    expect(validarVisita({ ...v, estado: "enviado" })).toMatch(/estado/)
    expect(validarVisita({ ...v, zeev: { liberadoEm: 5 } })).toMatch(/zeev/)
    expect(validarVisita({ ...v, zeev: { outro: "x" } })).toMatch(/zeev/)
  })
  it("tipo da EPI: obrigatório e dentro das opções quando há opções; sem opções é ignorado", () => {
    const ops = ["Básica", "Completa"]
    expect(() => normalizarPedidoVisita(base, { hoje: HOJE, opcoesEpi: ops })).toThrow(/tipo da EPI/i)
    expect(() => normalizarPedidoVisita({ ...base, tipoEpi: "Outra" }, { hoje: HOJE, opcoesEpi: ops })).toThrow(/tipo da EPI/i)
    expect(normalizarPedidoVisita({ ...base, tipoEpi: "Completa" }, { hoje: HOJE, opcoesEpi: ops }).tipoEpi).toBe("Completa")
    expect(normalizarPedidoVisita({ ...base, tipoEpi: "Qualquer" }, { hoje: HOJE }).tipoEpi).toBeUndefined()
  })
  it("o Zeev usa o tipo da EPI do pedido; sem ele, o padrão", () => {
    const p = normalizarPedidoVisita({ ...base, tipoEpi: "Completa" }, { hoje: HOJE, opcoesEpi: ["Completa"] })
    expect(montarVisitaZeev(p, pad).valores.tipo_epi).toBe("Completa")
    expect(montarVisitaZeev({ ...p, tipoEpi: undefined }, pad).valores.tipo_epi).toBe("Padrão")
    expect(montarVisitaZeev(p, { ...pad, tipoEpi: "" }).valores.tipo_epi).toBe("Completa")
  })
  it("padrões do Zeev: opcoesEpi é lista de até 20 textos curtos", () => {
    expect(validarOrientacao({ opcoesEpi: ["A", "B"] }, "ori_zeev")).toBeNull()
    expect(validarOrientacao({ opcoesEpi: "A" }, "ori_zeev")).toMatch(/opcoesEpi/)
    expect(validarOrientacao({ opcoesEpi: Array.from({ length: 21 }, () => "A") }, "ori_zeev")).toMatch(/opcoesEpi/)
    expect(validarOrientacao({ opcoesEpi: ["x".repeat(201)] }, "ori_zeev")).toMatch(/opcoesEpi/)
    expect(validarOrientacao({ opcoesEpi: [1] }, "ori_zeev")).toMatch(/opcoesEpi/)
  })
  it("opcoesEpiPublicas devolve só a lista limpa", () => {
    expect(opcoesEpiPublicas({ matricula: "1", opcoesEpi: [" A ", "", "B", "A"] })).toEqual(["A", "B"])
    expect(opcoesEpiPublicas(null)).toEqual([])
  })
})

describe("pedido de visita", () => {
  it("normaliza: espaços, email minúsculo, fim = início, estado novo, sem campos extras", () => {
    const p = normalizarPedidoVisita({ ...base, extra: "x", refeicao: "sim" }, { hoje: HOJE })
    expect(p).toEqual({ empresa: "Empresa X", dataInicio: "2026-12-10", dataFim: "2026-12-10", horarioEntrada: "08:00", horarioSaida: "17:00", refeicao: false, internet: false, motivo: "Visita técnica", visitantes: [{ nome: "Ana Souza", nascimento: "1990-05-01", estrangeiro: false, documento: CPF, email: "ana@x.com" }], estado: "novo" })
  })
  it.each([
    [{ empresa: "" }, "empresa"],
    [{ dataInicio: "2026-12-01" }, "já passou"],
    [{ dataInicio: "2026-02-30" }, "data da visita"],
    [{ dataFim: "2026-12-09" }, "fim"],
    [{ horarioSaida: "07:00" }, "saída"],
    [{ horarioEntrada: "8h" }, "HH:MM"],
    [{ motivo: " " }, "motivo"],
    [{ visitantes: [] }, "pelo menos um"],
    [{ visitantes: [{ nome: "Ana", nascimento: "1990-05-01", email: "a@b.co" }] }, "nome completo"],
    [{ visitantes: [{ nome: "Ana Souza", nascimento: "2030-01-01", email: "a@b.co" }] }, "nascimento"],
    [{ visitantes: [{ ...base.visitantes[0], documento: CPF.slice(0, 10) + ((Number(CPF[10]) + 1) % 10) }] }, "CPF"],
    [{ visitantes: [{ ...base.visitantes[0], documento: "111.111.111-11" }] }, "CPF"],
    [{ visitantes: [{ ...base.visitantes[0], estrangeiro: true, documento: "" }] }, "passaporte"],
    [{ visitantes: Array.from({ length: 21 }, () => base.visitantes[0]) }, "20"],
  ])("recusa %j", (troca, msg) => {
    expect(() => normalizarPedidoVisita({ ...base, ...troca }, { hoje: HOJE })).toThrow(new RegExp(msg, "i"))
  })
  it("monta o Acesso Visitantes do Zeev com os padrões e datas dd/mm/aaaa", () => {
    const p = normalizarPedidoVisita({ ...base, refeicao: true, internet: true, visitantes: [{ ...base.visitantes[0], estrangeiro: true, documento: "ab12345" }, base.visitantes[0]] }, { hoje: HOJE })
    expect(() => montarVisitaZeev(p, { nomeSolicitante: "Fulano", matricula: "123", aprovador1: "Chefe", tipoEpi: "Completa" })).toThrow(/centro de custo/)
    const f = montarVisitaZeev(p, { nomeSolicitante: "Fulano", matricula: "123", aprovador1: "Chefe", tipoEpi: "Completa", centroCusto: "2BR0000000" })
    expect(f.processo).toBe("visitantes")
    expect(f.valores).toMatchObject({ nome_solicitante: "Fulano", matricula: "123", aprovador1: "Chefe", tipo_acesso: "Visitantes", data_inicio: "10/12/2026", data_fim: "10/12/2026", refeicao: "Sim", centro_custo: "2BR0000000", internet: "Internet Visitante", tipo_epi: "Completa" })
    expect(f.valores.aprovador2).toBeUndefined()
    expect(f.valores.motivo).toContain("Empresa: Empresa X")
    expect(f.valores.motivo).toContain("Contato: ana@x.com")
    expect(f.valores.motivo).not.toContain("Telefone")
    expect(f.linhas).toEqual([
      { nome: "Ana Souza", nascimento: "01/05/1990", estrangeiro: "Sim", passaporte: "AB12345", email: "ana@x.com" },
      { nome: "Ana Souza", nascimento: "01/05/1990", estrangeiro: "Não", cpf: CPF_FMT, email: "ana@x.com" },
    ])
    expect(montarVisitaZeev({ ...p, refeicao: false, internet: false }, { nomeSolicitante: "F", matricula: "1", aprovador1: "C", tipoEpi: "E" }).valores).toMatchObject({ refeicao: "Não", internet: "Não" })
  })
  it("centro de custo: só com refeição, alterna na lista e o pedido guarda o que usou", () => {
    const padroes = { centroCusto: "2BR1; 2BR2" }
    expect(centroDoPedido({ refeicao: false }, padroes)).toBeUndefined()
    expect(centroDoPedido({ refeicao: true }, padroes)).toBe("2BR1")
    expect(centroDoPedido({ refeicao: true }, { ...padroes, ultimoCentroCusto: "2BR1" })).toBe("2BR2")
    expect(centroDoPedido({ refeicao: true }, { ...padroes, ultimoCentroCusto: "2BR2" })).toBe("2BR1")
    expect(centroDoPedido({ refeicao: true, centroCusto: "2BR2" }, { ...padroes, ultimoCentroCusto: "2BR2" })).toBe("2BR2")
    expect(centroDoPedido({ refeicao: true }, {})).toBe("")
  })
  it("CPF: confere os dígitos e devolve só os números", () => {
    expect(cpfValido(CPF_FMT)).toBe(CPF)
    expect(cpfValido(CPF.slice(0, 10) + ((Number(CPF[10]) + 1) % 10))).toBe("")
    expect(cpfValido("000.000.000-00")).toBe("")
    expect(cpfValido("123")).toBe("")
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
