import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"

// %TEMP% próprio: as durações gravadas pelo orquestrador não se misturam com as reais
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-teste-"))
process.env.TEMP = process.env.TMP = tmp
process.env.CENTRAL_COFRE = path.join(tmp, "credenciais.json") // não usa o cofre de verdade
process.env.CENTRAL_LOGS = path.join(tmp, "logs")
// dados próprios: o rotina.json e o falha.json que o orquestrador grava não podem cair nos dados reais
process.env.CENTRAL_DADOS = path.join(tmp, "dados")
process.env.CENTRAL_TEMPO_MAX_MIN = "0.1" // 6 s: tarefa que passa disso é encerrada
process.env.CENTRAL_FORCAR_COLETORES = "1" // este PC pode não ter SAP GUI: os passos falsos do teste rodam mesmo assim
const { AVULSAS, AVISO_SEM_MEMORIA, FONTES, TAREFAS, alertaDeMemoria, alertasDaExecucao, ambienteDoColetor, avisoPlataforma, rodadaSoDoPc, definicao, descendentes, estado, fontesDaRodada, inicioDoProcesso, iniciar, interromper, lerLinhas, limparOrfaos, matarArvore, opcoesDoFilho, passosNaPlataforma, quandoTarefaTerminar, semPreRequisito, tabelaProc, tirarDaFila, usarPonte } = await import("./atualizacao.mjs")
const { criarPonte } = await import("./ponte.mjs")

const espera = ms => new Promise(r => setTimeout(r, ms))
/** espera a condição (abrir um processo node leva tempo variável neste PC) */
const aguardar = async (cond, ms = 8000) => { const fim = Date.now() + ms; while (!cond() && Date.now() < fim) await espera(50); return cond() }
const curto = (ms, saida = "") => () => [{ cmd: process.execPath, args: ["-e", `console.log(${JSON.stringify(saida)}); setTimeout(()=>{}, ${ms})`] }]

