import { afterEach, beforeEach, describe, expect, it } from "vitest"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { comLimite, criarArmazem, definirLimiteDisco, discoLento, ErroConflito, ErroValidacao, LIMITE_DISCO_MS, snapshotsParaPodar } from "./armazem.mjs"

describe("falha da coleta à parte, em falha.json (29/11/2026)", () => {
  it("registrar a falha não mexe no ultimo.json e deixa a fonte vermelha", async () => {
    const r = await fs.mkdtemp(path.join(os.tmpdir(), "central-falha-"))
    const a = criarArmazem(r)
    await a.gravarSnapshot("sap", "2026-11-28", { data: "2026-11-28", coletadoEm: "2026-11-28T11:00:00Z", rcs: [1] })
    const antes = await fs.readFile(path.join(r, "integracoes", "sap", "ultimo.json"))
    await a.gravarFalha("sap", { erro: "x", pc: "NOTE0001" })
    expect(await fs.readFile(path.join(r, "integracoes", "sap", "ultimo.json"))).toEqual(antes)
    const s = await a.status()
    expect(s.fontes.sap).toMatchObject({ ok: false, erro: "x", falhaPc: "NOTE0001" })
    expect(s.conflitos).toEqual([])
  })
  it("falha mais velha que a coleta boa (o outro PC coletou depois) não conta", async () => {
    const r = await fs.mkdtemp(path.join(os.tmpdir(), "central-falha-"))
    const a = criarArmazem(r)
    await a.gravarFalha("zeev", { erro: "sem login", pc: "CASA_PC" })
    const depois = new Date(Date.now() + 60000).toISOString()
    // gravado direto, como chegaria pelo OneDrive vindo do outro PC (sem passar por gravarSnapshot deste)
    await fs.writeFile(path.join(r, "integracoes", "zeev", "ultimo.json"), JSON.stringify({ data: depois.slice(0, 10), coletadoEm: depois }))
    expect((await a.status()).fontes.zeev.ok).toBe(true)
  })
  it("coleta boa apaga o falha.json, mesmo sem mudança no conteúdo", async () => {
    const r = await fs.mkdtemp(path.join(os.tmpdir(), "central-falha-"))
    const a = criarArmazem(r)
    const snap = { data: "2026-11-29", coletadoEm: "2026-11-29T11:00:00Z" }
    await a.gravarSnapshot("greendocs", "2026-11-29", snap)
    await a.gravarFalha("greendocs", { erro: "y", pc: "NOTE0001" })
    await a.gravarSnapshot("greendocs", "2026-11-29", { ...snap, coletadoEm: "2026-11-29T16:00:00Z" })
    await expect(fs.stat(path.join(r, "integracoes", "greendocs", "falha.json"))).rejects.toThrow()
  })
})

describe("coleta sem mudança ainda conta como conferida (revisão 29/11)", () => {
  it("o status usa a hora da última conferência, não só a da última gravação", async () => {
    const r = await fs.mkdtemp(path.join(os.tmpdir(), "central-conferido-"))
    const a = criarArmazem(r)
    const s = { data: "2026-11-29", coletadoEm: "2026-11-29T12:30:00.000Z", itens: [1] }
    await a.gravarSnapshot("alocados", "2026-11-29", s)
    expect((await a.gravarSnapshot("alocados", "2026-11-29", { ...s, coletadoEm: "2026-11-29T16:00:00.000Z" })).gravado).toBe(false)
    const st = await a.status()
    expect(st.fontes.alocados.coletadoEm).toBe("2026-11-29T16:00:00.000Z")
    expect(st.conflitos).toEqual([])
  })
  it("falha do outro PC anterior a essa conferência não deixa a fonte vermelha", async () => {
    const r = await fs.mkdtemp(path.join(os.tmpdir(), "central-conferido-"))
    const a = criarArmazem(r)
    const s = { data: "2026-11-29", coletadoEm: "2026-11-29T12:30:00.000Z", itens: [1] }
    await a.gravarSnapshot("engv10", "2026-11-29", s)
    await fs.writeFile(path.join(r, "integracoes", "engv10", "falha.json"), JSON.stringify({ erro: "x", pc: "OUTRO", tentativaEm: "2026-11-29T13:00:00.000Z" }))
    await a.gravarSnapshot("engv10", "2026-11-29", { ...s, coletadoEm: "2026-11-29T16:00:00.000Z" })
    // o falha.json do outro PC chegou de novo pelo OneDrive depois do rm
    await fs.writeFile(path.join(r, "integracoes", "engv10", "falha.json"), JSON.stringify({ erro: "x", pc: "OUTRO", tentativaEm: "2026-11-29T13:00:00.000Z" }))
    expect((await a.status()).fontes.engv10.ok).toBe(true)
  })
})

