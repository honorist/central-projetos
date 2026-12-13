import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { arquivoMarca, CAMINHO_EXEMPLO, configPublica, lerConfig, linksRapidosDe } from "./config.mjs"

let dir
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "central-config-")) })
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

const exemplo = () => JSON.parse(fs.readFileSync(CAMINHO_EXEMPLO, "utf8"))
const gravar = obj => { const arq = path.join(dir, "central.json"); fs.writeFileSync(arq, JSON.stringify(obj)); return arq }

describe("lerConfig", () => {
  it("sem arquivo: erro que manda copiar o exemplo", () => {
    expect(() => lerConfig(path.join(dir, "nao-existe.json"))).toThrow(/copie de config\/central\.exemplo\.json/)
  })

  it("lê o exemplo do repositório sem erro", () => {
    const cfg = lerConfig(CAMINHO_EXEMPLO)
    expect(cfg.empresa.nome).toBe("Empresa Exemplo")
    expect(cfg.pessoas.eu).toBe("Ana Souza")
  })

  it("por padrão lê o caminho de CENTRAL_CONFIG", () => {
    const antes = process.env.CENTRAL_CONFIG
    process.env.CENTRAL_CONFIG = CAMINHO_EXEMPLO
    try { expect(lerConfig().empresa.nome).toBe("Empresa Exemplo") } finally {
      if (antes === undefined) delete process.env.CENTRAL_CONFIG; else process.env.CENTRAL_CONFIG = antes
    }
  })

  it("ponte.ntfy (campainha da ponte): opcional, padrão https://ntfy.sh; https ou http só no próprio PC", () => {
    expect(lerConfig(gravar(exemplo())).ponte.ntfy).toBe("https://ntfy.sh")
    expect(lerConfig(gravar({ ...exemplo(), ponte: { ntfy: "https://campainha.exemplo.test/" } })).ponte.ntfy).toBe("https://campainha.exemplo.test")
    expect(lerConfig(gravar({ ...exemplo(), ponte: { ntfy: "http://127.0.0.1:8080" } })).ponte.ntfy).toBe("http://127.0.0.1:8080")
    for (const ruim of ["http://campainha.exemplo.test", "não é endereço", 42, ""]) {
      expect(() => lerConfig(gravar({ ...exemplo(), ponte: { ntfy: ruim } })), String(ruim)).toThrow(/ponte\.ntfy/)
    }
    expect(() => lerConfig(gravar({ ...exemplo(), ponte: "x" }))).toThrow(/ponte/)
  })

  it("campo obrigatório faltando: erro citando o campo", () => {
    const cfg = exemplo()
    delete cfg.empresa.sigla
    expect(() => lerConfig(gravar(cfg))).toThrow(/empresa\.sigla/)
  })

  it("contratada.campoResponsavel (nome do campo no portal da contratada) é obrigatório", () => {
    expect(lerConfig(CAMINHO_EXEMPLO).contratada.campoResponsavel).toEqual(expect.any(String))
    const cfg = exemplo()
    delete cfg.contratada.campoResponsavel
    expect(() => lerConfig(gravar(cfg))).toThrow(/contratada\.campoResponsavel/)
  })

  it("a mensagem cita o caminho do arquivo lido", () => {
    const cfg = exemplo()
    delete cfg.demandas.nome
    const arq = gravar(cfg)
    expect(() => lerConfig(arq)).toThrow(arq)
  })

  it("item de lista que não é texto: erro citando o campo", () => {
    const cfg = exemplo()
    cfg.fornecedores = ["Fornecedor A", 3]
    expect(() => lerConfig(gravar(cfg))).toThrow(/fornecedores\[1\]/)
  })

  it("valor de sistemas ou mcps que não é texto: erro citando o campo", () => {
    const a = exemplo()
    a.sistemas.zeev = 1
    expect(() => lerConfig(gravar(a))).toThrow(/sistemas\.zeev/)
    const b = exemplo()
    b.mcps.sap = { x: 1 }
    expect(() => lerConfig(gravar(b))).toThrow(/mcps\.sap/)
  })

  it("varredura.binariosConferidos, se vier, é lista de { caminho, sha1 }", () => {
    const sha1 = "a".repeat(40)
    for (const ruim of ["public/logo.png", ["public/logo.png"], [{ caminho: "public/logo.png" }], [{ caminho: "public/logo.png", sha1: "x" }], [{ sha1 }]]) {
      const cfg = exemplo()
      cfg.varredura.binariosConferidos = ruim
      expect(() => lerConfig(gravar(cfg))).toThrow(/varredura\.binariosConferidos/)
    }
    const cfg = exemplo()
    cfg.varredura.binariosConferidos = [{ caminho: "public/logo.png", sha1 }]
    expect(lerConfig(gravar(cfg)).varredura.binariosConferidos).toEqual([{ caminho: "public/logo.png", sha1 }])
  })

  it("lista obrigatória que não é lista: erro citando o campo", () => {
    const cfg = exemplo()
    cfg.varredura.termos = "x"
    expect(() => lerConfig(gravar(cfg))).toThrow(/varredura\.termos/)
  })

  it("padrão que não é expressão regular válida: erro citando o campo", () => {
    const cfg = exemplo()
    cfg.contratada.padrao = "("
    expect(() => lerConfig(gravar(cfg))).toThrow(/contratada\.padrao/)
  })

  it("JSON quebrado: erro claro, sem stack de parse cru", () => {
    const arq = path.join(dir, "central.json")
    fs.writeFileSync(arq, "{ nada")
    expect(() => lerConfig(arq)).toThrow(/não é um JSON válido/)
  })

  it("caminhos dos MCPs e da marca viram absolutos", () => {
    const cfg = lerConfig(CAMINHO_EXEMPLO)
    for (const p of Object.values(cfg.mcps)) expect(path.isAbsolute(p)).toBe(true)
    expect(path.isAbsolute(cfg.marca.pasta)).toBe(true)
  })
})

