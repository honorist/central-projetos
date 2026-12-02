// Demandas pela nuvem (02/12/2026): as funções do criarDemandas vão ao PC pela ponte e voltam com a resposta.
import { describe, expect, it } from "vitest"
import { PC_NAO_RESPONDEU, atenderAcaoDemandas, criarDemandasPelaPonte } from "./demandas-nuvem.mjs"

const ponteFalsa = ({ chave = true, resposta = { situacao: "ok", resultado: { criada: true } } } = {}) => {
  const pedidos = []
  return {
    pedidos,
    temChave: () => chave,
    pedirAcao: (tarefa, carga) => { pedidos.push({ tarefa, carga }); return { id: "x" } },
    aguardar: async () => resposta,
  }
}
const local = { melhorar: async () => ({ descricao: "melhor" }), lerVinculos: async () => ({ 1: "p" }), gravarVinculo: async () => ({}) }

describe("demandas na nuvem pela ponte", () => {
  it("criar, abrir e editar vão ao PC com os campos e devolvem o que o PC respondeu", async () => {
    const ponte = ponteFalsa()
    const d = criarDemandasPelaPonte({ ponte, local })
    expect(await d.criarDemanda({}, { titulo: "T" })).toEqual({ criada: true })
    await d.detalhe({}, "D-7")
    await d.editarDemanda({}, "D-7", { titulo: "Novo", confirmado: true })
    expect(ponte.pedidos).toEqual([
      { tarefa: "demandas:criar", carga: { titulo: "T" } },
      { tarefa: "demandas:detalhe", carga: { codigo: "D-7" } },
      { tarefa: "demandas:editar", carga: { titulo: "Novo", confirmado: true, codigo: "D-7" } },
    ])
    expect(await d.lerVinculos()).toEqual({ 1: "p" })
  })

  it("PC sem resposta, erro do PC, sem ponte e Entrar: mensagens claras", async () => {
    await expect(criarDemandasPelaPonte({ ponte: ponteFalsa({ resposta: null }), local }).criarDemanda({}, {})).rejects.toThrow(PC_NAO_RESPONDEU)
    await expect(criarDemandasPelaPonte({ ponte: ponteFalsa({ resposta: { situacao: "erro", erro: "Sem conexão com o PC" } }), local }).sessao()).rejects.toThrow("Sem conexão com o PC")
    await expect(criarDemandasPelaPonte({ ponte: ponteFalsa({ chave: false }), local }).sessao()).rejects.toThrow(/ponte com o PC não está configurada/)
    expect(() => criarDemandasPelaPonte({ ponte: ponteFalsa(), local }).entrar()).toThrow(/Central do PC/)
  })

  it("lado do PC: cada ação chama a função de sempre com a senha do cofre; código estranho e ação desconhecida são recusados", async () => {
    const chamadas = []
    const demandas = {
      sessao: async env => { chamadas.push(["sessao", env]); return { cloudflare: "ok" } },
      criarDemanda: async (env, c) => { chamadas.push(["criar", c]); return { criada: true } },
      detalhe: async (env, codigo) => { chamadas.push(["detalhe", codigo]); return {} },
      editarDemanda: async (env, codigo, c) => { chamadas.push(["editar", codigo, c]); return {} },
    }
    const atender = atenderAcaoDemandas({ demandas, ambiente: async () => ({ DEMANDAS_USER: "u" }) })
    await atender("demandas:sessao", {})
    await atender("demandas:criar", { titulo: "T" })
    await atender("demandas:detalhe", { codigo: "D-1" })
    await atender("demandas:editar", { codigo: "D-1", titulo: "N", confirmado: false })
    expect(chamadas).toEqual([["sessao", { DEMANDAS_USER: "u" }], ["criar", { titulo: "T" }], ["detalhe", "D-1"], ["editar", "D-1", { titulo: "N", confirmado: false }]])
    await expect(atender("demandas:detalhe", { codigo: "../../x" })).rejects.toThrow(/código/)
    await expect(atender("demandas:apagar", { codigo: "D-1" })).rejects.toThrow(/desconhecida/)
  })
})