describe("orquestrador", () => {
  it("lê andamento e alertas das linhas do coletor", () => {
    const e = { alertas: [] }
    lerLinhas("PROGRESSO 3/12 RCs\nALERTA: sessão do Zeev vencida\nALERTA: sessão do Zeev vencida\nqualquer coisa\nETAPA carteira 12345\nETAPA me53n 678", e)
    expect(e.progresso).toEqual({ feito: 3, total: 12, texto: "RCs" })
    expect(e.alertas).toEqual(["sessão do Zeev vencida"])
    expect(e.etapas).toEqual({ carteira: 12345, me53n: 678 })
  })

  it("lê a linha MEDICAO do coletor (medição por etapa, 13/12/2026); JSON quebrado é ignorado", () => {
    const e = { alertas: [] }
    lerLinhas('MEDICAO {"v":1,"totalMs":10,"rede":{"pedidos":3}}\nMEDICAO {quebrado', e)
    expect(e.medicao).toEqual({ v: 1, totalMs: 10, rede: { pedidos: 3 } })
  })

  it("coletor que recomeça (SAP, 08/12/2026): 'ALERTAS ZERADOS' descarta os alertas da tentativa anterior", () => {
    const e = { alertas: [] }
    lerLinhas("ALERTA: o SAP travou\nALERTAS ZERADOS\nALERTA: carteira de A não lida", e)
    expect(e.alertas).toEqual(["carteira de A não lida"])
  })

  it("fora do Windows: passos de pasta do OneDrive saem, SAP e Outlook ficam fora das rodadas e pulam com motivo", () => {
    const zeev = passosNaPlataforma(TAREFAS.zeev.passos(), "linux").map(p => path.basename(String(p.args[0])))
    expect(zeev).toEqual(["zeev-coletar.mjs", "gravar-snapshot.mjs"])
    const gd = passosNaPlataforma(TAREFAS.greendocs.passos(), "linux").map(p => path.basename(String(p.args[0])))
    expect(gd).toEqual(["greendocs-coletar.mjs", "gravar-snapshot.mjs"])
    // no Windows fica tudo como está
    expect(passosNaPlataforma(TAREFAS.zeev.passos(), "win32").length).toBe(4)
    expect(fontesDaRodada("tudo", "win32")).toEqual(FONTES)
    // cronogramas: a pasta da carteira está na rede da empresa, vai com o SAP (PC do trabalho), não na "web" (30/11/2026)
    expect(fontesDaRodada("web", "win32")).toEqual(FONTES.filter(f => f !== "sap" && f !== "cronogramas"))
    expect(fontesDaRodada("sap-rodada", "win32")).toEqual(["sap", "cronogramas"])
    expect(fontesDaRodada("tudo", "linux")).not.toContain("cronogramas")
    // PC com a ponte ligada (13/12/2026): a rodada do PC só coleta o que a ponte manda para a nuvem
    rodadaSoDoPc(() => ["sap", "outlook", "demandas", "cronogramas", "arquivos"])
    try {
      expect(fontesDaRodada("tudo", "win32")).toEqual(FONTES.filter(f => ["sap", "outlook", "demandas", "cronogramas", "arquivos"].includes(f)))
      expect(fontesDaRodada("web", "win32")).toEqual(FONTES.filter(f => ["outlook", "demandas", "arquivos"].includes(f)))
      expect(fontesDaRodada("sap-rodada", "win32")).toEqual(["sap", "cronogramas"])
      rodadaSoDoPc(() => null) // ponte sem chave: rodada inteira, como antes
      expect(fontesDaRodada("tudo", "win32")).toEqual(FONTES)
    } finally { rodadaSoDoPc(null) }
    expect(semPreRequisito("cronogramas", {}, { plataforma: "linux", pastaCronogramas: process.cwd() })).toMatch(/rede interna/)
    expect(semPreRequisito("cronogramas", {}, { plataforma: "win32", pastaCronogramas: path.join(process.cwd(), "pasta-que-nao-existe") })).toMatch(/rede interna/)
    expect(semPreRequisito("cronogramas", {}, { plataforma: "win32", pastaCronogramas: process.cwd() })).toBe("")
    for (const r of ["tudo", "web", "rapido"]) {
      const f = fontesDaRodada(r, "linux")
      expect(f).not.toContain("sap")
      expect(f).not.toContain("outlook")
      expect(f).toContain("zeev")
    }
    expect(fontesDaRodada("sap-rodada", "linux")).toEqual([])
    expect(semPreRequisito("outlook", {}, { sapGui: true, plataforma: "linux" })).toMatch(/só no Windows/)
    expect(semPreRequisito("sap", {}, { sapGui: true, plataforma: "linux" })).toMatch(/só no Windows/)
    expect(semPreRequisito("rc:109999006", {}, { sapGui: true, plataforma: "linux" })).toMatch(/só no Windows/)
    expect(semPreRequisito("zeev", {}, { sapGui: false, plataforma: "linux" })).toBe("")
    expect(semPreRequisito("outlook", {}, { sapGui: true, plataforma: "win32" })).toBe("")
    // uma linha só, na subida
    expect(avisoPlataforma("linux")).toMatch(/SAP/)
    expect(avisoPlataforma("linux")).toMatch(/Outlook/)
    expect(avisoPlataforma("win32")).toBe("")
  })

  it("fora do Windows o coletor sobe num grupo de processos próprio (para matar a árvore inteira)", () => {
    expect(opcoesDoFilho("linux").detached).toBe(true)
    expect(opcoesDoFilho("win32").detached).toBe(false)
    expect(opcoesDoFilho("win32").windowsHide).toBe(true)
  })

  it("lê a tabela de processos do /proc (nome com espaço e parêntese) e acha os descendentes", () => {
    const raiz = path.join(tmp, "proc-falso")
    // campos 3 a 22 do stat: estado, ppid, pgrp, sessão, tty, tpgid, flags, 10 contadores, prioridade, nice, threads, itrealvalue, início
    const stat = (pid, nome, ppid, pgrp) => { fs.mkdirSync(path.join(raiz, String(pid)), { recursive: true }); fs.writeFileSync(path.join(raiz, String(pid), "stat"), `${pid} (${nome}) S ${ppid} ${pgrp} ${pgrp} 0 -1 4194304 1 2 3 4 5 6 7 8 20 0 1 0 ${pid * 10} 1000 50`) }
    stat(100, "node", 1, 100)
    stat(101, "chrome (gpu) x", 100, 101)
    stat(102, "chrome", 101, 101)
    fs.mkdirSync(path.join(raiz, "self"), { recursive: true })
    const t = tabelaProc(raiz)
    expect(t.sort((a, b) => a.pid - b.pid)).toEqual([{ pid: 100, ppid: 1, pgrp: 100, inicio: "1000" }, { pid: 101, ppid: 100, pgrp: 101, inicio: "1010" }, { pid: 102, ppid: 101, pgrp: 101, inicio: "1020" }])
    expect(inicioDoProcesso(101, raiz)).toBe("1010")
    expect(inicioDoProcesso(999, raiz)).toBeNull()
    expect(descendentes(100, t).map(d => d.pid).sort()).toEqual([101, 102])
    expect(tabelaProc(path.join(tmp, "nao-existe"))).toEqual([])
  })

  describe("matar a árvore fora do Windows (grupo de processos)", () => {
    // processos de mentira: o servidor (grupo 50), o coletor (grupo próprio 100, por ser detached),
    // um filho dele e um navegador headless que o Playwright abre no grupo próprio dele (102)
    const montar = ({ obedeceTerm, grupoDoColetor = 100 }) => {
      const vivos = new Map([
        [process.pid, { ppid: 1, pgrp: 50 }],
        [100, { ppid: process.pid, pgrp: grupoDoColetor }],
        [101, { ppid: 100, pgrp: grupoDoColetor }],
        [102, { ppid: 101, pgrp: 102 }],
        [103, { ppid: 102, pgrp: 102 }],
        [200, { ppid: 1, pgrp: 200 }],
      ])
      const chamadas = []
      const alvos = alvo => [...vivos.entries()].filter(([pid, p]) => (alvo < 0 ? p.pgrp === -alvo : pid === alvo)).map(([pid]) => pid)
      const matar = (alvo, sinal) => {
        const quem = alvos(alvo)
        if (!quem.length) { const e = new Error("ESRCH"); e.code = "ESRCH"; throw e }
        if (sinal === 0) return
        chamadas.push(`${alvo} ${sinal}`)
        if (sinal === "SIGKILL" || obedeceTerm) {
          for (const pid of quem) vivos.delete(pid)
          // o coletor que sai bem fecha o navegador que abriu (o Playwright trata o SIGTERM)
          if (obedeceTerm && sinal === "SIGTERM" && quem.includes(100)) { vivos.delete(102); vivos.delete(103) }
        }
      }
      const tabela = () => [...vivos.entries()].map(([pid, p]) => ({ pid, ...p }))
      return { vivos, chamadas, matar, tabela }
    }

    it("coletor pendurado (ignora o SIGTERM): depois da folga, SIGKILL no grupo dele e no do navegador", async () => {
      const m = montar({ obedeceTerm: false })
      await matarArvore(100, { plataforma: "linux", matar: m.matar, tabela: m.tabela, graca: 200 })
      expect(m.chamadas[0]).toBe("-100 SIGTERM")
      expect(m.chamadas).toContain("-100 SIGKILL")
      expect(m.chamadas).toContain("-102 SIGKILL")
      for (const pid of [100, 101, 102, 103]) expect(m.vivos.has(pid), String(pid)).toBe(false)
      expect(m.vivos.has(200)).toBe(true)
      expect(m.vivos.has(process.pid)).toBe(true)
    })

    it("coletor que sai no SIGTERM: nenhum SIGKILL", async () => {
      const m = montar({ obedeceTerm: true })
      const t0 = Date.now()
      await matarArvore(100, { plataforma: "linux", matar: m.matar, tabela: m.tabela, graca: 5000 })
      expect(Date.now() - t0).toBeLessThan(2000)
      expect(m.chamadas).toEqual(["-100 SIGTERM"])
      expect(m.vivos.has(102)).toBe(false)
    })

    it("nunca manda sinal para o grupo do próprio servidor", async () => {
      const m = montar({ obedeceTerm: false, grupoDoColetor: 50 })
      await matarArvore(100, { plataforma: "linux", matar: m.matar, tabela: m.tabela, graca: 200 })
      expect(m.chamadas.some(c => c.startsWith("-50 "))).toBe(false)
      expect(m.vivos.has(process.pid)).toBe(true)
      for (const pid of [100, 101, 102, 103]) expect(m.vivos.has(pid), String(pid)).toBe(false)
    })

    it("pid inválido, 1, 0, negativo ou o do próprio servidor: nenhum sinal", async () => {
      const m = montar({ obedeceTerm: false })
      for (const pid of [0, 1, -5, 1.5, "100", null, undefined, NaN, process.pid]) {
        await matarArvore(pid, { plataforma: "linux", matar: m.matar, tabela: m.tabela, graca: 50 })
      }
      expect(m.chamadas).toEqual([])
    })

    it("nunca sinaliza um ancestral do servidor nem um grupo em que ele esteja", async () => {
      // o servidor (grupo 50) é filho de 40 (grupo 40), que é filho de 30; o coletor está no grupo 40 por engano
      const m = montar({ obedeceTerm: false, grupoDoColetor: 40 })
      m.vivos.set(process.pid, { ppid: 40, pgrp: 50 })
      m.vivos.set(40, { ppid: 30, pgrp: 40 })
      m.vivos.set(30, { ppid: 1, pgrp: 30 })
      await matarArvore(40, { plataforma: "linux", matar: m.matar, tabela: m.tabela, graca: 50 })
      await matarArvore(30, { plataforma: "linux", matar: m.matar, tabela: m.tabela, graca: 50 })
      expect(m.chamadas).toEqual([])
      await matarArvore(100, { plataforma: "linux", matar: m.matar, tabela: m.tabela, graca: 50 })
      expect(m.chamadas.some(c => /^-?(40|30|50) /.test(c) || c.startsWith(`${process.pid} `))).toBe(false)
      expect(m.chamadas.some(c => c.startsWith("-1 "))).toBe(false)
      for (const pid of [process.pid, 40, 30]) expect(m.vivos.has(pid), String(pid)).toBe(true)
      for (const pid of [100, 101, 102, 103]) expect(m.vivos.has(pid), String(pid)).toBe(false)
    })
  })

  describe("órfão de um servidor que caiu, fora do Windows: só com o mesmo início de processo", () => {
    const dirTravas = path.join(tmp, "central-entrada")
    const trava = (nome, dados) => { fs.mkdirSync(dirTravas, { recursive: true }); const arq = path.join(dirTravas, `trava-${nome}.json`); fs.writeFileSync(arq, JSON.stringify(dados)); return arq }
    const falso = inicios => {
      const chamadas = []
      const matar = (alvo, sinal) => { if (sinal !== 0) chamadas.push(`${alvo} ${sinal}`); else if (!inicios[Math.abs(alvo)] || chamadas.length) throw new Error("ESRCH") }
      return { chamadas, matar, inicioDe: pid => inicios[pid] ?? null, tabela: () => [] }
    }

    it("mesmo início: encerra; início diferente (pid reaproveitado) ou trava sem início: só apaga a trava", async () => {
      const agora = new Date().toISOString()
      const certo = trava("teste-certo", { pid: 4242, tarefa: "teste-certo", inicio: agora, inicioProc: "777" })
      const reusado = trava("teste-reusado", { pid: 4343, tarefa: "teste-reusado", inicio: agora, inicioProc: "888" })
      const antigo = trava("teste-antigo", { pid: 4444, tarefa: "teste-antigo", inicio: agora })
      const f = falso({ 4242: "777", 4343: "999", 4444: "123" })
      const encerrados = await limparOrfaos({ plataforma: "linux", inicioDe: f.inicioDe, matar: f.matar, tabela: f.tabela, graca: 50 })
      expect(encerrados.map(t => t.pid)).toEqual([4242])
      expect(f.chamadas.every(c => /^-?4242 /.test(c))).toBe(true)
      expect(f.chamadas.length).toBeGreaterThan(0)
      for (const arq of [certo, reusado, antigo]) expect(fs.existsSync(arq)).toBe(false)
    })

    it("pid 1 ou o do próprio servidor na trava: nenhum sinal", async () => {
      const agora = new Date().toISOString()
      trava("teste-um", { pid: 1, tarefa: "teste-um", inicio: agora, inicioProc: "5" })
      trava("teste-eu", { pid: process.pid, tarefa: "teste-eu", inicio: agora, inicioProc: "6" })
      const f = falso({ 1: "5", [process.pid]: "6" })
      expect(await limparOrfaos({ plataforma: "linux", inicioDe: f.inicioDe, matar: f.matar, tabela: f.tabela, graca: 50 })).toEqual([])
      expect(f.chamadas).toEqual([])
    })
  })

  it("fora do Windows o coletor recebe só as variáveis do próprio sistema (as dos outros saem)", () => {
    const base = { PATH: "/usr/bin", NODE_OPTIONS: "--x", GD_EMAIL: "a", GD_PASSWORD: "b", ZEEV_USER: "c", ZEEV_PASS: "d", GROQ_API_KEY: "e", ENGV10_PASSWORD: "f" }
    const extra = { ZEEV_USER: "c", ZEEV_PASS: "d" }
    expect(ambienteDoColetor(base, extra, "linux")).toEqual({ PATH: "/usr/bin", NODE_OPTIONS: "--x --max-old-space-size=384", ZEEV_USER: "c", ZEEV_PASS: "d" })
    // Windows: como sempre (o ambiente do servidor mais o do sistema)
    expect(ambienteDoColetor(base, extra, "win32")).toEqual({ ...base, ...extra })
  })

  it("na nuvem o coletor sobe com teto de heap; o teto do servidor e o do CENTRAL_HEAP_COLETOR valem", () => {
    expect(ambienteDoColetor({}, {}, "linux").NODE_OPTIONS).toBe("--max-old-space-size=384")
    expect(ambienteDoColetor({ CENTRAL_HEAP_COLETOR: "512" }, {}, "linux").NODE_OPTIONS).toBe("--max-old-space-size=512")
    expect(ambienteDoColetor({ CENTRAL_HEAP_COLETOR: "abc" }, {}, "linux").NODE_OPTIONS).toBe("--max-old-space-size=384")
    expect(ambienteDoColetor({ CENTRAL_HEAP_COLETOR: "512.7" }, {}, "linux").NODE_OPTIONS).toBe("--max-old-space-size=512")
    expect(ambienteDoColetor({ CENTRAL_HEAP_COLETOR: "10" }, {}, "linux").NODE_OPTIONS).toBe("--max-old-space-size=384")
    expect(ambienteDoColetor({ NODE_OPTIONS: "--max-old-space-size=200" }, {}, "linux").NODE_OPTIONS).toBe("--max-old-space-size=200")
    expect(ambienteDoColetor({ NODE_OPTIONS: "--enable-source-maps" }, {}, "linux").NODE_OPTIONS).toBe("--enable-source-maps --max-old-space-size=384")
    expect(ambienteDoColetor({}, {}, "win32").NODE_OPTIONS).toBeUndefined()
  })

  it("coletor que estoura o heap ganha o aviso de memória; outro erro não", () => {
    expect(alertaDeMemoria("<--- Last few GCs ---> FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory")).toBe(AVISO_SEM_MEMORIA)
    expect(alertaDeMemoria("Error: login recusado")).toBe("")
    expect(alertaDeMemoria(undefined)).toBe("")
  })

  it("na nuvem o Rainbow recebe só as senhas dele e o Chromium do servidor; as do Zeev, SAP e da ponte saem", () => {
    const base = { PATH: "/usr/bin", CENTRAL_CHROMIUM: "/usr/bin/chromium", ZEEV_USER: "c", ZEEV_PASS: "d", SAP_USER: "s", SAP_PASSWORD: "p", RAINBOW_USER: "r", RAINBOW_PASS: "q", CENTRAL_PONTE_CHAVE: "k" }
    const extra = { RAINBOW_USER: "r", RAINBOW_PASS: "q" }
    expect(ambienteDoColetor(base, extra, "linux")).toEqual({ PATH: "/usr/bin", CENTRAL_CHROMIUM: "/usr/bin/chromium", RAINBOW_USER: "r", RAINBOW_PASS: "q", NODE_OPTIONS: "--max-old-space-size=384" })
  })

  it("sistemas diferentes rodam juntos; o mesmo sistema (RC avulsa no SAP) espera na fila", async () => {
    TAREFAS.sap.passos = curto(2500, "PROGRESSO 1/2 carteira")
    TAREFAS.zeev.passos = curto(50)
    iniciar("sap")
    iniciar("zeev")
    const rc = iniciar("rc:109999006") // mesma trava do SAP
    expect(estado().sap.estado).toBe("rodando")
    expect(estado().zeev.estado).toBe("rodando")
    expect(rc.estado).toBe("fila")
    expect(tirarDaFila("rc:109999006")).toBe(true) // não deixa a RC rodar o SAP de verdade
    // o Zeev termina antes do SAP: rodaram juntos
    expect(await aguardar(() => estado().zeev.estado === "ok")).toBe(true)
    expect(estado().sap.estado).toBe("rodando")
    expect(await aguardar(() => !!estado().sap.progresso)).toBe(true)
    expect(estado().sap.progresso).toMatchObject({ feito: 1, total: 2 })
    expect(await aguardar(() => estado().sap.estado === "ok")).toBe(true)
  }, 20000)

  it("pedido avulso: ME23N do pedido e grava no snapshot do SAP, com a trava do SAP", () => {
    const def = definicao("pedido:3699999004")
    expect(def.trava).toBe("sap")
    const [ler, gravar] = def.passos()
    expect(ler.args.join(" ")).toMatch(/sap-coletar\.mjs .*pedido-3699999004\.json --pedido 3699999004$/)
    expect(gravar.args.join(" ")).toMatch(/atualizar-pedido\.mjs .*pedido-3699999004\.json$/)
    expect(definicao("pedido:12")).toBeUndefined()
  })

  it("verificação completa de um projeto: SAP e GreenDocs, cada um na sua trava, só aquele projeto", () => {
    const sap = definicao("sap-projeto:p_abc123"), gd = definicao("gd-projeto:p_abc123")
    expect([sap.trava, gd.trava]).toEqual(["sap", "greendocs"])
    const [lerSap, gravarSap] = sap.passos()
    expect(lerSap.args.join(" ")).toMatch(/sap-coletar\.mjs .*sap-projeto-p_abc123\.json --projeto p_abc123$/)
    expect(gravarSap.args.slice(-2)[0]).toBe("sap")
    const [lerGd, gravarGd] = gd.passos()
    expect(lerGd.args.join(" ")).toMatch(/greendocs-coletar\.mjs .*gd-projeto-p_abc123\.json --projeto p_abc123$/)
    expect(gravarGd.args.slice(-2)[0]).toBe("greendocs")
    expect(definicao("sap-projeto:../x")).toBeUndefined()
    expect(semPreRequisito("sap-projeto:p_abc123", {}, { sapGui: false })).toMatch(/SAP GUI/)
  })

  it("Status Engenharia é avulso: fora do 'tudo', com a trava do GreenDocs e pelo coletor com --so-status", async () => {
    expect(FONTES).not.toContain("status")
    const def = definicao("status")
    expect(def.trava).toBe("greendocs")
    const passos = AVULSAS.status.passos()
    expect(passos[0].args.join(" ")).toMatch(/greendocs-coletar\.mjs .*status-direto\.json --so-status$/)
    expect(passos[1].args.slice(-2)[0]).toBe("greendocs") // grava no snapshot do GreenDocs
    // com a coleta do GreenDocs rodando, o status espera na fila (mesma trava)
    TAREFAS.greendocs.passos = curto(1500)
    AVULSAS.status.passos = curto(50)
    iniciar("greendocs")
    expect(iniciar("status").estado).toBe("fila")
    expect(tirarDaFila("status")).toBe(true)
    expect(await aguardar(() => estado().greendocs.estado === "ok")).toBe(true)
  }, 20000)

  it("coletor sem pré-requisito neste PC é pulado com alerta claro", () => {
    expect(semPreRequisito("sap", {}, { sapGui: false })).toMatch(/SAP GUI/)
    expect(semPreRequisito("rc:109999006", {}, { sapGui: false })).toMatch(/SAP GUI/)
    expect(semPreRequisito("pedido:3699999004", {}, { sapGui: false })).toMatch(/SAP GUI/)
    expect(semPreRequisito("sap", {}, { sapGui: true })).toBe("")
    expect(semPreRequisito("engv10", {}, { sapGui: true })).toMatch(/senha do EngV10/)
    expect(semPreRequisito("engv10", { ENGV10_EMAIL: "a@b", ENGV10_PASSWORD: "x" }, { sapGui: true })).toBe("")
    expect(semPreRequisito("zeev", {}, { sapGui: false })).toBe("")
  })

  it("tarefa que passa do tempo máximo é encerrada, com alerta e trava solta", async () => {
    TAREFAS.alocados.passos = curto(30000)
    iniciar("alocados")
    expect(await aguardar(() => estado().alocados.estado === "erro", 15000)).toBe(true)
    expect(estado().alocados.alertas[0]).toMatch(/passou de/)
    expect(fs.existsSync(path.join(tmp, "central-entrada", "trava-alocados.json"))).toBe(false)
  }, 20000)

  it("interromper pelo botão encerra o coletor, marca 'interrompido', solta a trava e não tenta de novo", async () => {
    TAREFAS.engv10.passos = () => [
      { cmd: process.execPath, args: ["-e", "console.log('PROGRESSO 1/9 lendo'); setTimeout(()=>{}, 30000)"] },
      { cmd: process.execPath, args: ["-e", "require('fs').writeFileSync(process.argv[1], 'gravou')", path.join(tmp, "nao-gravar.txt")] },
    ]
    iniciar("engv10")
    expect(await aguardar(() => estado().engv10.progresso?.feito === 1)).toBe(true)
    expect(await interromper("engv10")).toBe(true)
    expect(estado().engv10.estado).toBe("interrompido")
    expect(estado().engv10.novaTentativaEm).toBeUndefined()
    expect(estado().engv10.log).toMatch(/Interrompida por você/)
    expect(fs.existsSync(path.join(tmp, "central-entrada", "trava-engv10.json"))).toBe(false)
    await espera(500)
    expect(fs.existsSync(path.join(tmp, "nao-gravar.txt"))).toBe(false) // o passo seguinte (gravar) não roda
    expect(await interromper("engv10")).toBe(false) // nada mais rodando
  }, 20000)

  it("Rainbow entra no 'tudo' com trava própria e grava o snapshot rainbow", () => {
    expect(FONTES).toContain("rainbow")
    expect(TAREFAS.rainbow.trava).toBe("rainbow")
    const passos = TAREFAS.rainbow.passos()
    expect(passos[0].args[0]).toMatch(/rainbow-coletar.mjs$/)
    expect(passos[1].args.slice(-2)[0]).toBe("rainbow")
  })

  it("interromper 'tudo' para as que rodam e esvazia a fila", async () => {
    TAREFAS.outlook.passos = curto(30000)
    TAREFAS.greendocs.passos = curto(30000)
    iniciar("outlook")
    iniciar("greendocs")
    expect(iniciar("status").estado).toBe("fila") // mesma trava do GreenDocs
    expect(await aguardar(() => estado().outlook.estado === "rodando" && estado().greendocs.estado === "rodando")).toBe(true)
    expect(await interromper("tudo")).toBe(true)
    expect(estado().outlook.estado).toBe("interrompido")
    expect(estado().greendocs.estado).toBe("interrompido")
    expect(estado().status).toBeUndefined() // saiu da fila sem começar
  }, 20000)

  it("'web' roda todas as fontes menos o SAP e os cronogramas (PC sem SAP GUI, 29/11 e 30/11/2026)", async () => {
    for (const f of FONTES) TAREFAS[f].passos = curto(50)
    iniciar("web")
    expect(await aguardar(() => FONTES.filter(f => f !== "sap" && f !== "cronogramas").every(f => estado()[f].estado === "ok"))).toBe(true)
    expect(estado().sap.estado).not.toBe("rodando")
    expect(estado().sap.estado).not.toBe("fila")
  }, 20000)

  it("CENTRAL_COLETA_SERIAL=1: a rodada roda uma fonte por vez (Railway: memória)", async () => {
    process.env.CENTRAL_COLETA_SERIAL = "1"
    try {
      for (const f of FONTES) TAREFAS[f].passos = curto(150)
      iniciar("web")
      let maximo = 0
      const ok = await aguardar(() => {
        maximo = Math.max(maximo, Object.values(estado()).filter(x => x.estado === "rodando").length)
        return FONTES.filter(f => f !== "sap" && f !== "cronogramas").every(f => estado()[f].estado === "ok")
      }, 15000)
      expect(ok).toBe(true)
      expect(maximo).toBe(1)
    } finally { delete process.env.CENTRAL_COLETA_SERIAL }
  }, 20000)

  it("sem CENTRAL_COLETA_SERIAL a rodada continua disparando as fontes juntas", async () => {
    for (const f of FONTES) TAREFAS[f].passos = curto(1500)
    iniciar("web")
    let maximo = 0
    const ok = await aguardar(() => {
      maximo = Math.max(maximo, Object.values(estado()).filter(x => x.estado === "rodando").length)
      return FONTES.filter(f => f !== "sap" && f !== "cronogramas").every(f => estado()[f].estado === "ok")
    }, 15000)
    expect(ok).toBe(true)
    expect(maximo).toBeGreaterThan(1)
  }, 20000)

  it("sem pré-requisito a fonte termina 'pulado' com o motivo, não 'ok' (29/11/2026)", async () => {
    // a senha também pode vir do ambiente (variáveis do Windows no PC do trabalho): tira durante o teste
    const guardadas = Object.fromEntries(["CENTRAL_FORCAR_COLETORES", "ENGV10_EMAIL", "ENGV10_PASSWORD"].map(k => [k, process.env[k]]))
    for (const k of Object.keys(guardadas)) delete process.env[k]
    try {
      TAREFAS.engv10.passos = curto(50)
      const antes = estado().engv10.ultimaDuracaoMs
      iniciar("engv10") // cofre do teste vazio: sem a senha do EngV10
      expect(await aguardar(() => estado().engv10.estado === "pulado")).toBe(true)
      expect(estado().engv10.motivo).toMatch(/senha do EngV10/)
      expect(estado().engv10.ultimaDuracaoMs).toBe(antes)
    } finally {
      for (const [k, v] of Object.entries(guardadas)) if (v === undefined) delete process.env[k]; else process.env[k] = v
    }
  }, 15000)

  it("fonte que falha grava o falha.json dela, sem tocar no ultimo.json (29/11/2026)", async () => {
    TAREFAS.rainbow.passos = () => [{ cmd: process.execPath, args: ["-e", "console.log('ALERTA: portal fora do ar'); process.exit(1)"] }]
    iniciar("rainbow")
    const arq = path.join(tmp, "dados", "integracoes", "rainbow", "falha.json")
    expect(await aguardar(() => fs.existsSync(arq), 15000)).toBe(true)
    expect(JSON.parse(fs.readFileSync(arq, "utf8")).erro).toBe("portal fora do ar")
    expect(fs.existsSync(path.join(tmp, "dados", "integracoes", "rainbow", "ultimo.json"))).toBe(false)
    // espera o aviso da falha chegar ao rotina.json: gravado depois, caía no teste seguinte (teste instável, 08/12/2026)
    const rotina = path.join(tmp, "dados", "integracoes", "rotina.json")
    const avisos = () => { try { return JSON.parse(fs.readFileSync(rotina, "utf8")).porFonte?.rainbow ?? [] } catch { return [] } }
    expect(await aguardar(() => avisos().length > 0, 15000)).toBe(true)
    expect(await aguardar(() => estado().rainbow.estado !== "rodando", 15000)).toBe(true)
  }, 40000)

  it("coleta avulsa que deu certo limpa os avisos velhos da fonte no rotina.json (30/11)", async () => {
    const arq = path.join(tmp, "dados", "integracoes", "rotina.json")
    fs.mkdirSync(path.dirname(arq), { recursive: true })
    fs.writeFileSync(arq, JSON.stringify({ porFonte: { zeev: ["Zeev: a coleta falhou"], rainbow: ["Rainbow: velho"] } }))
    TAREFAS.zeev.passos = curto(50)
    iniciar("zeev")
    expect(await aguardar(() => estado().zeev.estado === "ok")).toBe(true)
    const lido = () => { try { return JSON.parse(fs.readFileSync(arq, "utf8")) } catch { return null } }
    expect(await aguardar(() => lido()?.porFonte?.zeev?.length === 0, 15000)).toBe(true)
    expect(lido().porFonte.rainbow).toEqual(["Rainbow: velho"]) // a outra fonte fica como estava
  }, 25000)

  it("rotina de pasta que falha depois do gravar-snapshot não pinta a fonte de vermelho (revisão 29/11)", async () => {
    const arq = path.join(tmp, "dados", "integracoes", "zeev", "falha.json")
    fs.rmSync(arq, { force: true })
    TAREFAS.zeev.passos = () => [
      { cmd: process.execPath, args: ["-e", "0", "zeev-coletar.mjs"] },
      { cmd: process.execPath, args: ["-e", "0", "gravar-snapshot.mjs"] },
      { cmd: process.execPath, args: ["-e", "console.log('ALERTA: pasta sumiu'); process.exit(1)", "pasta-zeev-medicoes.mjs"] },
    ]
    iniciar("zeev")
    expect(await aguardar(() => estado().zeev.estado === "erro", 15000)).toBe(true)
    await espera(1500)
    expect(fs.existsSync(arq)).toBe(false)
  }, 20000)

  it("a medição do coletor vai para o campo medicao do registro no execucoes-*.jsonl", async () => {
    const linha = `MEDICAO ${JSON.stringify({ v: 1, totalMs: 42, etapas: { lista: { ms: 40, n: 1 } } })}`
    TAREFAS.alocados.passos = curto(50, `ETAPA lista 40\n${linha}`)
    iniciar("alocados")
    expect(await aguardar(() => estado().alocados.estado === "ok")).toBe(true)
    const dir = path.join(tmp, "logs")
    const registros = fs.readdirSync(dir).filter(n => /^execucoes-.*\.jsonl$/.test(n))
      .flatMap(n => fs.readFileSync(path.join(dir, n), "utf8").trim().split("\n").map(l => JSON.parse(l)))
    const r = registros.filter(x => x.tarefa === "alocados").at(-1)
    expect(r.etapas).toEqual({ lista: 40 })
    expect(r.medicao).toEqual({ v: 1, totalMs: 42, etapas: { lista: { ms: 40, n: 1 } } })
  }, 20000)

  it("quem ouve o fim de cada tarefa recebe o estado final e os alertas; alertasDaExecucao monta as linhas do rotina.json", async () => {
    const vistos = []
    quandoTarefaTerminar((tarefa, info) => vistos.push({ tarefa, ...info }))
    TAREFAS.rainbow.passos = () => [{ cmd: process.execPath, args: ["-e", "console.log('ALERTA: portal fora do ar'); process.exit(1)"] }]
    TAREFAS.engv10.passos = curto(50, "ALERTA: FAST sem nota")
    iniciar("rainbow")
    iniciar("engv10")
    expect(await aguardar(() => vistos.some(v => v.tarefa === "rainbow") && vistos.some(v => v.tarefa === "engv10"), 15000)).toBe(true)
    expect(vistos.find(v => v.tarefa === "rainbow")).toMatchObject({ estado: "erro", alertas: ["portal fora do ar"] })
    expect(vistos.find(v => v.tarefa === "engv10")).toMatchObject({ estado: "ok", alertas: ["FAST sem nota"] })
    expect(alertasDaExecucao("rainbow")).toEqual(["Rainbow: a coleta falhou (veja o log em Configurar)", "Rainbow: portal fora do ar"])
    expect(alertasDaExecucao("engv10")).toEqual(["EngV10: FAST sem nota"])
    expect(alertasDaExecucao("nunca-rodou")).toEqual([])
  }, 20000)

  describe("ponte com o PC: na nuvem, a fonte do PC vira pedido em vez de rodar", () => {
    // campainha de mentira: nenhum teste toca o ntfy de verdade
    const pastaPonte = () => ({ local: fs.mkdtempSync(path.join(tmp, "ponte-local-")), dados: path.join(tmp, "dados"), tocar: async () => {} })
    afterEach(() => usarPonte(null))
    // a rodada "web" sem o SAP: o que roda na nuvem mesmo com a ponte (Zeev e Rainbow desde a rodada 4)
    const NA_NUVEM = ["zeev", "greendocs", "alocados", "engv10", "rainbow"]

    it("pedido antigo da ponte não esconde a execução mais nova aqui (Rainbow saiu da ponte e rodou na nuvem)", async () => {
      const antigo = { estado: "erro", inicio: "2020-01-01T00:00:00.000Z", fim: "2020-01-01T00:01:00.000Z", motivo: "Sem conexão com o PC", alertas: ["Sem conexão com o PC"] }
      usarPonte({ desviar: () => false, estadosDasTarefas: () => ({ rainbow: antigo }), enfileirar: () => null, cancelar: () => false })
      TAREFAS.rainbow.passos = curto(50)
      iniciar("rainbow")
      expect(await aguardar(() => estado().rainbow.estado === "ok")).toBe(true)
    }, 15000)

    it("sem a chave gerada nada muda: a fonte roda aqui", async () => {
      const ponte = criarPonte(pastaPonte())
      usarPonte(ponte)
      TAREFAS.zeev.passos = curto(50)
      iniciar("zeev")
      expect(await aguardar(() => estado().zeev.estado === "ok")).toBe(true)
      expect(ponte.estado().pedidos).toEqual([])
    }, 15000)

    it("com a chave: 'Atualizar SAP' vira um pedido só, a tela vê 'ponte' e nada roda aqui", async () => {
      const ponte = criarPonte(pastaPonte())
      await ponte.gerarChave()
      usarPonte(ponte)
      let rodou = false
      TAREFAS.sap.passos = () => { rodou = true; return curto(50)() }
      expect(iniciar("sap")).toMatchObject({ estado: "ponte", rotulo: "SAP", ponte: { situacao: "pendente" } })
      expect(iniciar("sap").estado).toBe("ponte") // segundo clique
      expect(iniciar("sap-rcs").estado).toBe("ponte")
      expect(ponte.estado().pedidos.map(p => p.tarefa).sort()).toEqual(["sap", "sap-rcs"])
      expect(estado().sap.estado).toBe("ponte")
      await espera(300)
      expect(rodou).toBe(false)
      // tirar da fila cancela o pedido que o PC ainda não pegou
      expect(await interromper("sap-rcs")).toBe(true)
      expect(estado()["sap-rcs"]?.estado).not.toBe("ponte")
      // o PC concluiu: o botão volta com ok
      const p = ponte.proximo()
      ponte.concluir(p.id, { ok: true })
      expect(estado().sap.estado).toBe("ok")
    }, 15000)

    it("rodada da agenda da nuvem (semPonte): nada vai ao PC, as fontes do PC não rodam aqui e Zeev e Rainbow rodam direto", async () => {
      const ponte = criarPonte(pastaPonte())
      await ponte.gerarChave()
      usarPonte(ponte)
      const rodou = []
      for (const f of FONTES) TAREFAS[f].passos = () => { rodou.push(f); return curto(50)() }
      iniciar("web", { semPonte: true })
      expect(ponte.estado().pedidos).toEqual([])
      expect(await aguardar(() => NA_NUVEM.every(f => estado()[f].estado === "ok"))).toBe(true)
      expect(rodou.sort()).toEqual([...NA_NUVEM].sort())
    }, 20000)

    it("com a chave, 'Atualizar' do Zeev e do Rainbow roda direto aqui, sem pedido ao PC", async () => {
      const ponte = criarPonte(pastaPonte())
      await ponte.gerarChave()
      usarPonte(ponte)
      TAREFAS.zeev.passos = curto(50)
      TAREFAS.rainbow.passos = curto(50)
      expect(iniciar("zeev").estado).not.toBe("ponte")
      expect(iniciar("rainbow").estado).not.toBe("ponte")
      expect(await aguardar(() => estado().zeev.estado === "ok" && estado().rainbow.estado === "ok")).toBe(true)
      expect(ponte.estado().pedidos).toEqual([])
    }, 15000)

    it("fila da ponte cheia: o clique recebe o erro com status 429; a rodada segue sem quebrar", async () => {
      const ponte = criarPonte(pastaPonte())
      await ponte.gerarChave()
      usarPonte(ponte)
      for (let i = 0; i < 30; i++) ponte.enfileirar(`rc:20000000${String(i).padStart(2, "0")}`)
      expect(() => iniciar("sap")).toThrow(expect.objectContaining({ status: 429 }))
      for (const f of FONTES) TAREFAS[f].passos = curto(50)
      expect(() => iniciar("tudo")).not.toThrow()
      expect(await aguardar(() => ["greendocs", "alocados", "engv10"].every(f => estado()[f].estado === "ok"))).toBe(true)
      expect(await interromper("tudo")).toBe(true)
    }, 20000)

    it("a rodada da nuvem pelo botão enfileira as fontes do PC e roda as da web aqui", async () => {
      const ponte = criarPonte(pastaPonte())
      await ponte.gerarChave()
      usarPonte(ponte)
      for (const f of FONTES) TAREFAS[f].passos = curto(50)
      iniciar("web")
      // arquivos (02/12/2026): a lista das pastas dos projetos também vem do PC
      const doPc = ["outlook", "demandas", "arquivos"]
      expect(ponte.estado().pedidos.map(p => p.tarefa).sort()).toEqual([...doPc].sort())
      expect(await aguardar(() => NA_NUVEM.every(f => estado()[f].estado === "ok"))).toBe(true)
      for (const f of doPc) expect(estado()[f].estado, f).toBe("ponte")
      // "Parar tudo" também tira os pedidos que o PC não pegou
      expect(await interromper("tudo")).toBe(true)
      for (const f of doPc) expect(estado()[f]?.estado, f).not.toBe("ponte")
    }, 20000)
  })

  it("coletor órfão de um servidor que caiu é encerrado ao subir", async () => {
    const orfao = spawn(process.execPath, ["-e", "setTimeout(()=>{}, 60000)"], { windowsHide: true })
    expect(await aguardar(() => !!orfao.pid)).toBe(true)
    const trava = path.join(tmp, "central-entrada", "trava-teste.json")
    fs.mkdirSync(path.dirname(trava), { recursive: true })
    fs.writeFileSync(trava, JSON.stringify({ pid: orfao.pid, tarefa: "teste", inicio: new Date().toISOString() }))
    const encerrados = await limparOrfaos()
    expect(encerrados.map(t => t.pid)).toContain(orfao.pid)
    expect(await aguardar(() => orfao.exitCode !== null || orfao.signalCode !== null)).toBe(true)
    expect(fs.existsSync(trava)).toBe(false)
  }, 15000)
})