describe("configPublica", () => {
  it("só o que a tela usa: sem mcps, firebase, varredura nem pastas", () => {
    const pub = configPublica(lerConfig(CAMINHO_EXEMPLO))
    expect(Object.keys(pub).sort()).toEqual(["contratada", "demandas", "empresa", "fornecedores", "gestaoFel", "linksRapidos", "pessoas", "sistemas"])
    expect(pub).not.toHaveProperty("mcps")
    expect(pub).not.toHaveProperty("firebase")
    expect(pub).not.toHaveProperty("varredura")
    expect(pub).not.toHaveProperty("marca")
    expect(pub.empresa).toEqual({ nome: "Empresa Exemplo", sigla: "EMPX", local: "Cidade Exemplo", padrao: expect.any(String), divisoes: expect.any(Array), codigoDocumento: "XXX" })
    expect(pub.gestaoFel).toEqual({ numero: 1, titulo: "Estudo Exemplo de Linha Nova", rotulo: "Estudo exemplo", slug: "estudo-exemplo" })
    expect(pub.empresa).not.toHaveProperty("pastaProjetos")
    expect(pub.contratada).toEqual({ nome: "Contratada Exemplo" })
    // o nome por extenso fica no servidor (pedidos à IA); a tela não usa
    expect(pub.demandas).toEqual({ nome: "Fornecedor A" })
    expect(pub.pessoas).toEqual({ eu: "Ana Souza", prioridadeEmail: ["Bruno Quintanilha", "Carla Dias"], empresasEngenharia: ["Fornecedor B"] })
    expect(Array.isArray(pub.fornecedores)).toBe(true)
    for (const url of Object.values(pub.sistemas)) expect(typeof url).toBe("string")
  })

  it("opcionais ausentes viram vazio (empresasEngenharia vazia) e a prioridade de e-mails vai só com as 2 primeiras", () => {
    const cfg = lerConfig(CAMINHO_EXEMPLO)
    delete cfg.pessoas.empresasEngenharia
    cfg.pessoas.prioridadeEmail = ["Bruno Quintanilha", "Carla Dias", "Davi Melo"]
    const pub = configPublica(cfg)
    expect(pub.pessoas.prioridadeEmail).toEqual(["Bruno Quintanilha", "Carla Dias"])
    expect(pub.pessoas.empresasEngenharia).toEqual([])
  })
})

