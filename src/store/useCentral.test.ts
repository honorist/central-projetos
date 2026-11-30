// A store sem servidor: a API é falsa (vi.mock). Cobre a recarga por fonte e o "set só quando mudou".
import { beforeEach, describe, expect, it, vi } from "vitest"

const chamadas: string[] = []
let versoes: Record<string, number> = {}
// disco falso: o que cada PUT mandou (dados e versão), e um relógio para o atualizadoEm
const puts: { dados: Record<string, unknown>; versao: string }[] = []
let relogio = 0
let conflitoNoProximoPut: Record<string, unknown> | null = null
const lixeira = new Map<string, Record<string, unknown>>()
// o que a listagem devolve por coleção, e quanto a resposta demora a chegar
let disco: Record<string, Record<string, unknown>[]> = {}
let demoraListar = 0
let esperaPut: Promise<void> | null = null
class ErroConflito extends Error { atual: unknown; constructor(msg: string, atual: unknown) { super(msg); this.atual = atual } }
vi.mock("@/lib/api", () => ({
  ErroConflito,
  versoes: async () => { chamadas.push("versoes"); return versoes },
  listar: async (c: string) => {
    chamadas.push(`listar:${c}`)
    const registros = disco[c] ?? [] // a cópia é tirada agora; a resposta pode chegar depois (demoraListar)
    if (demoraListar) await new Promise(ok => setTimeout(ok, demoraListar))
    return { registros, conflitos: [] }
  },
  statusIntegracoes: async () => { chamadas.push("status"); return { fontes: {}, rotina: null } },
  snapshot: async (f: string) => { chamadas.push(`snapshot:${f}`); return { data: "2026-10-23", fonte: f } },
  atualizar: async (_c: string, r: Record<string, unknown>) => {
    puts.push({ dados: r, versao: String(r.atualizadoEm) })
    await new Promise(ok => setTimeout(ok, 5)) // o disco demora: a segunda edição chega antes da resposta
    if (esperaPut) await esperaPut // gravação presa até o teste soltar
    if (conflitoNoProximoPut) { const atual = conflitoNoProximoPut; conflitoNoProximoPut = null; throw new ErroConflito("conflito", atual) }
    const limpo = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null))
    return { ...limpo, atualizadoEm: `v${++relogio}` }
  },
  sobrescrever: async (_c: string, r: Record<string, unknown>) => ({ ...r, atualizadoEm: `v${++relogio}` }),
  remover: async (_c: string, id: string) => { chamadas.push(`remover:${id}`); lixeira.set(id, { id, titulo: "excluída" }) },
  restaurar: async (_c: string, id: string) => { const r = lixeira.get(id); if (!r) throw new Error("nada na lixeira"); lixeira.delete(id); return r },
}))
vi.mock("sonner", () => ({ toast: Object.assign(() => {}, { error: () => {}, success: () => {}, info: () => {} }) }))

const { useCentral } = await import("./useCentral")