describe("nova tentativa sozinha: só não tenta de novo quando falta login (02/12/2026)", () => {
  it("fim do log do SAP que travou ('login e SAP Logon ... fechados') ganha a nova tentativa", async () => {
    const { faltaLogin } = await import("./atualizacao.mjs")
    expect(faltaLogin("SAP: login e SAP Logon abertos pela coleta foram fechados\nALERTA: SAP não foi lido (o SAP travou ou foi fechado no meio da coleta)")).toBe(false)
    expect(faltaLogin("SAP: o SAP travou: o SAP Logon aberto pela coleta foi fechado à força")).toBe(false)
  })
  it("sessão vencida, senha recusada ou login que não concluiu: não tenta de novo", async () => {
    const { faltaLogin } = await import("./atualizacao.mjs")
    expect(faltaLogin("Sessão da Demandas vencida: clique em Entrar na Demandas (aba Demandas)")).toBe(true)
    expect(faltaLogin("A senha do cofre foi recusada pelo sistema de demandas (401)")).toBe(true)
    expect(faltaLogin("Login no SAP nao concluiu: \"Nome ou senha incorreto\". Verifique a senha")).toBe(true)
    expect(faltaLogin("GreenDocs: login recusado (HTTP 401)")).toBe(true)
    expect(faltaLogin("Sem a senha do EngV10: grave em Configurar")).toBe(true)
    expect(faltaLogin("Apareceu popup de logon duplicado no SAP")).toBe(true)
  })
})