describe("coleção cobrancas (29/11/2026)", () => {
  it("grava e lista o registro de uma cobrança, com id cob_", async () => {
    const r = await fs.mkdtemp(path.join(os.tmpdir(), "central-cobrancas-"))
    const a = criarArmazem(r)
    const c = await a.salvar("cobrancas", { itens: ["gd:77"], quem: "Fulano", para: "fulano@exemplo.com", assunto: "Pendências", criadaEm: "2026-11-29T12:00:00Z", via: "rascunho" })
    expect(c.id).toMatch(/^cob_/)
    expect((await a.listar("cobrancas")).registros.map(x => x.id)).toEqual([c.id])
  })
})

describe("cópias de conflito na raiz de integracoes (29/11/2026)", () => {
  it("rotina-<PC>-N.json e greendocs-pastas-<PC>.json aparecem; o principal e arquivo sem par não", async () => {
    const r = await fs.mkdtemp(path.join(os.tmpdir(), "central-conflito-"))
    const dir = path.join(r, "integracoes")
    await fs.mkdir(dir, { recursive: true })
    for (const n of ["rotina.json", "rotina-NOTE0001.json", "rotina-CASA_PC-6.json", "greendocs-pastas.json", "greendocs-pastas-CASA_PC.json", "outra-coisa.json"]) await fs.writeFile(path.join(dir, n), "{}")
    const { conflitos } = await criarArmazem(r).status()
    expect(conflitos.filter(c => c.fonte === "integracoes").map(c => c.arquivo).sort()).toEqual(["greendocs-pastas-CASA_PC.json", "rotina-CASA_PC-6.json", "rotina-NOTE0001.json"])
  })
})