describe("store: salvar em fila, conflito e lixeira", () => {
  beforeEach(() => { puts.length = 0; chamadas.length = 0 })

  it("duas edições seguidas vão em fila e a segunda usa a versão que o servidor devolveu na primeira", async () => {
    const t = { id: "t_1", titulo: "a", status: "A fazer" as const, criadoEm: "c", atualizadoEm: "v0" }
    useCentral.setState({ tarefas: [t] })
    const s = useCentral.getState()
    const p1 = s.salvar("tarefas", { ...t, titulo: "b" })
    const p2 = s.salvar("tarefas", { ...useCentral.getState().tarefas[0], prazo: "2026-10-30" })
    expect(useCentral.getState().salvando).toBe(2)
    expect(useCentral.getState().tarefas[0]).toMatchObject({ titulo: "b", prazo: "2026-10-30" }) // otimista, na hora
    await Promise.all([p1, p2])
    expect(puts.map(x => x.versao)).toEqual(["v0", "v1"]) // sem 409 consigo mesmo
    expect(puts[1].dados).toMatchObject({ titulo: "b", prazo: "2026-10-30" })
    expect(useCentral.getState().tarefas[0]).toMatchObject({ titulo: "b", prazo: "2026-10-30", atualizadoEm: "v2" })
    expect(useCentral.getState().salvando).toBe(0)
    expect(useCentral.getState().conflitoEdicao).toBeNull()
  })

  it("campo tirado do registro vai como null (o servidor apaga a chave)", async () => {
    const t = { id: "t_2", titulo: "a", status: "A fazer" as const, prazo: "2026-10-30", criadoEm: "c", atualizadoEm: "v0" }
    useCentral.setState({ tarefas: [t] })
    const { prazo: _prazo, ...semPrazo } = t
    void _prazo
    await useCentral.getState().salvar("tarefas", semPrazo)
    expect(puts[0].dados.prazo).toBeNull()
    expect("prazo" in useCentral.getState().tarefas[0]).toBe(false)
  })

  it("409 vira conflitoEdicao com a versão do disco; 'manter a minha' grava por cima", async () => {
    const t = { id: "t_3", titulo: "a", status: "A fazer" as const, criadoEm: "c", atualizadoEm: "v0" }
    useCentral.setState({ tarefas: [t] })
    conflitoNoProximoPut = { ...t, titulo: "do outro PC", atualizadoEm: "v9" }
    expect(await useCentral.getState().salvar("tarefas", { ...t, titulo: "minha" })).toBeNull()
    expect(useCentral.getState().conflitoEdicao).toMatchObject({ colecao: "tarefas", minha: { titulo: "minha" }, atual: { titulo: "do outro PC" } })
    await useCentral.getState().resolverConflito("minha")
    expect(useCentral.getState().conflitoEdicao).toBeNull()
    expect(useCentral.getState().tarefas[0].titulo).toBe("minha")
  })

  it("remover tira da lista e restaurar traz de volta", async () => {
    const t = { id: "t_4", titulo: "x", status: "A fazer" as const, criadoEm: "c", atualizadoEm: "v0" }
    useCentral.setState({ tarefas: [t] })
    await useCentral.getState().remover("tarefas", "t_4")
    expect(useCentral.getState().tarefas).toEqual([])
    expect(chamadas).toContain("remover:t_4")
    expect(await useCentral.getState().restaurar("tarefas", "t_4")).toMatchObject({ id: "t_4" })
    expect(useCentral.getState().tarefas.map(x => x.id)).toEqual(["t_4"])
    expect(await useCentral.getState().restaurar("tarefas", "t_nada")).toBeNull()
  })
})