describe("Rainbow: um contrato só e consulta única (07/12/2026)", () => {
  it("rainbow-contrato:<n> lê só ele e grava no snapshot rainbow (mescla), na trava do Rainbow", () => {
    const def = definicao("rainbow-contrato:4699990001")
    expect(def.trava).toBe("rainbow")
    const [ler, gravar] = def.passos()
    expect(ler.args.join(" ")).toMatch(/rainbow-coletar\.mjs .*rainbow-contrato-4699990001\.json --contrato 4699990001$/)
    expect(gravar.args.join(" ")).toMatch(/gravar-snapshot\.mjs rainbow .*rainbow-contrato-4699990001\.json$/)
    expect(definicao("rainbow-contrato:12")).toBeUndefined()
    expect(definicao("rainbow-contrato:46999x")).toBeUndefined()
  })
  it("rainbow-consulta:<id> passa só o arquivo do pedido (a busca não vai na linha de comando)", () => {
    const def = definicao("rainbow-consulta:0123456789ab")
    expect(def.trava).toBe("rainbow")
    expect(def.rotulo).toBe("Rainbow · consulta")
    const [ler, gravar] = def.passos()
    expect(ler.args.join(" ")).toMatch(/rainbow-coletar\.mjs .*--consulta .*rainbow-consulta-0123456789ab\.pedido\.json$/)
    expect(gravar.args.join(" ")).toMatch(/rainbow-consulta-gravar\.mjs /)
    expect(definicao("rainbow-consulta:12345678901")).toBeUndefined()
    expect(definicao("rainbow-consulta:../../x")).toBeUndefined()
  })
  it("os ids novos não entram no 'tudo' nem na nova tentativa sozinha (não são fonte)", () => {
    expect(FONTES).not.toContain("rainbow-contrato:4699990001")
  })
})
