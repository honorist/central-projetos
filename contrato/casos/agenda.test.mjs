// Casos do grupo agenda: leitura de e-mail e anexo do Outlook, rascunho de cobrança e estado da atualização automática.
//
// O Outlook nunca é alcançado: OUTLOOK_MOTOR aponta para um arquivo inexistente e CENTRAL_OUTLOOK_AUTO_MIN=0 desliga a
// atualização automática. As rotas que falam com o Outlook rodam o cscript do Windows com esse motor ausente e respondem
// 502; as de rascunho só passam da validação até aí. Nunca se cria rascunho. A mensagem do cscript depende do sistema
// operacional, então os casos guardam só o status e a presença do campo `erro`.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, comMensagemGenerica, entrarComo, ler, pularGrupo } from "../ajuda.mjs"

vi.setConfig({ testTimeout: 90000 })
const G = "agenda"
const PULAR = pularGrupo(G)
let central
let leitor

/** Transforma um valor em Response JSON para o caso() conferir (quando só parte da resposta importa). */
const como = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } })

/** Resposta de erro do Outlook ausente: status e se veio `erro` em texto (a mensagem vem do cscript e muda com o sistema). */
async function erroDoOutlook(r) {
  const lida = await ler(r)
  return como(lida.status, { erroEmTexto: typeof lida.corpo?.erro === "string" && lida.corpo.erro.length > 0, chaves: lida.corpo && typeof lida.corpo === "object" ? Object.keys(lida.corpo).sort() : null })
}

/**
 * Estado da atualização automática do Outlook: o `motivo` muda com o sistema (vazio no Windows, "só no Windows..." no
 * Linux), então dele fica só "é texto"; o resto (desligada, intervalos, sem tentativa) é o mesmo em qualquer sistema.
 */
async function situacaoNeutra(r) {
  const lida = await ler(r)
  if (lida.status !== 200 || !lida.corpo || typeof lida.corpo !== "object") return como(lida.status, lida.corpo)
  const { motivo, ...resto } = lida.corpo
  return como(lida.status, { ...resto, motivoEmTexto: typeof motivo === "string" })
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

describe.skipIf(PULAR)("agenda", () => {
  it("GET /api/outlook-auto", async () => {
    const rota = { rota: "GET /api/outlook-auto" }
    await caso(G, rota, "desligada (intervalo 0)", await situacaoNeutra(await central.master("GET", "/api/outlook-auto")))
    await caso(G, rota, "leitor", await situacaoNeutra(await leitor("GET", "/api/outlook-auto")))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/outlook-auto"))
  })

  it("GET /api/email/:id", async () => {
    const rota = { rota: "GET /api/email/:id" }
    await caso(G, rota, "Outlook ausente", await erroDoOutlook(await central.master("GET", "/api/email/id-de-teste")))
    await caso(G, rota, "id com caracteres especiais", await erroDoOutlook(await central.master("GET", "/api/email/" + encodeURIComponent("a b/c"))))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/email/id-de-teste"))
  })

  it("GET /api/email/:id/anexo", async () => {
    const rota = { rota: "GET /api/email/:id/anexo" }
    await caso(G, rota, "Outlook ausente", await erroDoOutlook(await central.master("GET", "/api/email/id-de-teste/anexo?nome=planilha.xlsx")))
    await caso(G, rota, "sem o nome do anexo", await erroDoOutlook(await central.master("GET", "/api/email/id-de-teste/anexo")))
    await caso(G, rota, "anonimo", await central.anonimo("GET", "/api/email/id-de-teste/anexo?nome=planilha.xlsx"))
  })

  it("POST /api/rascunho", async () => {
    const rota = { rota: "POST /api/rascunho" }
    await caso(G, rota, "sem assunto nem corpo", await central.master("POST", "/api/rascunho", {}))
    await caso(G, rota, "sem corpo", await central.master("POST", "/api/rascunho", { assunto: "Assunto de teste" }))
    await caso(G, rota, "sem assunto", await central.master("POST", "/api/rascunho", { html: "<p>texto</p>" }))
    await caso(G, rota, "anexo fora da pasta dos reports", await central.master("POST", "/api/rascunho", { assunto: "Assunto de teste", html: "<p>texto</p>", anexos: ["relatorio-inventado.pptx"] }))
    await caso(G, rota, "corpo que nao e JSON", await comMensagemGenerica(await central.master("POST", "/api/rascunho", "{ruim")))
    // com assunto e corpo o servidor chama o Outlook, que está ausente: nenhum rascunho é criado
    await caso(G, rota, "Outlook ausente (nada e criado)", await erroDoOutlook(await central.master("POST", "/api/rascunho", { para: "alguem@exemplo.com", assunto: "Assunto de teste", html: "<p>texto</p>" })))
    await caso(G, rota, "leitor recebe 403", await leitor("POST", "/api/rascunho", { assunto: "Assunto de teste", html: "<p>texto</p>" }))
    await caso(G, rota, "anonimo", await central.anonimo("POST", "/api/rascunho", { assunto: "Assunto de teste", html: "<p>texto</p>" }))
  })
})
