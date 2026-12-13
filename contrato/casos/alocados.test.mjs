// Casos do grupo alocados: leitura e escrita no portal da contratada (Firestore). O servidor de teste não tem a seção
// firebase na configuração e as variáveis ALOCADOS_* vão vazias, então nenhuma rota chega a sair para a rede: o que se
// confere é o comportamento do Node sem portal configurado ("Falta firebase.alocados.projeto"), as validações que
// respondem antes de qualquer chamada e o 401 / 403 de acesso.
//
// Só as opções (GET /api/alocados/opcoes) têm resposta de sucesso sem portal: engolem o erro e devolvem a lista padrão de
// status. Leitura e escrita de uma OS ficam "sem caminho feliz" (precisariam do portal real). Nenhum caso inicia processo filho.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, entrarComo, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 60000 })
const G = "alocados"
const PULAR = pularGrupo(G)
let central
let leitor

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

describe.skipIf(PULAR)("leitura no portal", () => {
  it("GET /api/alocados/opcoes", async () => {
    const rota = { rota: "GET /api/alocados/opcoes" }
    // sem portal: as listas do portal vêm vazias e o status cai na lista padrão do código
    await caso(G, rota, "master, sem portal", await central.master("GET", "/api/alocados/opcoes"))
    await caso(G, rota, "leitor", await leitor("GET", "/api/alocados/opcoes"))
    await caso(G, rota, "comum", await central.comum("GET", "/api/alocados/opcoes"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/alocados/opcoes"))
  })

  it("GET /api/alocados/:os", async () => {
    const rota = { rota: "GET /api/alocados/:os" }
    await caso(G, rota, "sem portal configurado", await central.master("GET", "/api/alocados/12345"))
    // validação da OS: sem dígitos nenhum, 502 (e não 400) porque a rota trata todo erro como falha do portal
    await caso(G, rota, "os sem digitos", await central.master("GET", "/api/alocados/abc"))
    await caso(G, rota, "leitor", await leitor("GET", "/api/alocados/12345"))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/alocados/12345"))
  })
})

describe.skipIf(PULAR)("escrita no portal", () => {
  it("POST /api/alocados/:os/campos", async () => {
    const rota = { rota: "POST /api/alocados/:os/campos" }
    // validações que respondem antes do portal: 400
    await caso(G, rota, "status invalido", await central.master("POST", "/api/alocados/12345/campos", { status: "Status que nao existe" }))
    await caso(G, rota, "avanco acima de 100", await central.master("POST", "/api/alocados/12345/campos", { avanco: 150 }))
    await caso(G, rota, "avanco negativo", await central.master("POST", "/api/alocados/12345/campos", { avanco: -1 }))
    await caso(G, rota, "previsao fora do formato", await central.master("POST", "/api/alocados/12345/campos", { previsao: "10/12/2026" }))
    await caso(G, rota, "entrega fora do formato", await central.master("POST", "/api/alocados/12345/campos", { entrega: "amanha" }))
    await caso(G, rota, "os sem digitos", await central.master("POST", "/api/alocados/abc/campos", { avanco: 5 }))
    // válido: chega ao portal, que não está configurado: 502
    await caso(G, rota, "campos validos, sem portal", await central.master("POST", "/api/alocados/12345/campos", { avanco: 10, status: "Em Execução", previsao: "2026-12-31" }))
    await caso(G, rota, "corpo vazio, sem portal", await central.master("POST", "/api/alocados/12345/campos", {}))
    await caso(G, rota, "leitor", await leitor("POST", "/api/alocados/12345/campos", { avanco: 10 }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/alocados/12345/campos", { avanco: 10 }))
  })

  it("POST /api/alocados/:os/status", async () => {
    const rota = { rota: "POST /api/alocados/:os/status" }
    // aqui todo erro volta 502, até o status inválido
    await caso(G, rota, "status invalido", await central.master("POST", "/api/alocados/12345/status", { status: "Status que nao existe" }))
    await caso(G, rota, "sem status", await central.master("POST", "/api/alocados/12345/status", {}))
    await caso(G, rota, "status valido, sem portal", await central.master("POST", "/api/alocados/12345/status", { status: "Concluído" }))
    await caso(G, rota, "leitor", await leitor("POST", "/api/alocados/12345/status", { status: "Concluído" }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/alocados/12345/status", { status: "Concluído" }))
  })
})
