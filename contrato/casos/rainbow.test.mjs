// Casos do grupo rainbow: contratos avulsos e excluídos da verificação, consultas únicas, e a lista de nomes do Status
// Engenharia (equipe-status, usada pela tela Terceiros).
//
// A pasta do MCP do Rainbow é isolada pelo lançador (não existe) e não há credencial no cofre: nenhuma rota fala com o Rainbow.
// POST /api/rainbow-consulta é a única que dispara coletor: o caso feliz cria o pedido, o servidor sobe um processo filho
// (node scripts/rainbow-coletar.mjs, depois o gravador do snapshot de erro) que falha na hora por não achar o MCP, e o teste
// espera por sondagem o estado final "erro". Sem Playwright, sem rede. Texto do erro do runtime nunca vai para a referência.
import fs from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, comMensagemGenerica, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 60000 })
const G = "rainbow"
const PULAR = pularGrupo(G)
let central
let leitor

const dormir = ms => new Promise(ok => setTimeout(ok, ms))
/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

function plantar(arquivoRelativo, conteudo) {
  const alvo = path.join(central.dados, ...arquivoRelativo.split("/"))
  fs.mkdirSync(path.dirname(alvo), { recursive: true })
  fs.writeFileSync(alvo, typeof conteudo === "string" ? conteudo : JSON.stringify(conteudo, null, 2) + "\n", "utf8")
}

beforeAll(async () => {
  if (PULAR) return
  central = await subir()
  const r = await central.master("POST", "/api/acesso/usuarios", { email: "leitor@teste.com", nome: "Leitor", senha: "senha-do-leitor-1", papel: "leitor" })
  expect(r.status).toBe(201)
  const e = await entrarComo(central, "leitor@teste.com", "senha-do-leitor-1")
  expect((await e.pedir("POST", "/api/acesso/minha-senha", { atual: "senha-do-leitor-1", nova: "senha-do-leitor-2" })).status).toBe(200)
  leitor = (await entrarComo(central, "leitor@teste.com", "senha-do-leitor-2")).pedir
}, 60000)
afterAll(async () => { await central?.descer() })

// A mesma lista (contratos de verificação) vale para avulsos e excluídos: só muda o arquivo.
const LISTA_ENVIADA = [
  { contrato: "4600000001", valor: 1500.5, fornecedor: "  Fornecedor Exemplo  " },
  { contrato: "4600000001", fornecedor: "Repetido" },
  { contrato: "46-00-000002", fornecedorCodigo: "10-20" },
  { contrato: "" },
  { contrato: "abc" },
  { contrato: "4600000003", valor: -5 },
  null,
]

for (const [recurso, rotaGet, rotaPut] of [
  ["rainbow-avulsos", { rota: "GET /api/rainbow-avulsos" }, { rota: "PUT /api/rainbow-avulsos" }],
  ["rainbow-excluidos", { rota: "GET /api/rainbow-excluidos" }, { rota: "PUT /api/rainbow-excluidos" }],
]) {
  describe.skipIf(PULAR)(recurso, () => {
    it(`GET e PUT /api/${recurso}`, async () => {
      const url = `/api/${recurso}`
      await caso(G, rotaGet, "master, sem arquivo", await central.master("GET", url))
      await caso(G, rotaGet, "leitor", await leitor("GET", url))
      await caso(G, rotaGet, "anonimo", await central.anonimo("GET", url))

      await caso(G, rotaPut, "corpo que nao e lista", await central.master("PUT", url, { lista: [] }))
      await caso(G, rotaPut, "corpo que nao e JSON", await comMensagemGenerica(await central.master("PUT", url, "{ isto nao e json")))
      await caso(G, rotaPut, "leitor", await leitor("PUT", url, []))
      await caso(G, rotaPut, "anonimo", await central.anonimo("PUT", url, []))
      // grava: só dígitos no contrato, sem repetido, sem vazio, valor só se positivo, textos aparados
      await caso(G, rotaPut, "master grava e normaliza", await central.master("PUT", url, LISTA_ENVIADA))
      // o GET confirma o que ficou gravado
      await caso(G, rotaGet, "master, depois de gravar", await central.master("GET", url))
      // lista vazia limpa
      await caso(G, rotaPut, "master limpa a lista", await central.master("PUT", url, []))
      await caso(G, rotaGet, "master, depois de limpar", await central.master("GET", url))
    })
  })
}

