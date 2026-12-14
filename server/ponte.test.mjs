// Ponte PC e nuvem, lado da nuvem: chave (só o hash fica) e tópico da campainha, fila de pedidos em
// disco, campainha (ntfy) a cada pedido novo e recebimento do snapshot que o PC coletou.
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { ACOES_PONTE, FONTES_PONTE, FONTES_RESERVA, LIMITE_PEDIDOS_VIVOS, PC_PAROU, PRAZO_PEDIDO_MS, PRAZO_PEGAR_MS, RESPOSTA_GRANDE, SEM_CONEXAO_PC, criarPonte, ehDaPonte, fonteDaTarefa } from "./ponte.mjs"

const pastas = () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-ponte-"))
  return { local: path.join(tmp, "local"), dados: path.join(tmp, "dados") }
}
/** Relógio de mentira: avança só quando o teste manda. */
const relogio = (inicio = Date.parse("2026-11-30T12:00:00Z")) => {
  let t = inicio
  const agora = () => t
  agora.passar = ms => { t += ms }
  return agora
}
/** Campainha de mentira: guarda os toques (nenhum teste toca o ntfy de verdade). */
const campainha = ({ falhar = false } = {}) => {
  const toques = []
  const tocar = async url => { toques.push(url); if (falhar) throw new Error("sem rede") }
  return { toques, tocar }
}
/** Ponte de teste: pastas novas, campainha de mentira e o que mais o teste passar. */
const nova = (extra = {}) => criarPonte({ ...pastas(), tocar: campainha().tocar, ...extra })
/** Data local (fuso do servidor) deslocada em dias. */
const diaLocal = (dias = 0) => { const d = new Date(Date.now() + dias * 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
const espera = ms => new Promise(r => setTimeout(r, ms))

describe("fontes que vão pela ponte", () => {
  it("SAP e as partes dele, Outlook e demandas (reserva); as outras rodam na nuvem", () => {
    expect(FONTES_PONTE).toEqual(["sap", "outlook", "cronogramas", "arquivos"])
    expect(FONTES_RESERVA).toEqual(["demandas"])
    // prévia, termo e arquivo do GreenDocs e a validação do Zeev saíram do PC (14/12/2026)
    for (const a of ["greendocs:previa", "greendocs:termo", "greendocs:arquivo", "zeev:validar", "zeev:visita-validar"]) expect(ACOES_PONTE).not.toContain(a)
    for (const a of ["demandas:criar", "greendocs:baixar", "zeev:preencher", "zeev:visita-preencher", "sap:abrir"]) expect(ACOES_PONTE).toContain(a)
    for (const t of ["sap", "sap-rcs", "sap-budget", "sap-projeto:p_1", "rc:1012345678", "pedido:4500000001", "outlook", "demandas"]) expect(ehDaPonte(t), t).toBe(true)
    for (const t of ["greendocs", "alocados", "engv10", "status", "gd-projeto:p_1", "rainbow-contrato:4699990001", "rainbow-consulta:0123456789ab", "tudo", "web", "rapido", "sap-rodada", "", undefined]) expect(ehDaPonte(t), String(t)).toBe(false)
    expect(fonteDaTarefa("sap-rcs")).toBe("sap")
    expect(fonteDaTarefa("rc:1012345678")).toBe("sap")
    expect(fonteDaTarefa("demandas")).toBe("demandas")
    expect(fonteDaTarefa("greendocs")).toBeNull()
  })

  it("Zeev e Rainbow rodam direto na nuvem (decisão do usuário): não são tarefa da ponte", () => {
    for (const t of ["zeev", "rainbow"]) {
      expect(ehDaPonte(t), t).toBe(false)
      expect(fonteDaTarefa(t), t).toBeNull()
    }
  })
})

describe("chave da ponte e tópico da campainha", () => {
  it("gerados juntos: só o hash da chave vai para o disco (o tópico fica, a nuvem precisa dele para tocar)", async () => {
    const { local, dados } = pastas()
    const ponte = criarPonte({ local, dados, tocar: campainha().tocar })
    expect(ponte.temChave()).toBe(false)
    expect(ponte.conferirChave("qualquer")).toBe(false) // sem chave gerada, nada confere
    expect(ponte.desviar("sap")).toBe(false) // sem chave, a fonte roda onde está
    const { chave, topico } = await ponte.gerarChave()
    expect(chave).toMatch(/^[A-Za-z0-9_-]{43}$/) // 32 bytes em base64url
    expect(topico).toMatch(/^[A-Za-z0-9_-]{32,}$/)
    expect(topico).not.toBe(chave)
    expect(ponte.temChave()).toBe(true)
    expect(ponte.desviar("sap")).toBe(true)
    expect(ponte.desviar("greendocs")).toBe(false)
    const noDisco = fs.readdirSync(local).map(n => fs.readFileSync(path.join(local, n), "utf8")).join("\n")
    expect(noDisco).not.toContain(chave)
    expect(noDisco).toContain(crypto.createHash("sha256").update(chave).digest("hex"))
    expect(noDisco).toContain(topico)
    expect(ponte.conferirChave(chave)).toBe(true)
    // outra instância (servidor reiniciado) lê o hash e o tópico do disco
    expect(criarPonte({ local, dados }).conferirChave(chave)).toBe(true)
    // o tópico nunca sai no estado
    expect(JSON.stringify(ponte.estado())).not.toContain(topico)
  })

  it("errada, vazia, com espaço, de outro tipo ou de outro ambiente: recusada", async () => {
    const ponte = nova()
    const { chave } = await ponte.gerarChave()
    const { chave: outra } = await nova().gerarChave()
    for (const ruim of ["", " ", `${chave} `, ` ${chave}`, chave.slice(1), `${chave}x`, outra, null, undefined, 42, { chave }]) {
      expect(ponte.conferirChave(ruim), JSON.stringify(ruim)).toBe(false)
    }
  })

  it("gerar de novo invalida a anterior e troca o tópico", async () => {
    const ponte = nova()
    const velha = await ponte.gerarChave()
    const nova2 = await ponte.gerarChave()
    expect(nova2.chave).not.toBe(velha.chave)
    expect(nova2.topico).not.toBe(velha.topico)
    expect(ponte.conferirChave(velha.chave)).toBe(false)
    expect(ponte.conferirChave(nova2.chave)).toBe(true)
  })
})

describe("campainha (ntfy)", () => {
  it("pedido novo toca <ntfy>/<tópico> uma vez; o segundo clique (mesmo pedido) não toca", async () => {
    const c = campainha()
    const ponte = criarPonte({ ...pastas(), tocar: c.tocar, ntfy: "https://ntfy.exemplo.test" })
    const { topico } = await ponte.gerarChave()
    ponte.enfileirar("sap")
    ponte.enfileirar("sap")
    await espera(10)
    expect(c.toques).toEqual([`https://ntfy.exemplo.test/${topico}`])
    ponte.enfileirar("demandas")
    await espera(10)
    expect(c.toques).toHaveLength(2)
  })

  it("clique em pedido já rodando toca de novo (o PC confere e solta pedido preso), sem criar outro", async () => {
    const c = campainha()
    const ponte = criarPonte({ ...pastas(), tocar: c.tocar })
    await ponte.gerarChave()
    const p = ponte.enfileirar("sap")
    ponte.proximo()
    const de_novo = ponte.enfileirar("sap")
    await espera(10)
    expect(de_novo.id).toBe(p.id)
    expect(c.toques).toHaveLength(2)
  })

  it("a campainha padrão manda só a palavra 'pedido', sem seguir redirecionamento", async () => {
    const chamadas = []
    const fetch = async (url, op) => { chamadas.push({ url, op }); return new Response("{}") }
    const ponte = criarPonte({ ...pastas(), fetch })
    const { topico } = await ponte.gerarChave()
    ponte.enfileirar("outlook")
    await espera(10)
    expect(chamadas).toHaveLength(1)
    expect(chamadas[0].url).toBe(`https://ntfy.sh/${topico}`)
    expect(chamadas[0].op).toMatchObject({ method: "POST", body: "pedido", redirect: "error" })
  })

  it("campainha que falha não impede o pedido e vai ao log uma vez só", async () => {
    const logs = []
    const ponte = criarPonte({ ...pastas(), tocar: campainha({ falhar: true }).tocar, logar: (n, o, m) => logs.push(m) })
    const { topico } = await ponte.gerarChave()
    expect(ponte.enfileirar("sap").situacao).toBe("pendente")
    ponte.enfileirar("demandas")
    ponte.enfileirar("outlook")
    await espera(20)
    expect(logs.filter(l => /campainha/.test(l))).toHaveLength(1)
    expect(logs.join("\n")).not.toContain(topico)
  })
})

describe("fila de pedidos", () => {
  it("dois cliques seguidos: um pedido só (pendente ou rodando)", () => {
    const ponte = nova({ agora: relogio() })
    const a = ponte.enfileirar("sap")
    const b = ponte.enfileirar("sap")
    expect(b.id).toBe(a.id)
    expect(ponte.estado().pedidos.filter(p => p.tarefa === "sap")).toHaveLength(1)
    expect(ponte.proximo().id).toBe(a.id) // agora rodando no PC
    expect(ponte.enfileirar("sap").id).toBe(a.id)
    // outra tarefa é outro pedido
    expect(ponte.enfileirar("outlook").id).not.toBe(a.id)
  })

  it("no máximo 30 pedidos vivos: o seguinte é recusado com 429", () => {
    const ponte = nova({ agora: relogio() })
    expect(LIMITE_PEDIDOS_VIVOS).toBe(30)
    for (let i = 0; i < 30; i++) ponte.enfileirar(`rc:10000000${String(i).padStart(2, "0")}`)
    expect(() => ponte.enfileirar("sap")).toThrow(expect.objectContaining({ status: 429, message: "Muitos pedidos na fila" }))
    // o mesmo pedido de novo (dois cliques) continua valendo
    expect(ponte.enfileirar("rc:1000000000").situacao).toBe("pendente")
  })

  it("proximo entrega o mais antigo, marca rodando e registra quando o PC foi visto", () => {
    const agora = relogio()
    const ponte = nova({ agora })
    expect(ponte.estado().pcVistoEm).toBeNull()
    ponte.enfileirar("sap")
    agora.passar(1000)
    ponte.enfileirar("demandas")
    agora.passar(1000)
    const p = ponte.proximo()
    expect(p).toEqual({ id: expect.any(String), tarefa: "sap" })
    expect(ponte.estado().pcVistoEm).toBe(new Date(agora()).toISOString())
    expect(ponte.proximo().tarefa).toBe("demandas")
    expect(ponte.proximo()).toBeNull()
    expect(ponte.estado().pedidos.map(x => x.situacao)).toEqual(["rodando", "rodando"])
  })

  it("concluir: ok ou erro com mensagem; id desconhecido devolve null", () => {
    const ponte = nova({ agora: relogio() })
    ponte.enfileirar("sap")
    ponte.enfileirar("demandas")
    const a = ponte.proximo()
    const b = ponte.proximo()
    expect(ponte.concluir(a.id, { ok: true }).situacao).toBe("ok")
    expect(ponte.concluir(b.id, { ok: false, erro: "sem login" })).toMatchObject({ situacao: "erro", erro: "sem login" })
    expect(ponte.concluir("nao-existe", { ok: true })).toBeNull()
    expect(ponte.concluir(a.id, { ok: true })).toBeNull() // já concluído
    // depois de concluído, um clique novo abre outro pedido
    expect(ponte.enfileirar("sap").id).not.toBe(a.id)
  })

  it("PC desligado no meio: o pedido rodando expira em 2 h com mensagem e não prende a fila", () => {
    const agora = relogio()
    const ponte = nova({ agora })
    const p = ponte.enfileirar("sap")
    ponte.proximo()
    agora.passar(PRAZO_PEDIDO_MS - 1000)
    expect(ponte.estado().pedidos[0].situacao).toBe("rodando")
    agora.passar(2000)
    const expirado = ponte.estado().pedidos[0]
    expect(expirado.situacao).toBe("erro")
    expect(expirado.erro).toMatch(/2 h/)
    // um clique novo vira um pedido novo, e o atrasado que chegar depois não reabre nada
    expect(ponte.enfileirar("sap").id).not.toBe(p.id)
    expect(ponte.concluir(p.id, { ok: true })).toBeNull()
  })

  it("pedido que o PC não pega em 60 s: cancelado com 'Sem conexão com o PC', e o botão mostra isso", () => {
    const agora = relogio()
    const ponte = nova({ agora })
    expect(PRAZO_PEGAR_MS).toBe(60000)
    expect(SEM_CONEXAO_PC).toBe("Sem conexão com o PC: ele está desligado ou sem internet")
    ponte.enfileirar("outlook")
    agora.passar(59000)
    expect(ponte.estadosDasTarefas().outlook.estado).toBe("ponte")
    agora.passar(2000)
    expect(ponte.estadosDasTarefas().outlook).toMatchObject({ estado: "erro", motivo: SEM_CONEXAO_PC })
    expect(ponte.proximo()).toBeNull()
    expect(ponte.estado().pedidos[0]).toMatchObject({ situacao: "erro", erro: SEM_CONEXAO_PC })
  })

  it("resposta do GET perdida: o PC não reporta o id; passados 30 s da entrega, o pedido cai e um clique novo abre outro", () => {
    const agora = relogio()
    const ponte = nova({ agora })
    const p = ponte.enfileirar("sap")
    expect(ponte.proximo([]).id).toBe(p.id) // a resposta se perdeu: o PC nunca soube deste id
    agora.passar(15000)
    expect(ponte.proximo([])).toBeNull()
    expect(ponte.estado().pedidos[0].situacao).toBe("rodando") // só 15 s: ainda pode ser corrida
    agora.passar(16000)
    expect(ponte.proximo([])).toBeNull()
    expect(ponte.estado().pedidos[0]).toMatchObject({ situacao: "erro", erro: PC_PAROU })
    expect(PC_PAROU).toBe("O PC parou de coletar (reiniciou ou perdeu a conexão)")
    expect(ponte.enfileirar("sap").id).not.toBe(p.id)
  })

  it("PC reiniciou no meio da coleta: a primeira consulta sem o id derruba o pedido; o que ele reporta fica", () => {
    const agora = relogio()
    const ponte = nova({ agora })
    const sap = ponte.enfileirar("sap")
    const demandas = ponte.enfileirar("demandas")
    ponte.proximo([])
    ponte.proximo([sap.id])
    agora.passar(5 * 60000)
    ponte.proximo([demandas.id]) // reiniciou: o sap sumiu, o demandas ele ainda roda
    const porTarefa = Object.fromEntries(ponte.estado().pedidos.map(x => [x.tarefa, x]))
    expect(porTarefa.sap).toMatchObject({ situacao: "erro", erro: PC_PAROU })
    expect(porTarefa.demandas.situacao).toBe("rodando")
    // consulta sem a lista (uso interno, sem o PC dizer nada) não derruba ninguém
    agora.passar(60000)
    ponte.proximo()
    expect(ponte.estado().pedidos.find(x => x.tarefa === "demandas").situacao).toBe("rodando")
  })

  it("cancelar tira o pendente e também o que já está no PC (07/12/2026); 'tudo' só os pendentes", () => {
    const ponte = nova({ agora: relogio() })
    ponte.enfileirar("sap")
    ponte.enfileirar("demandas")
    ponte.proximo() // sap foi para o PC
    expect(ponte.cancelar("tudo")).toBe(true) // demandas, pendente
    expect(ponte.estado().pedidos.find(x => x.tarefa === "sap").situacao).toBe("rodando")
    expect(ponte.cancelar("sap")).toBe(true)
    expect(ponte.cancelar("sap")).toBe(false)
    expect(ponte.estadosDasTarefas().sap).toBeUndefined()
    expect(ponte.proximo()).toBeNull()
  })

  it("a fila fica no disco: o servidor que reinicia continua de onde estava", async () => {
    const p = pastas()
    const agora = relogio()
    const ponte = criarPonte({ ...p, agora, tocar: campainha().tocar })
    const a = ponte.enfileirar("sap")
    await ponte.gravado()
    const depois = criarPonte({ ...p, agora, tocar: campainha().tocar })
    expect(depois.proximo()).toEqual({ id: a.id, tarefa: "sap" })
  })

  it("erro velho de uma parte do SAP some depois de um SAP completo ok; erro novo fica (09/12/2026)", () => {
    const agora = relogio()
    const ponte = nova({ agora })
    ponte.enfileirar("sap-rcs")
    ponte.concluir(ponte.proximo().id, { ok: false, erro: "SAP não foi lido" })
    expect(ponte.estadosDasTarefas()["sap-rcs"]).toMatchObject({ estado: "erro" })
    agora.passar(60000)
    ponte.enfileirar("sap")
    ponte.concluir(ponte.proximo().id, { ok: true })
    expect(ponte.estadosDasTarefas()["sap-rcs"]).toMatchObject({ estado: "ok", alertas: [] })
    // 10/12/2026: clicou em Atualizar, o SAP novo está rodando: o erro velho da parte continua superado
    ponte.enfileirar("sap")
    expect(ponte.estadosDasTarefas().sap.estado).toBe("ponte")
    expect(ponte.estadosDasTarefas()["sap-rcs"]).toMatchObject({ estado: "ok" })
    ponte.proximo()
    expect(ponte.estadosDasTarefas()["sap-rcs"]).toMatchObject({ estado: "ok" })
    ponte.cancelar("sap")
    agora.passar(60000)
    ponte.enfileirar("sap-rcs")
    ponte.concluir(ponte.proximo().id, { ok: false, erro: "falhou de novo" })
    expect(ponte.estadosDasTarefas()["sap-rcs"]).toMatchObject({ estado: "erro", motivo: "falhou de novo" })
  })

  it("estado de cada tarefa para os botões: aguardando, no PC, ok, erro", () => {
    const agora = relogio()
    const ponte = nova({ agora })
    ponte.enfileirar("sap")
    ponte.enfileirar("demandas")
    ponte.enfileirar("outlook")
    expect(ponte.estadosDasTarefas().sap).toMatchObject({ estado: "ponte", ponte: { situacao: "pendente", pcVistoEm: null } })
    const s = ponte.proximo()
    const z = ponte.proximo()
    expect(ponte.estadosDasTarefas().sap).toMatchObject({ estado: "ponte", ponte: { situacao: "rodando" } })
    ponte.concluir(s.id, { ok: true })
    ponte.concluir(z.id, { ok: false, erro: "sem login" })
    ponte.cancelar("outlook")
    const e = ponte.estadosDasTarefas()
    expect(e.sap).toMatchObject({ estado: "ok", inicio: expect.any(String), fim: expect.any(String) })
    expect(e.demandas).toMatchObject({ estado: "erro", motivo: "sem login", alertas: ["sem login"] })
    expect(e.outlook).toBeUndefined() // cancelado: volta ao estado normal do botão
  })
})

describe("recebimento do snapshot", () => {
  const snapshot = () => ({ data: diaLocal(), coletadoEm: new Date().toISOString(), ok: true, erro: null, solicitacoes: [{ id: "1" }], tarefas: [], historico: [] })

  it("grava o ultimo.json e o dia pelo armazém, e os alertas da fonte no rotina.json", async () => {
    const { local, dados } = pastas()
    const ponte = criarPonte({ local, dados, tocar: campainha().tocar })
    fs.mkdirSync(path.join(dados, "integracoes"), { recursive: true })
    fs.writeFileSync(path.join(dados, "integracoes", "rotina.json"), JSON.stringify({ porFonte: { greendocs: ["GreenDocs: lento"], demandas: ["Demandas: velho"] } }))
    const snap = snapshot()
    const r = await ponte.receberSnapshot("demandas", { snapshot: snap, alertas: ["Demandas: sem login"] })
    expect(r.gravado).toBe(true)
    const ultimo = JSON.parse(fs.readFileSync(path.join(dados, "integracoes", "demandas", "ultimo.json"), "utf8"))
    expect(ultimo).toEqual(snap)
    expect(fs.existsSync(path.join(dados, "integracoes", "demandas", `${snap.data}.json`))).toBe(true)
    const rotina = JSON.parse(fs.readFileSync(path.join(dados, "integracoes", "rotina.json"), "utf8"))
    expect(rotina.porFonte).toEqual({ greendocs: ["GreenDocs: lento"], demandas: ["Demandas: sem login"] })
    expect(rotina.alertas).toEqual(["GreenDocs: lento", "Demandas: sem login"]) // na ordem das fontes
    expect(ponte.estado().pcVistoEm).not.toBeNull()
  })

  it("sem alertas no corpo, o rotina.json não é tocado", async () => {
    const { local, dados } = pastas()
    const ponte = criarPonte({ local, dados, tocar: campainha().tocar })
    await ponte.receberSnapshot("sap", { snapshot: { ...snapshot(), peps: [], rcs: [] } })
    expect(fs.existsSync(path.join(dados, "integracoes", "rotina.json"))).toBe(false)
  })

  it("data só de verdade e perto de hoje (de 2 dias atrás a amanhã, no fuso do servidor)", async () => {
    const ponte = nova()
    for (const d of [diaLocal(-2), diaLocal(-1), diaLocal(), diaLocal(1)]) {
      await expect(ponte.receberSnapshot("demandas", { snapshot: { ...snapshot(), data: d } }), d).resolves.toMatchObject({ gravado: expect.any(Boolean) })
    }
    for (const d of [diaLocal(-3), diaLocal(2), "2099-12-31", "1999-01-01", "2026-02-30", "2026-13-01", "2026-00-10", "2026-11-31"]) {
      await expect(ponte.receberSnapshot("demandas", { snapshot: { ...snapshot(), data: d } }), d).rejects.toMatchObject({ status: 400 })
    }
  })

  it("fonte fora da lista, caminho com .., corpo sem snapshot ou com data inválida: recusa sem gravar nada", async () => {
    const { local, dados } = pastas()
    const ponte = criarPonte({ local, dados, tocar: campainha().tocar })
    const snap = snapshot()
    const ruins = [
      ["greendocs", { snapshot: snap }],
      ["..", { snapshot: snap }],
      ["../demandas", { snapshot: snap }],
      ["demandas/..", { snapshot: snap }],
      ["constructor", { snapshot: snap }],
      ["demandas", null],
      ["demandas", []],
      ["demandas", {}],
      ["demandas", { snapshot: [] }],
      ["demandas", { snapshot: "texto" }],
      ["demandas", { snapshot: { ...snap, data: "../../x" } }],
      ["demandas", { snapshot: { ...snap, data: undefined } }],
      ["demandas", { snapshot: snap, alertas: "texto" }],
      ["demandas", { snapshot: snap, alertas: [1, 2] }],
    ]
    for (const [fonte, corpo] of ruins) {
      await expect(ponte.receberSnapshot(fonte, corpo), `${fonte} ${JSON.stringify(corpo)?.slice(0, 60)}`).rejects.toMatchObject({ status: expect.any(Number) })
    }
    expect(fs.existsSync(path.join(dados, "integracoes"))).toBe(false)
  })

  it("snapshot mais velho que o ultimo.json da fonte: 409 sem gravar; o mesmo dia ou mais novo passa", async () => {
    const { local, dados } = pastas()
    const ponte = criarPonte({ local, dados, tocar: campainha().tocar })
    const atual = { ...snapshot(), data: diaLocal() }
    await ponte.receberSnapshot("demandas", { snapshot: atual })
    const arq = path.join(dados, "integracoes", "demandas", "ultimo.json")
    const antes = fs.readFileSync(arq, "utf8")
    await expect(ponte.receberSnapshot("demandas", { snapshot: { ...atual, data: diaLocal(-1), solicitacoes: [] } })).rejects.toMatchObject({ status: 409 })
    expect(fs.readFileSync(arq, "utf8")).toBe(antes)
    expect(fs.existsSync(path.join(dados, "integracoes", "demandas", `${diaLocal(-1)}.json`))).toBe(false)
    await expect(ponte.receberSnapshot("demandas", { snapshot: { ...atual, solicitacoes: [] } })).resolves.toMatchObject({ gravado: true })
    await expect(ponte.receberSnapshot("demandas", { snapshot: { ...atual, data: diaLocal(1) } })).resolves.toMatchObject({ gravado: true })
  })

  it("concluir com erro numa fonte grava a falha dela (fica vermelha na nuvem, o ultimo.json fica)", async () => {
    const { local, dados } = pastas()
    const ponte = criarPonte({ local, dados, tocar: campainha().tocar })
    const snap = snapshot()
    await ponte.receberSnapshot("demandas", { snapshot: snap })
    ponte.enfileirar("demandas")
    const p = ponte.proximo()
    ponte.concluir(p.id, { ok: false, erro: "sem login" })
    await ponte.gravado()
    const falha = JSON.parse(fs.readFileSync(path.join(dados, "integracoes", "demandas", "falha.json"), "utf8"))
    expect(falha.erro).toBe("sem login")
    expect(JSON.parse(fs.readFileSync(path.join(dados, "integracoes", "demandas", "ultimo.json"), "utf8"))).toEqual(snap)
  })
})

describe("ações com dados e resposta (demanda pela nuvem, 02/12/2026)", () => {
  it("o PC recebe os campos, devolve o resultado e a nuvem lê pelo aguardar; dados e resultado não ficam na fila", async () => {
    const { local, dados } = pastas()
    const ponte = criarPonte({ local, dados, tocar: campainha().tocar })
    const { id } = ponte.pedirAcao("demandas:criar", { titulo: "Ajuste de tela", tipo: "melhoria" })
    const p = ponte.proximo([])
    expect(p).toEqual({ id, tarefa: "demandas:criar", carga: { titulo: "Ajuste de tela", tipo: "melhoria" } })
    expect(JSON.stringify(ponte.estado())).not.toContain("Ajuste de tela")
    ponte.concluir(id, { ok: true, resultado: { criada: true, demanda: { codigo: "D-1" } } })
    expect(await ponte.aguardar(id, 1000, 5)).toEqual({ situacao: "ok", resultado: { criada: true, demanda: { codigo: "D-1" } } })
    await ponte.gravado()
    expect(fs.readFileSync(path.join(local, "ponte-fila.json"), "utf8")).not.toContain("Ajuste de tela")
  })

  it("duas demandas iguais não viram um pedido só; ação não aparece nos botões das coletas", () => {
    const ponte = nova()
    expect(ponte.pedirAcao("demandas:criar", { titulo: "a" }).id).not.toBe(ponte.pedirAcao("demandas:criar", { titulo: "a" }).id)
    expect(ponte.estadosDasTarefas()).toEqual({})
  })

  it("erro do PC volta como erro; sem resposta no tempo, null; ação desconhecida ou dados grandes demais, recusa", async () => {
    const ponte = nova()
    const { id } = ponte.pedirAcao("demandas:detalhe", { codigo: "D-9" })
    expect(await ponte.aguardar(id, 30, 5)).toBeNull()
    ponte.proximo([])
    ponte.concluir(id, { ok: false, erro: "Não achei D-9" })
    expect(await ponte.aguardar(id, 1000, 5)).toEqual({ situacao: "erro", erro: "Não achei D-9" })
    expect(() => ponte.pedirAcao("sap", {})).toThrow(/fora da ponte/)
    expect(() => ponte.pedirAcao("demandas:criar", { descricao: "x".repeat(70 * 1024) })).toThrow(/inválidos/)
  })

  it("PC desligado: o pedido não pego em 60 s volta com 'Sem conexão com o PC'", async () => {
    const agora = relogio()
    const ponte = nova({ agora })
    const { id } = ponte.pedirAcao("demandas:sessao", {})
    agora.passar(PRAZO_PEGAR_MS + 1)
    expect(await ponte.aguardar(id, 1000, 5)).toEqual({ situacao: "erro", erro: SEM_CONEXAO_PC })
  })
})

describe("resposta grande de uma ação (02/12/2026: prévia do GreenDocs com 419 KB dava HTTP 413)", () => {
  it("meio MB passa; acima de 8 MB vira erro na hora, sem a tela esperar até o fim", async () => {
    const ponte = nova()
    const { id } = ponte.pedirAcao("demandas:detalhe", { codigo: "D-1" })
    ponte.proximo([])
    const itens = Array.from({ length: 1200 }, (_, i) => ({ item: `324-113-${i}`, titulo: "x".repeat(300) }))
    ponte.concluir(id, { ok: true, resultado: { itens } })
    expect((await ponte.aguardar(id, 1000, 5)).resultado.itens).toHaveLength(1200)

    const b = ponte.pedirAcao("demandas:detalhe", { codigo: "D-1" })
    ponte.proximo([])
    ponte.concluir(b.id, { ok: true, resultado: { texto: "y".repeat(9 * 1024 * 1024) } })
    expect(await ponte.aguardar(b.id, 1000, 5)).toEqual({ situacao: "erro", erro: RESPOSTA_GRANDE })
  })
})

describe("andamento de uma ação longa (barra do Trazer do GreenDocs, 02/12/2026)", () => {
  it("o PC conta o andamento; o projeto acha o último download dele; no fim, a contagem final", async () => {
    const ponte = nova()
    const { id } = ponte.pedirAcao("greendocs:baixar", { projeto: { id: "p_1", pasta: "P" }, docIds: [1, 2, 3, 4] })
    expect(ponte.andamento("greendocs:baixar", "p_1")).toMatchObject({ situacao: "pendente", feitos: 0, total: 4 })
    expect(ponte.progresso(id, { feitos: 1 })).toBe(false) // ainda não está com o PC
    ponte.proximo([])
    expect(ponte.progresso(id, { feitos: 2, falhas: 1, total: 4 })).toBe(true)
    expect(ponte.andamento("greendocs:baixar", "p_1")).toMatchObject({ situacao: "rodando", feitos: 2, falhas: 1, total: 4 })
    expect(ponte.andamento("greendocs:baixar", "p_outro")).toBeNull()
    ponte.concluir(id, { ok: true, resultado: { feitos: [{}, {}, {}], falhas: [{}], pasta: "x" } })
    expect(ponte.andamento("greendocs:baixar", "p_1")).toMatchObject({ situacao: "ok", feitos: 3, falhas: 1, total: 4 })
    expect(JSON.stringify(ponte.estado())).not.toContain("progresso")
  })
})
