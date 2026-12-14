// Testes da ajuda dos casos: nome de arquivo com data e ids sorteados ligados ao campo id pelo mesmo marcador.
import { describe, expect, it } from "vitest"
import { etapaDaRota, etapaLimite, limpar, OPCOES_NORMALIZAR, pularGrupo, requerEtapa } from "./ajuda.mjs"
import { ROTAS_DO_LANCADOR } from "./lancador.mjs"
import { normalizar } from "./comparar.mjs"

const ID_A = "n_mxkdm5fy70b8fc"
const ID_B = "n_mxkdm5hoa01ad8"
const norm = v => normalizar(limpar(v), OPCOES_NORMALIZAR)

describe("ids sorteados", () => {
  it("o mesmo id em arquivo e id recebe o mesmo marcador", () => {
    expect(norm({ arquivo: `${ID_A}.2026-12-12T10-00-00-000Z.json`, id: ID_A }))
      .toEqual({ arquivo: "<id1>.<data-arquivo>.json", id: "<id1>" })
  })
  it("arquivo X com id X difere de arquivo X com id Y", () => {
    const igual = norm({ arquivo: `${ID_A}.2026-12-12T10-00-00-000Z.json`, id: ID_A })
    const diferente = norm({ arquivo: `${ID_A}.2026-12-12T10-00-00-000Z.json`, id: ID_B })
    expect(diferente).not.toEqual(igual)
  })
  it("ids diferentes ficam diferentes e o repetido volta ao mesmo marcador", () => {
    expect(norm([{ id: ID_A }, { id: ID_B }, { id: ID_A }]).map(x => x.id)).toEqual(["<id1>", "<id2>", "<id1>"])
  })
  it("ids da semente e textos comuns ficam como estao, mesmo em campo id (comparados literalmente)", () => {
    const v = { id: "p_exemplo1", projetoId: "p_exemplo2", ids: ["n_exemplo1", ID_A], nome: "Projeto Exemplo A", pasta: "ori_cracha" }
    expect(norm(v)).toEqual({ id: "p_exemplo1", projetoId: "p_exemplo2", ids: ["n_exemplo1", "<id1>"], nome: "Projeto Exemplo A", pasta: "ori_cracha" })
  })
  it("as outras formas de id sorteado pelo servidor também viram marcador (usuário, pedido da ponte, prévia)", () => {
    const uuid = "6f1c2d3e-0a1b-4c2d-8e3f-000000000001"
    const v = { id: uuid, pedidoId: "0123456789abcdef", previaId: "a1b2c3d4e5f6", outroId: "e1" }
    expect(norm(v)).toEqual({ id: "<id1>", outroId: "e1", pedidoId: "<id2>", previaId: "<id3>" })
  })
  it("sem a opcao, normalizar nao toca em textos (comportamento antigo)", () => {
    expect(normalizar({ arquivo: `${ID_A}.json`, id: ID_A })).toEqual({ arquivo: `${ID_A}.json`, id: "<id1>" })
  })
})

describe("CONTRATO_ETAPA", () => {
  it("sem a variável roda tudo (etapa 10)", () => {
    expect(etapaLimite({})).toBe(10)
    expect(pularGrupo("sistema", {})).toBe(false)
    expect(requerEtapa(9, {})).toBe(false)
  })
  it("com CONTRATO_ETAPA=3 pula os grupos da etapa 4 em diante e mantém os até a 3", () => {
    const env = { CONTRATO_ETAPA: "3" }
    expect(pularGrupo("colecoes", env)).toBe(false)
    expect(pularGrupo("acesso", env)).toBe(false)
    expect(pularGrupo("projetos", env)).toBe(true)
    expect(pularGrupo("cadastros", env)).toBe(true)
    expect(pularGrupo("ia", env)).toBe(true)
    expect(requerEtapa(9, env)).toBe(true)
    expect(requerEtapa(3, env)).toBe(false)
  })
  it("grupo desconhecido dá erro em vez de pular o arquivo em silêncio", () => {
    expect(() => pularGrupo("naoexiste")).toThrow(/não existe em rotas\.json/)
  })
  it("com CONTRATO_ETAPA=2 roda o login mínimo do grupo acesso e pula o resto dele", () => {
    const env = { CONTRATO_ETAPA: "2" }
    expect(pularGrupo("colecoes", env)).toBe(false)
    expect(pularGrupo("acesso", env)).toBe(false)
    expect(pularGrupo("publico", env)).toBe(true)
    for (const r of ["POST /api/acesso/criar-master", "POST /api/acesso/entrar", "POST /api/acesso/minha-senha", "GET /api/acesso/usuarios", "POST /api/acesso/usuarios", "GET /api/acesso/eu"]) expect(etapaDaRota(r), r).toBe(2)
    for (const r of ["GET /api/acesso/estado", "POST /api/acesso/sair", "POST /api/acesso/sair-de-todos", "PUT /api/acesso/usuarios/:id"]) {
      expect(etapaDaRota(r), r).toBe(3)
      expect(requerEtapa(etapaDaRota(r), env), r).toBe(true)
    }
  })
  it("toda rota que o lançador usa para subir é da etapa 2 (senão nenhum servidor da etapa 2 sobe)", () => {
    expect(ROTAS_DO_LANCADOR.length).toBeGreaterThan(0)
    for (const r of ROTAS_DO_LANCADOR) expect(etapaDaRota(r), r).toBe(2)
  })
  it("rota que não está em rotas.json dá erro", () => {
    expect(() => etapaDaRota("GET /api/nao-existe")).toThrow(/não existe em rotas\.json/)
  })
  it("valor inválido volta ao padrão", () => {
    expect(etapaLimite({ CONTRATO_ETAPA: "abc" })).toBe(10)
  })
})
