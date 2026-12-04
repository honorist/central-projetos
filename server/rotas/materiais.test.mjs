import { describe, expect, it } from "vitest"
import { corpoDoPedido, criarRotasMateriais } from "./materiais.mjs"
import { Readable } from "node:stream"

const item = (id, x = {}) => ({ id, tipo: "tag", aba: "A", tagPai: "771-21-010", campos: {}, situacao: "a-pedir", ...x })
const projeto = { id: "p1", nome: "Obra <1>", materiais: { itens: [item("a"), item("b", { tagPai: "771-21-030" }), item("c", { tipo: "codigo" })] } }

function montar({ plataforma = "win32", para = "tecnico@x.com" } = {}) {
  const chamadas = { planilha: [], rascunho: [] }
  const rotas = criarRotasMateriais({
    materiais: {
      modelos: async () => ({ tag: null }), config: async () => ({ solicitante: "", consultor: "", para, cc: "" }), gravarConfig: async c => c, gravarModelo: async () => {},
      gerarPlanilha: async e => { chamadas.planilha.push(e); return { nome: "pedido.xlsx", buffer: Buffer.from("xlsx") } },
    },
    armazem: { obter: async (_c, id) => (id === "p1" ? projeto : null) }, auditar: () => {}, plataforma, hoje: () => "2026-12-04",
    rascunho: async e => { chamadas.rascunho.push(e) },
  })
  const chamar = async (metodo, caminho, dados) => {
    const req = Object.assign(Readable.from(dados ? [Buffer.from(JSON.stringify(dados))] : []), { method: metodo, headers: { "content-type": "application/json" } })
    const res = { headersSent: false, writeHead(c) { this.codigo = c }, end(t) { this.corpo = t ? JSON.parse(t) : undefined } }
    const [a, b, c] = caminho.split("/")
    await rotas(req, res, null, { a, b, c })
    return res
  }
  return { chamar, chamadas }
}

describe("rotas de materiais", () => {
  it("planilha: só os itens do projeto, do tipo pedido e com os ids escolhidos", async () => {
    const { chamar, chamadas } = montar()
    const r = await chamar("POST", "materiais/planilha", { projetoId: "p1", tipo: "tag", ids: ["a", "c", "zzz"] })
    expect(r.codigo).toBe(200)
    expect(r.corpo).toEqual({ nome: "pedido.xlsx", base64: Buffer.from("xlsx").toString("base64") })
    expect(chamadas.planilha[0].itens.map(i => i.id)).toEqual(["a"])
    expect(chamadas.planilha[0].projeto).toEqual({ nome: "Obra <1>" })
  })
  it("projeto que não existe: 404", async () => {
    expect((await montar().chamar("POST", "materiais/planilha", { projetoId: "x", tipo: "tag", ids: [] })).codigo).toBe(404)
  })
  it("rascunho: vai para o destinatário configurado, com a planilha anexa", async () => {
    const { chamar, chamadas } = montar()
    const r = await chamar("POST", "materiais/rascunho", { projetoId: "p1", tipo: "tag", ids: ["a", "b"] })
    expect(r.codigo).toBe(200)
    expect(chamadas.rascunho[0]).toMatchObject({ para: "tecnico@x.com", assunto: "Solicitação de criação de TAG - Obra <1>" })
    expect(chamadas.rascunho[0].anexos[0]).toMatch(/pedido\.xlsx$/)
  })
  it("rascunho fora do PC ou sem destinatário: recusa com o que fazer", async () => {
    expect((await montar({ plataforma: "linux" }).chamar("POST", "materiais/rascunho", { projetoId: "p1", tipo: "tag", ids: ["a"] })).corpo.erro).toContain("só existe na Central do PC")
    expect((await montar({ para: "" }).chamar("POST", "materiais/rascunho", { projetoId: "p1", tipo: "tag", ids: ["a"] })).corpo.erro).toContain("Informe o e-mail do técnico de materiais")
  })
})

describe("corpoDoPedido", () => {
  it("cita o projeto, a quantidade e os TAG-PAI, sem deixar passar HTML do nome", () => {
    const h = corpoDoPedido({ tipo: "tag", projeto: { nome: "Obra <1>" }, itens: projeto.materiais.itens.slice(0, 2) })
    expect(h).toContain("solicitação de criação de tag do projeto <b>Obra &lt;1&gt;</b>, com 2 itens")
    expect(h).toContain("TAG-PAI: 771-21-010, 771-21-030.")
  })
})