describe.skipIf(PULAR)("equipe-status", () => {
  it("GET e PUT /api/equipe-status", async () => {
    const lerRota = { rota: "GET /api/equipe-status" }
    const gravarRota = { rota: "PUT /api/equipe-status" }
    await caso(G, lerRota, "master, sem arquivo", await central.master("GET", "/api/equipe-status"))
    await caso(G, lerRota, "leitor", await leitor("GET", "/api/equipe-status"))
    await caso(G, lerRota, "anonimo", await central.anonimo("GET", "/api/equipe-status"))

    await caso(G, gravarRota, "corpo que nao e lista", await central.master("PUT", "/api/equipe-status", { nome: "Ana Exemplo" }))
    await caso(G, gravarRota, "leitor", await leitor("PUT", "/api/equipe-status", []))
    await caso(G, gravarRota, "anonimo", await central.anonimo("PUT", "/api/equipe-status", []))
    // nomes do GreenDocs aceitos em lista ou em texto separado por ; ou quebra de linha; repetido (sem diferença de caixa) e vazio saem
    await caso(G, gravarRota, "master grava e normaliza", await central.master("PUT", "/api/equipe-status", [
      { nome: "  Ana Exemplo ", cargo: "Engenheira", nomesGreenDocs: "Ana E; A. Exemplo\nAna Maria Exemplo" },
      { nome: "ana exemplo", cargo: "Repetida" },
      { nome: "Bruno Exemplo", cargo: "Projetista", nomesGreenDocs: ["Bruno E", "  ", "B. Exemplo"] },
      { nome: "" },
      { cargo: "Sem nome" },
      { nome: "Caio Exemplo" },
    ]))
    await caso(G, lerRota, "master, depois de gravar", await central.master("GET", "/api/equipe-status"))
    await caso(G, gravarRota, "master limpa a lista", await central.master("PUT", "/api/equipe-status", []))
    await caso(G, lerRota, "master, depois de limpar", await central.master("GET", "/api/equipe-status"))
  })
})