describe("retenção dos snapshots", () => {
  it("todo dia dos últimos 90; antes, o último de cada mês", () => {
    const datas = ["2026-05-03", "2026-05-20", "2026-06-01", "2026-06-30", "2026-07-25", "2026-07-26", "2026-10-22"]
    expect(snapshotsParaPodar(datas, "2026-10-23")).toEqual(["2026-05-03", "2026-06-01"])
  })
  it("move para a lixeira, não apaga", async () => {
    const r = await fs.mkdtemp(path.join(os.tmpdir(), "central-poda-"))
    const a = criarArmazem(r)
    await a.gravarSnapshot("sap", "2026-01-10", { data: "2026-01-10" })
    await a.gravarSnapshot("sap", "2026-01-20", { data: "2026-01-20" })
    await a.gravarSnapshot("sap", "2026-10-23", { data: "2026-10-23" })
    expect(await a.historico("sap")).toEqual(["2026-01-20", "2026-10-23"])
    // o de 10/01 já tinha mais de 7 dias quando o de 20/01 foi gravado: foi para a lixeira compactado
    expect((await fs.readdir(path.join(r, "_lixeira", "integracoes", "sap"))).some(n => n.startsWith("2026-01-10.json"))).toBe(true)
    await fs.rm(r, { recursive: true, force: true })
  })
  it("a poda conta os dias pela data do servidor, nunca pela data de quem grava (ponte com o PC)", async () => {
    const r = await fs.mkdtemp(path.join(os.tmpdir(), "central-poda-"))
    const a = criarArmazem(r)
    const dia = n => { const d = new Date(Date.now() + n * 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
    await a.gravarSnapshot("sap", dia(-2), { data: dia(-2) })
    await a.gravarSnapshot("sap", dia(-1), { data: dia(-1) })
    // uma data muito à frente faria os dias recentes parecerem velhos
    await a.gravarSnapshot("sap", "2099-12-31", { data: "2099-12-31" })
    expect(await a.historico("sap")).toEqual([dia(-2), dia(-1), "2099-12-31"])
    expect(await fs.readdir(path.join(r, "integracoes", "sap"))).toEqual(expect.arrayContaining([`${dia(-2)}.json`, `${dia(-1)}.json`]))
    await fs.rm(r, { recursive: true, force: true })
  })
})

let raiz
let armazem

// 10/12/2026: o teto de 50 ms do disco é testado à parte ("memória primeiro", que volta ao teto normal); nos
// outros a resposta tem que ser a do disco, mesmo com a máquina ocupada na rodada completa
beforeEach(() => definirLimiteDisco(10000))
afterEach(() => definirLimiteDisco())

beforeEach(async () => {
  raiz = await fs.mkdtemp(path.join(os.tmpdir(), "central-"))
  armazem = criarArmazem(raiz)
})

afterEach(async () => {
  await fs.rm(raiz, { recursive: true, force: true })
})

describe("armazém JSON", () => {
  it("cria um arquivo por registro, com id e carimbos", async () => {
    const r = await armazem.salvar("projetos", { nome: "A" })
    expect(r.id).toMatch(/^p_[a-z0-9]+$/)
    expect(r.criadoEm).toBe(r.atualizadoEm)
    const noDisco = JSON.parse(await fs.readFile(path.join(raiz, "projetos", `${r.id}.json`), "utf8"))
    expect(noDisco.nome).toBe("A")
  })

  it("não deixa .tmp para trás", async () => {
    await armazem.salvar("tarefas", { titulo: "x" })
    const nomes = await fs.readdir(path.join(raiz, "tarefas"))
    expect(nomes.every(n => n.endsWith(".json"))).toBe(true)
  })

  it("atualiza quando a versão confere e mantém criadoEm", async () => {
    const r = await armazem.salvar("projetos", { nome: "A" })
    await new Promise(ok => setTimeout(ok, 5))
    const r2 = await armazem.salvar("projetos", { ...r, nome: "B" }, r.atualizadoEm)
    expect(r2.nome).toBe("B")
    expect(r2.criadoEm).toBe(r.criadoEm)
    expect(r2.atualizadoEm).not.toBe(r.atualizadoEm)
  })

  it("acusa conflito quando outro PC salvou depois", async () => {
    const r = await armazem.salvar("projetos", { nome: "A" })
    await new Promise(ok => setTimeout(ok, 5))
    await armazem.salvar("projetos", { ...r, nome: "do outro PC" }, r.atualizadoEm)
    await expect(armazem.salvar("projetos", { ...r, nome: "meu" }, r.atualizadoEm)).rejects.toBeInstanceOf(ErroConflito)
    expect((await armazem.obter("projetos", r.id)).nome).toBe("do outro PC")
  })

  it("separa cópias de conflito do OneDrive e JSON quebrado", async () => {
    const r = await armazem.salvar("projetos", { nome: "A" })
    await fs.writeFile(path.join(raiz, "projetos", `${r.id}-NOTEBOOK.json`), JSON.stringify({ ...r, nome: "cópia" }))
    await fs.writeFile(path.join(raiz, "projetos", "p_quebrado.json"), "{ nao e json")
    const { registros, conflitos } = await armazem.listar("projetos")
    expect(registros.map(x => x.nome)).toEqual(["A"])
    expect(conflitos.map(c => c.arquivo).sort()).toEqual([`${r.id}-NOTEBOOK.json`, "p_quebrado.json"])
  })

  it("remove para a lixeira", async () => {
    const r = await armazem.salvar("notas", { titulo: "n" })
    await armazem.remover("notas", r.id)
    expect(await armazem.obter("notas", r.id)).toBeNull()
    const naLixeira = await fs.readdir(path.join(raiz, "_lixeira", "notas"))
    expect(naLixeira.filter(n => n.startsWith(`${r.id}.`) && n.endsWith(".json"))).toHaveLength(1)
  })

  it("restaura da lixeira a cópia mais nova (Desfazer da exclusão)", async () => {
    const r = await armazem.salvar("tarefas", { titulo: "x" })
    await armazem.remover("tarefas", r.id)
    expect(await armazem.obter("tarefas", r.id)).toBeNull()
    expect((await armazem.restaurar("tarefas", r.id)).titulo).toBe("x")
    expect((await armazem.obter("tarefas", r.id)).titulo).toBe("x")
    expect(await armazem.restaurar("tarefas", r.id)).toBeNull() // já está de volta
    expect(await armazem.restaurar("tarefas", "t_naoexiste")).toBeNull()
  })

  it("null apaga o campo (é como o cliente tira um campo do registro)", async () => {
    const r = await armazem.salvar("projetos", { nome: "A", area: "Geral", budget: 10 })
    const r2 = await armazem.salvar("projetos", { ...r, area: null }, r.atualizadoEm)
    expect("area" in r2).toBe(false)
    expect(r2.budget).toBe(10)
    expect("area" in (await armazem.obter("projetos", r.id))).toBe(false)
  })

  it("lixeira lista o que foi excluído e limparLixeira apaga só o antigo", async () => {
    const a = await armazem.salvar("tarefas", { titulo: "velha" })
    const b = await armazem.salvar("tarefas", { titulo: "nova" })
    await armazem.remover("tarefas", a.id)
    await new Promise(ok => setTimeout(ok, 5))
    await armazem.remover("tarefas", b.id)
    const lista = await armazem.lixeira("tarefas")
    expect(lista.map(x => x.registro.titulo)).toEqual(["nova", "velha"]) // mais recente primeiro
    expect(lista[0]).toMatchObject({ id: b.id })
    expect(Date.parse(lista[0].excluidoEm)).toBeGreaterThan(Date.parse(lista[1].excluidoEm))
    expect(await armazem.limparLixeira(90, Date.now() + 10 * 86400000)).toBe(0) // daqui a 10 dias ainda não venceram
    expect(await armazem.limparLixeira(0, Date.now() + 1000)).toBe(2) // prazo zero: vai tudo
    expect(await armazem.lixeira("tarefas")).toEqual([])
  })

  it("guarda a versão anterior de cada gravação em _versoes (as 20 últimas)", async () => {
    const r = await armazem.salvar("projetos", { nome: "A" })
    expect(await armazem.versoesDe("projetos", r.id)).toEqual([])
    await new Promise(ok => setTimeout(ok, 5))
    const r2 = await armazem.salvar("projetos", { ...r, nome: "B" }, r.atualizadoEm)
    await new Promise(ok => setTimeout(ok, 5))
    await armazem.salvar("projetos", { ...r2, nome: "C" }, r2.atualizadoEm)
    const v = await armazem.versoesDe("projetos", r.id)
    // a lista vem sem os registros (só nome da cópia e tamanho): cada um é lido sob pedido em versaoDe
    expect(v.every(x => !("registro" in x) && typeof x.versao === "string" && x.tamanho > 0)).toBe(true)
    const nomes = []
    for (const x of v) nomes.push((await armazem.versaoDe("projetos", r.id, x.versao)).nome)
    expect(nomes).toEqual(["B", "A"])
  })

  it("versaoDe: devolve null para cópia que não existe e recusa nome de versão com caminho", async () => {
    const r = await armazem.salvar("projetos", { nome: "A" })
    expect(await armazem.versaoDe("projetos", r.id, "2026-01-01T00-00-00-000Z")).toBeNull()
    await expect(armazem.versaoDe("projetos", r.id, "../../projetos/x")).rejects.toThrow(/inválid/)
  })

  it("não regrava snapshot igual com menos de 1 h (poupa o OneDrive) e regrava quando muda", async () => {
    const dia = { data: "2026-10-23", coletadoEm: "2026-10-23T10:00:00Z", ok: true, emails: [1], agenda: [] }
    expect(await armazem.gravarSnapshot("outlook", "2026-10-23", dia)).toEqual({ gravado: true })
    const antes = (await fs.stat(path.join(raiz, "integracoes", "outlook", "ultimo.json"))).mtimeMs
    expect((await armazem.gravarSnapshot("outlook", "2026-10-23", { ...dia, coletadoEm: "2026-10-23T10:05:00Z" })).gravado).toBe(false)
    expect((await fs.stat(path.join(raiz, "integracoes", "outlook", "ultimo.json"))).mtimeMs).toBe(antes)
    expect((await armazem.gravarSnapshot("outlook", "2026-10-23", { ...dia, emails: [1, 2] })).gravado).toBe(true)
    expect((await armazem.snapshot("outlook")).emails).toEqual([1, 2])
  })

  it("compacta snapshots com mais de 7 dias e continua lendo e listando", async () => {
    await armazem.gravarSnapshot("sap", "2026-09-01", { data: "2026-09-01", ok: true, peps: [{ pep: "X" }], rcs: [] })
    await armazem.gravarSnapshot("sap", "2026-10-23", { data: "2026-10-23", ok: true, peps: [], rcs: [] })
    const nomes = await fs.readdir(path.join(raiz, "integracoes", "sap"))
    expect(nomes).toContain("2026-09-01.json.gz")
    expect(nomes).not.toContain("2026-09-01.json")
    expect(await armazem.historico("sap")).toEqual(["2026-09-01", "2026-10-23"])
    expect((await armazem.snapshot("sap", "2026-09-01")).peps).toEqual([{ pep: "X" }])
  })

  it("versões por fonte: só a fonte gravada muda", async () => {
    await armazem.gravarSnapshot("sap", "2026-10-23", { data: "2026-10-23", ok: true, peps: [], rcs: [] })
    const v1 = await armazem.versoes()
    expect(v1["integracoes:sap"]).toBeGreaterThan(0)
    expect(v1["integracoes:zeev"]).toBe(0)
    await new Promise(ok => setTimeout(ok, 20))
    await armazem.gravarSnapshot("zeev", "2026-10-23", { data: "2026-10-23", ok: true, solicitacoes: [], tarefas: [] })
    const v2 = await armazem.versoes()
    expect(v2["integracoes:sap"]).toBe(v1["integracoes:sap"])
    expect(v2["integracoes:zeev"]).toBeGreaterThan(0)
  })

  it("aponta cópias de conflito do OneDrive nos snapshots", async () => {
    await armazem.gravarSnapshot("zeev", "2026-10-23", { data: "2026-10-23", ok: true, solicitacoes: [], tarefas: [] })
    await fs.writeFile(path.join(raiz, "integracoes", "zeev", "ultimo-NOTEBOOK.json"), "{}")
    expect((await armazem.status()).conflitos).toEqual([{ fonte: "zeev", arquivo: "ultimo-NOTEBOOK.json" }])
  })

  it("recusa coleção, id e fonte inválidos", async () => {
    await expect(armazem.listar("../etc")).rejects.toBeInstanceOf(ErroValidacao)
    await expect(armazem.obter("projetos", "../../x")).rejects.toBeInstanceOf(ErroValidacao)
    await expect(armazem.snapshot("outra")).rejects.toBeInstanceOf(ErroValidacao)
  })

  it("grava snapshot do dia e o último, e lista o histórico", async () => {
    await armazem.gravarSnapshot("sap", "2026-10-20", { data: "2026-10-20", ok: true, peps: [], rcs: [] })
    await armazem.gravarSnapshot("sap", "2026-10-21", { data: "2026-10-21", ok: true, peps: [], rcs: [] })
    expect((await armazem.snapshot("sap")).data).toBe("2026-10-21")
    expect(await armazem.historico("sap")).toEqual(["2026-10-20", "2026-10-21"])
    const st = await armazem.status()
    expect(st.fontes.sap.data).toBe("2026-10-21")
    expect(st.fontes.zeev).toBeNull()
  })

  it("versões: chamadas simultâneas dividem o mesmo cálculo e a gravação invalida o cache", async () => {
    const [a, b] = await Promise.all([armazem.versoes(), armazem.versoes()])
    expect(a).toBe(b)
    await new Promise(ok => setTimeout(ok, 20))
    await armazem.salvar("notas", { texto: "y" })
    const c = await armazem.versoes()
    expect(c).not.toBe(a)
    expect(c.notas).toBeGreaterThan(a.notas)
  })

  it("versões mudam quando um arquivo muda", async () => {
    const v1 = await armazem.versoes()
    await new Promise(ok => setTimeout(ok, 20))
    await armazem.salvar("tarefas", { titulo: "x" })
    const v2 = await armazem.versoes()
    expect(v2.tarefas).toBeGreaterThan(v1.tarefas)
    expect(v2.projetos).toBe(v1.projetos)
  })

  it("coleções em memória: a segunda leitura não relê o disco e um arquivo gravado por fora aparece", async () => {
    const r = await armazem.salvar("tarefas", { titulo: "a" })
    const l1 = await armazem.listar("tarefas")
    const v1 = (await armazem.versoes()).tarefas
    // prova por identidade: sem mudança no disco, o mesmo objeto volta
    const l2 = await armazem.listar("tarefas")
    expect(l2.registros[0]).toBe(l1.registros[0])
    expect((await armazem.versoes()).tarefas).toBe(v1)
    // outro PC (via OneDrive) grava um arquivo novo: muda o mtime da pasta, a coleção é relida
    await new Promise(ok => setTimeout(ok, 20))
    await fs.writeFile(path.join(raiz, "tarefas", "t_dooutropc.json"), JSON.stringify({ id: "t_dooutropc", titulo: "b" }))
    const l3 = await armazem.listar("tarefas")
    expect(l3.registros.map(x => x.titulo).sort()).toEqual(["a", "b"])
    expect(l3.registros.find(x => x.id === r.id)).toBe(l1.registros[0]) // o que não mudou não foi relido
    expect((await armazem.versoes()).tarefas).toBeGreaterThan(v1)
  })

  it("com vigia: edição no lugar (sem renomear) é vista", async () => {
    const a = criarArmazem(raiz, { vigiar: true })
    try {
      const r = await a.salvar("notas", { texto: "antes" })
      expect((await a.listar("notas")).registros[0].texto).toBe("antes")
      await fs.writeFile(path.join(raiz, "notas", `${r.id}.json`), JSON.stringify({ ...r, texto: "depois" }))
      let visto = ""
      for (let i = 0; i < 60 && visto !== "depois"; i++) {
        await new Promise(ok => setTimeout(ok, 50))
        visto = (await a.listar("notas")).registros[0].texto
      }
      expect(visto).toBe("depois")
    } finally {
      a.fechar()
    }
  })

  it("snapshot 'ultimo' fica em memória e é relido quando o arquivo muda", async () => {
    await armazem.gravarSnapshot("zeev", "2026-10-23", { data: "2026-10-23", ok: true, solicitacoes: [1], tarefas: [] })
    const s1 = await armazem.snapshot("zeev")
    expect(await armazem.snapshot("zeev")).toBe(s1)
    await new Promise(ok => setTimeout(ok, 20))
    await armazem.gravarSnapshot("zeev", "2026-10-23", { data: "2026-10-23", ok: true, solicitacoes: [1, 2], tarefas: [] })
    expect((await armazem.snapshot("zeev")).solicitacoes).toEqual([1, 2])
  })
})

// 25/10/2026: a tela ficava em "Carregando" por 4+ s esperando o disco do OneDrive em rotas que já tinham cópia em memória.
describe("memória primeiro: o disco lento não segura a resposta", () => {
  beforeEach(() => definirLimiteDisco())
  const hojeLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
  const diaRelativo = n => { const d = new Date(Date.now() + n * 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }

  it("comLimite devolve a reserva no teto quando o disco não responde, conta a queda e não conta quando o disco respondeu", async () => {
    const antes = discoLento().lentoUltimos5min
    const t0 = Date.now()
    expect(await comLimite(new Promise(() => {}), "reserva")).toBe("reserva")
    const levou = Date.now() - t0
    expect(levou).toBeGreaterThanOrEqual(LIMITE_DISCO_MS - 10)
    expect(levou).toBeLessThan(400)
    expect(discoLento().lentoUltimos5min).toBe(antes + 1)
    expect(discoLento().ultimo).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(await comLimite(Promise.resolve(1), 2)).toBe(1)
    await new Promise(ok => setTimeout(ok, LIMITE_DISCO_MS + 30)) // o relógio da corrida já passou: nada a mais foi contado
    expect(discoLento().lentoUltimos5min).toBe(antes + 1)
    expect(discoLento(Date.now() + 301000).lentoUltimos5min).toBe(0) // quedas com mais de 5 min saem da conta
  })

  it("snapshot de data passada fica em memória (nunca muda); o de hoje é relido do disco", async () => {
    // dia passado recente: a poda (pela data do servidor) ainda não compactou
    const antes = diaRelativo(-2)
    await armazem.gravarSnapshot("sap", antes, { data: antes, ok: true, peps: [{ pep: "A" }], rcs: [] })
    const s1 = await armazem.snapshot("sap", antes)
    await fs.rm(path.join(raiz, "integracoes", "sap", `${antes}.json`))
    expect(await armazem.snapshot("sap", antes)).toBe(s1)
    const hoje = hojeLocal()
    await armazem.gravarSnapshot("sap", hoje, { data: hoje, ok: true, peps: [{ pep: "B" }], rcs: [] })
    expect((await armazem.snapshot("sap", hoje)).peps).toEqual([{ pep: "B" }])
    await fs.rm(path.join(raiz, "integracoes", "sap", `${hoje}.json`))
    expect(await armazem.snapshot("sap", hoje)).toBeNull()
  })

  it("historico e status veem o que entra na pasta (mtime da pasta) e status informa o disco", async () => {
    await armazem.gravarSnapshot("zeev", "2026-10-22", { data: "2026-10-22", ok: true, solicitacoes: [], tarefas: [] })
    expect(await armazem.historico("zeev")).toEqual(["2026-10-22"])
    await new Promise(ok => setTimeout(ok, 20))
    await fs.writeFile(path.join(raiz, "integracoes", "zeev", "2026-10-21.json"), JSON.stringify({ data: "2026-10-21" }))
    expect(await armazem.historico("zeev")).toEqual(["2026-10-21", "2026-10-22"])
    const st = await armazem.status()
    expect(st.fontes.zeev.data).toBe("2026-10-22")
    expect(st.conflitos).toEqual([])
    expect(typeof st.disco.lentoUltimos5min).toBe("number")
    // segunda chamada: o resultado guardado serve de reserva e continua igual
    expect((await armazem.status()).fontes.zeev.data).toBe("2026-10-22")
  })

  it("aquecer lê coleções, últimos, status e o snapshot anterior das fontes do painel 'O que mudou'", async () => {
    // dias recentes: a poda (pela data do servidor) ainda não compactou
    const [d1, d2] = [diaRelativo(-2), diaRelativo(-1)]
    await armazem.gravarSnapshot("zeev", d1, { data: d1, ok: true, solicitacoes: [1], tarefas: [] })
    await armazem.gravarSnapshot("zeev", d2, { data: d2, ok: true, solicitacoes: [1, 2], tarefas: [] })
    await armazem.gravarSnapshot("outlook", d2, { data: d2, ok: true, emails: [], agenda: [] })
    const r = await armazem.aquecer()
    expect(r.anteriores).toBe(1) // só o Zeev tem anterior (o Outlook não entra no painel)
    expect(typeof r.ms).toBe("number")
    await fs.rm(path.join(raiz, "integracoes", "zeev", `${d1}.json`))
    expect((await armazem.snapshot("zeev", d1)).solicitacoes).toEqual([1]) // já estava em memória
  })
})
