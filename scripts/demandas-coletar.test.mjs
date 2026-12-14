import { describe, expect, it } from "vitest"
import { coletar } from "./demandas-coletar.mjs"
import { TAREFAS, FONTES } from "../server/atualizacao.mjs"
import { normalizar } from "./gravar-snapshot.mjs"

class ErroSessaoCloudflare extends Error {}
const demandas = { resumirItem: (i) => ({ id: i.id, codigo: i.codigo, coluna: "avaliacao" }), rotuloProjeto: p => `${p.codigoEmpresa} ↔ ${p.codigoFornecedor}` }
const dados = {
  itens: [{ id: 1, codigo: "D-0001" }, { id: 2, codigo: "D-0002" }, { id: 3, codigo: "D-0003" }],
  tipos: ["Outro"], projetos: [{ id: 7, codigoEmpresa: "504", codigoFornecedor: "S" }],
  usuarios: { 5: { nome: "Ana", perfil: "consultor", ativo: true }, 1: { nome: "Plan", perfil: "planejador" }, 9: { nome: "Saiu", perfil: "consultor", ativo: false } },
}

describe("coletor do sistema de demandas", () => {
  it("entra no orquestrador com trava própria", () => {
    expect(FONTES).toContain("demandas")
    expect(TAREFAS.demandas.trava).toBe("demandas")
    expect(TAREFAS.demandas.passos()[0].args[0]).toMatch(/demandas-coletar.mjs$/)
  })

  it("devolve as demandas resumidas, tipos, projetos e consultores ativos", async () => {
    const r = await coletar({ importar: async () => ({ ...demandas, ErroSessaoCloudflare, criarCliente: () => ({ dados: async () => dados }) }) })
    expect(r.demandas.map(d => d.codigo)).toEqual(["D-0001", "D-0002", "D-0003"])
    expect(r.tipos).toEqual(["Outro"])
    expect(r.projetos).toEqual([{ id: 7, rotulo: "504 ↔ S" }])
    expect(r.consultores).toEqual(["Ana"])
    expect(r.sessao).toBe("ok")
  })

  it("sessão da Cloudflare vencida vira erro com a mensagem para o usuário", async () => {
    const imp = async () => ({ ...demandas, ErroSessaoCloudflare, criarCliente: () => ({ dados: async () => { throw new ErroSessaoCloudflare("x") } }) })
    await expect(coletar({ importar: imp })).rejects.toThrow("Sessão da Fornecedor A vencida: clique em Entrar na Fornecedor A (aba Fornecedor A)")
  })

  it("gravar-snapshot aceita a fonte demandas", () => {
    const s = normalizar("demandas", { demandas: [{ id: 1 }], tipos: ["Outro"], projetos: [], consultores: [], sessao: "ok" }, null, "2026-11-16")
    expect(s.ok).toBe(true)
    expect(s.demandas).toHaveLength(1)
  })
})

describe("sessão vencida com o motivo da renovação (02/12/2026)", () => {
  it("renovação falhou: o motivo aparece; sem renovação, o aviso de sempre", async () => {
    const { motivoSessaoVencida } = await import("./demandas-coletar.mjs")
    expect(motivoSessaoVencida('Sessão da Demandas vencida e a renovação automática falhou (o Outlook está em "Trabalhar Offline" e o código não chega.) Clique em "Entrar na Demandas" na Central.', "Demandas"))
      .toMatch(/vencida e a renovação automática falhou: o Outlook está em "Trabalhar Offline".*Entrar na Demandas/)
    expect(motivoSessaoVencida("", "Demandas")).toBe("Sessão da Demandas vencida: clique em Entrar na Demandas (aba Demandas)")
  })
})

describe("na nuvem (14/12/2026)", () => {
  it("fora do Windows o cliente não tenta renovar pelo Outlook do PC; sessão vencida marca a nuvem como vencida", async () => {
    const fs = await import("node:fs")
    const os = await import("node:os")
    const path = await import("node:path")
    const { lerMarca } = await import("../server/demandas-sessao-nuvem.mjs")
    const local = fs.mkdtempSync(path.join(os.tmpdir(), "dcol-"))
    try {
      const opcoes = []
      const ok = async () => ({ ...demandas, ErroSessaoCloudflare, criarCliente: o => { opcoes.push(o); return { dados: async () => dados } } })
      await coletar({ importar: ok, plataforma: "linux", local })
      await coletar({ importar: ok, plataforma: "win32", local })
      expect(opcoes[0].renovar).toBe(false)
      expect("renovar" in opcoes[1]).toBe(false)
      expect(lerMarca(local)).toBeNull()
      const vencida = async () => ({ ...demandas, ErroSessaoCloudflare, criarCliente: () => ({ dados: async () => { throw new ErroSessaoCloudflare("x") } }) })
      await expect(coletar({ importar: vencida, plataforma: "linux", local })).rejects.toThrow(/vencida/)
      expect(lerMarca(local).vencidaEm).toEqual(expect.any(String))
    } finally { fs.rmSync(local, { recursive: true, force: true }) }
  })
})