describe.skipIf(PULAR)("consultas", () => {
  it("GET e DELETE em /api/rainbow-consultas", async () => {
    const lerRota = { rota: "GET /api/rainbow-consultas" }
    const apagarRota = { rota: "DELETE /api/rainbow-consultas/:id" }
    await caso(G, lerRota, "master, sem arquivo", await central.master("GET", "/api/rainbow-consultas"))
    await caso(G, lerRota, "anonimo", await central.anonimo("GET", "/api/rainbow-consultas"))
    // arquivo estragado: lista vazia, sem erro
    plantar("rainbow-consultas.json", "{ nao e json")
    await caso(G, lerRota, "arquivo estragado", await central.master("GET", "/api/rainbow-consultas"))
    // o CPF nunca é gravado: a busca fica mascarada no rótulo (aqui só o formato)
    plantar("rainbow-consultas.json", [
      { id: "consulta-a", tipo: "contrato", busca: "Contrato 4600000001", feitaEm: "2026-12-01T10:00:00.000Z", contratos: [] },
      { id: "consulta-b", tipo: "pessoa", busca: "CPF ***.***.***-00", feitaEm: "2026-12-02T10:00:00.000Z", pessoas: [], alertas: ["ninguém encontrado no Rainbow com essa busca"] },
      { id: "consulta-c", tipo: "pessoa", busca: "Pessoa Exemplo", feitaEm: "2026-12-03T10:00:00.000Z", pessoas: [] },
    ])
    await caso(G, lerRota, "master, com tres consultas", await central.master("GET", "/api/rainbow-consultas"))
    await caso(G, lerRota, "leitor", await leitor("GET", "/api/rainbow-consultas"))

    await caso(G, apagarRota, "leitor", await leitor("DELETE", "/api/rainbow-consultas/consulta-a"))
    await caso(G, apagarRota, "anonimo", await central.anonimo("DELETE", "/api/rainbow-consultas/consulta-a"))
    await caso(G, apagarRota, "master apaga uma", await central.master("DELETE", "/api/rainbow-consultas/consulta-b"))
    await caso(G, lerRota, "master, depois de apagar", await central.master("GET", "/api/rainbow-consultas"))
    await caso(G, apagarRota, "id que nao existe", await central.master("DELETE", "/api/rainbow-consultas/nao-existe"))
    await caso(G, apagarRota, "master apaga as outras", await central.master("DELETE", "/api/rainbow-consultas/consulta-c"))
    await caso(G, apagarRota, "master apaga a ultima", await central.master("DELETE", "/api/rainbow-consultas/consulta-a"))
    await caso(G, lerRota, "master, lista vazia", await central.master("GET", "/api/rainbow-consultas"))
  })

  it("POST /api/rainbow-consulta", async () => {
    const rota = { rota: "POST /api/rainbow-consulta" }
    // validação: nada sobe antes de o pedido passar
    await caso(G, rota, "sem tipo", await central.master("POST", "/api/rainbow-consulta", {}))
    await caso(G, rota, "tipo desconhecido", await central.master("POST", "/api/rainbow-consulta", { tipo: "empresa", valor: "Empresa Exemplo" }))
    await caso(G, rota, "contrato curto", await central.master("POST", "/api/rainbow-consulta", { tipo: "contrato", valor: "12345" }))
    await caso(G, rota, "contrato longo", await central.master("POST", "/api/rainbow-consulta", { tipo: "contrato", valor: "1234567890123" }))
    await caso(G, rota, "pessoa com numero no nome", await central.master("POST", "/api/rainbow-consulta", { tipo: "pessoa", valor: "Pessoa 12" }))
    await caso(G, rota, "pessoa com poucas letras", await central.master("POST", "/api/rainbow-consulta", { tipo: "pessoa", valor: "Ab" }))
    await caso(G, rota, "pessoa com nome longo demais", await central.master("POST", "/api/rainbow-consulta", { tipo: "pessoa", valor: "Pessoa ".repeat(20) }))
    await caso(G, rota, "corpo que nao e JSON vale como vazio", await central.master("POST", "/api/rainbow-consulta", "{ isto nao e json"))
    await caso(G, rota, "leitor", await leitor("POST", "/api/rainbow-consulta", { tipo: "pessoa", valor: "Pessoa Exemplo" }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/rainbow-consulta", { tipo: "pessoa", valor: "Pessoa Exemplo" }))

    // pedido válido: 202, e o coletor (processo filho) falha na hora porque a pasta do MCP não existe
    const r = await central.master("POST", "/api/rainbow-consulta", { tipo: "pessoa", valor: "Pessoa Exemplo" })
    const lida = await ler(r)
    expect(lida.status).toBe(202)
    const id = lida.corpo.id
    await caso(G, rota, "pessoa valida, pedido aceito", como(lida.status, {
      idDe12Hex: /^[a-f0-9]{12}$/.test(id),
      tarefaEhDaConsulta: lida.corpo.tarefa === `rainbow-consulta:${id}`,
      rotulo: lida.corpo.rotulo,
      trava: lida.corpo.trava,
      estadoInicial: ["rodando", "fila"].includes(lida.corpo.estado),
      chaves: Object.keys(lida.corpo).sort(),
    }))
    // espera por sondagem o fim da tarefa (a consulta aparece em /api/atualizar com a chave "rainbow-consulta:<id>")
    let final
    for (let i = 0; i < 300 && !final; i++) {
      const e = (await ler(await central.master("GET", "/api/atualizar"))).corpo?.[lida.corpo.tarefa]
      if (e && e.estado !== "rodando" && e.estado !== "fila") final = e
      else await dormir(100)
    }
    expect(final, "a consulta não terminou").toBeTruthy()
    // log e alerta trazem o texto do runtime (módulo não encontrado): só se há alerta em texto
    await caso(G, rota, "coletor sem o MCP do Rainbow", como(200, {
      estado: final.estado,
      rotulo: final.rotulo,
      trava: final.trava,
      temAlerta: Array.isArray(final.alertas) && final.alertas.length > 0 && typeof final.alertas[0] === "string" && final.alertas[0].length > 0,
    }))
    // nada foi gravado como resultado de consulta
    await caso(G, { rota: "GET /api/rainbow-consultas" }, "depois do coletor que falhou", await central.master("GET", "/api/rainbow-consultas"))
  })
})