describe("store: recarga não põe cópia velha por cima do que acabou de ser gravado", () => {
  beforeEach(() => { puts.length = 0; chamadas.length = 0; disco = {}; demoraListar = 0 })

  it("lista pedida antes das gravações e chegada depois delas não desfaz as edições", async () => {
    const t = { id: "t_9", titulo: "a", status: "A fazer" as const, criadoEm: "c", atualizadoEm: "v0" }
    useCentral.setState({ tarefas: [t], versoes: { tarefas: 1 }, falhaCarga: false })
    // a recarga começa: o servidor tira a cópia do disco (título "a") e a resposta demora
    disco = { tarefas: [t] }
    demoraListar = 60
    versoes = { tarefas: 2 }
    const recarga = useCentral.getState().verificarMudancas()
    await new Promise(ok => setTimeout(ok, 2))
    expect(chamadas).toContain("listar:tarefas")
    // enquanto a resposta não chega, duas edições são gravadas
    const s = useCentral.getState()
    await s.salvar("tarefas", { ...t, titulo: "b" })
    await s.salvar("tarefas", { ...useCentral.getState().tarefas[0], prazo: "2026-12-01" })
    await recarga
    expect(useCentral.getState().tarefas[0]).toMatchObject({ titulo: "b", prazo: "2026-12-01" })
    // a próxima edição parte do que está na tela e leva tudo para o disco
    await useCentral.getState().salvar("tarefas", { ...useCentral.getState().tarefas[0], responsavel: "x" })
    expect(puts.at(-1)?.dados).toMatchObject({ titulo: "b", prazo: "2026-12-01", responsavel: "x" })
    expect(useCentral.getState().conflitoEdicao).toBeNull()
  })

  it("recarga que chega com a gravação ainda em andamento mantém o que está na tela", async () => {
    const t = { id: "t_6", titulo: "a", status: "A fazer" as const, criadoEm: "c", atualizadoEm: "v0" }
    useCentral.setState({ tarefas: [t], versoes: { tarefas: 1 }, falhaCarga: false })
    let soltar = () => {}
    esperaPut = new Promise<void>(ok => { soltar = ok })
    const gravando = useCentral.getState().salvar("tarefas", { ...t, titulo: "b" })
    disco = { tarefas: [t] }
    versoes = { tarefas: 2 }
    await useCentral.getState().verificarMudancas()
    expect(useCentral.getState().tarefas[0].titulo).toBe("b")
    esperaPut = null
    soltar()
    expect(await gravando).toMatchObject({ titulo: "b" })
  })

  it("cópia velha que chega depois de a gravação terminar também não entra; cópia mais nova (outro PC) entra", async () => {
    const t = { id: "t_8", titulo: "a", status: "A fazer" as const, criadoEm: "c", atualizadoEm: "v0" }
    useCentral.setState({ tarefas: [t], versoes: { tarefas: 1 }, falhaCarga: false })
    const r = await useCentral.getState().salvar("tarefas", { ...t, titulo: "b" })
    disco = { tarefas: [t] } // lida antes da gravação
    versoes = { tarefas: 2 }
    await useCentral.getState().verificarMudancas()
    expect(useCentral.getState().tarefas[0].titulo).toBe("b")
    disco = { tarefas: [{ ...t, titulo: "do outro PC", atualizadoEm: `${r?.atualizadoEm}z` }] }
    versoes = { tarefas: 3 }
    await useCentral.getState().verificarMudancas()
    expect(useCentral.getState().tarefas[0].titulo).toBe("do outro PC")
  })

  it("registro que não foi gravado daqui continua vindo do disco como antes", async () => {
    const t = { id: "t_7", titulo: "tela", status: "A fazer" as const, criadoEm: "c", atualizadoEm: "v5" }
    useCentral.setState({ tarefas: [t], versoes: { tarefas: 1 }, falhaCarga: false })
    disco = { tarefas: [{ ...t, titulo: "disco", atualizadoEm: "v1" }] }
    versoes = { tarefas: 2 }
    await useCentral.getState().verificarMudancas()
    expect(useCentral.getState().tarefas[0].titulo).toBe("disco")
  })
})

describe("store: recarga por fonte e set só quando mudou", () => {
  beforeEach(() => { chamadas.length = 0 })

  it("carrega tudo na primeira vez", async () => {
    versoes = { projetos: 1, tarefas: 1, integracoes: 10, "integracoes:sap": 5, "integracoes:zeev": 6 }
    await useCentral.getState().carregar()
    expect(chamadas.filter(c => c.startsWith("snapshot:"))).toHaveLength(9) // 9 fontes: cronogramas entrou em 30/11/2026
    expect(useCentral.getState().versoes["integracoes:sap"]).toBe(5)
  })

  it("só a fonte cuja versão mudou é baixada de novo; nada mudou, nada é baixado nem o estado muda", async () => {
    let renders = 0
    const parar = useCentral.subscribe(() => { renders++ })
    versoes = { ...versoes, integracoes: 11, "integracoes:zeev": 7 }
    await useCentral.getState().verificarMudancas()
    expect(chamadas.filter(c => c.startsWith("snapshot:"))).toEqual(["snapshot:zeev"])
    expect(chamadas.filter(c => c.startsWith("listar:"))).toHaveLength(0)
    expect(useCentral.getState().snaps.sap).toMatchObject({ fonte: "sap" }) // o SAP ficou como estava
    chamadas.length = 0
    renders = 0
    await useCentral.getState().verificarMudancas()
    expect(chamadas).toEqual(["versoes"])
    expect(renders).toBe(0)
    parar()
  })
})