describe("linksRapidosDe", () => {
  it("sem a lista no arquivo, lê a variável CENTRAL_LINKS_RAPIDOS; a do arquivo vence; JSON quebrado vira lista vazia", () => {
    const env = { CENTRAL_LINKS_RAPIDOS: JSON.stringify([{ rotulo: "Painel", url: "https://painel.exemplo.com" }]) }
    expect(linksRapidosDe({}, env)).toEqual([{ rotulo: "Painel", url: "https://painel.exemplo.com/" }])
    expect(linksRapidosDe({ linksRapidos: [] }, env)).toEqual([])
    expect(linksRapidosDe({}, { CENTRAL_LINKS_RAPIDOS: "[quebrado" })).toEqual([])
    expect(linksRapidosDe({}, {})).toEqual([])
  })

  it("lista válida: rótulo e endereço, na ordem da configuração", () => {
    expect(linksRapidosDe({ linksRapidos: [{ rotulo: " E-mail ", url: "https://mail.exemplo.com/caixa" }, { rotulo: "Painel", url: "http://painel.exemplo.com" }] }))
      .toEqual([{ rotulo: "E-mail", url: "https://mail.exemplo.com/caixa" }, { rotulo: "Painel", url: "http://painel.exemplo.com/" }])
  })
  it("mantém icone conhecido e cor #rrggbb", () => {
    expect(linksRapidosDe({ linksRapidos: [{ rotulo: "Painel", url: "https://painel.exemplo.com", icone: "grafico", cor: "#0F6CBD" }] }))
      .toEqual([{ rotulo: "Painel", url: "https://painel.exemplo.com/", icone: "grafico", cor: "#0F6CBD" }])
  })
  it("descarta icone desconhecido e cor inválida, e o link fica", () => {
    for (const cor of ["azul", "#12", "red; background:url(x)"]) {
      const [l] = linksRapidosDe({ linksRapidos: [{ rotulo: "Painel", url: "https://painel.exemplo.com", icone: "foguete", cor }] })
      expect(l).toEqual({ rotulo: "Painel", url: "https://painel.exemplo.com/" })
      expect("icone" in l || "cor" in l).toBe(false)
    }
  })
  it("icone e cor valem também pela variável CENTRAL_LINKS_RAPIDOS", () => {
    const env = { CENTRAL_LINKS_RAPIDOS: JSON.stringify([{ rotulo: "Painel", url: "https://painel.exemplo.com", icone: "grafico", cor: "#0F6CBD" }]) }
    expect(linksRapidosDe({}, env)).toEqual([{ rotulo: "Painel", url: "https://painel.exemplo.com/", icone: "grafico", cor: "#0F6CBD" }])
  })
  it("sem o campo, ou campo que não é lista: nenhum link", () => {
    expect(linksRapidosDe({})).toEqual([])
    expect(linksRapidosDe({ linksRapidos: "https://x.exemplo.com" })).toEqual([])
  })
  it("descarta o que não é http ou https, o que não tem rótulo e o que não é endereço", () => {
    expect(linksRapidosDe({ linksRapidos: [
      { rotulo: "Script", url: "javascript:alert(1)" }, { rotulo: "Arquivo", url: "file:///tmp/x" }, { rotulo: "", url: "https://a.exemplo.com" },
      { rotulo: "Sem endereço" }, { rotulo: "Torto", url: "não é endereço" }, null, { rotulo: "Bom", url: "https://b.exemplo.com/" },
    ] })).toEqual([{ rotulo: "Bom", url: "https://b.exemplo.com/" }])
  })
  it("a configuração de exemplo traz links e a tela recebe", () => {
    const pub = configPublica(lerConfig(CAMINHO_EXEMPLO))
    expect(pub.linksRapidos.length).toBeGreaterThan(0)
    expect(pub.linksRapidos[0]).toEqual({ rotulo: expect.any(String), url: expect.stringMatching(/^https:/), icone: "mail", cor: expect.stringMatching(/^#[0-9a-fA-F]{6}$/) })
  })
})

describe("arquivoMarca", () => {
  it("caminho do arquivo pela chave em marca.arquivos, dentro de marca.pasta", () => {
    const arq = path.join(dir, "logo-x.png")
    fs.writeFileSync(arq, "x")
    const cfg = { marca: { pasta: dir, arquivos: { logo: "logo-x.png" } } }
    expect(arquivoMarca("logo", cfg)).toBe(arq)
  })

  it("chave ausente: erro claro citando marca.arquivos", () => {
    expect(() => arquivoMarca("logo", { marca: { pasta: dir } })).toThrow(/marca\.arquivos\.logo/)
  })

  it("arquivo ausente: erro claro citando a pasta da marca", () => {
    expect(() => arquivoMarca("logo", { marca: { pasta: dir, arquivos: { logo: "nao.png" } } })).toThrow(/Falta o arquivo da marca/)
  })

  it("não sai da pasta da marca", () => {
    expect(() => arquivoMarca("logo", { marca: { pasta: dir, arquivos: { logo: "../fora.png" } } })).toThrow(/fora da pasta/)
  })
})
