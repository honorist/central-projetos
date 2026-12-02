import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { CAMINHO_EXEMPLO, lerConfig } from "../server/config.mjs"
import crypto from "node:crypto"
import zlib from "node:zlib"

const sha1 = buf => crypto.createHash("sha1").update(buf).digest("hex")
import { cnpjValido, conferirTermos, contarTermos, cpfValido, lerIgnorados, NAO_VERIFICADO, resumir, termosDaVarredura, varrer } from "./varredura.mjs"

/** Zip mínimo (sem CRC, que a varredura não confere): deflate por padrão, ou guardado. */
function zipar(entradas, comprimir = true) {
  const locais = []
  const centrais = []
  let pos = 0
  for (const [nome, conteudo] of Object.entries(entradas)) {
    const dados = Buffer.from(conteudo)
    const corpo = comprimir ? zlib.deflateRawSync(dados) : dados
    const n = Buffer.from(nome)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(comprimir ? 8 : 0, 8)
    local.writeUInt32LE(corpo.length, 18); local.writeUInt32LE(dados.length, 22); local.writeUInt16LE(n.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(comprimir ? 8 : 0, 10)
    central.writeUInt32LE(corpo.length, 20); central.writeUInt32LE(dados.length, 24); central.writeUInt16LE(n.length, 28)
    central.writeUInt32LE(pos, 42)
    locais.push(local, n, corpo)
    centrais.push(central, n)
    pos += 30 + n.length + corpo.length
  }
  const dir = Buffer.concat(centrais)
  const fim = Buffer.alloc(22)
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(Object.keys(entradas).length, 8); fim.writeUInt16LE(Object.keys(entradas).length, 10)
  fim.writeUInt32LE(dir.length, 12); fim.writeUInt32LE(pos, 16)
  return Buffer.concat([...locais, dir, fim])
}

let raiz
const escrever = (rel, conteudo) => {
  const arq = path.join(raiz, rel)
  fs.mkdirSync(path.dirname(arq), { recursive: true })
  fs.writeFileSync(arq, conteudo)
}

const cfgTeste = () => {
  const cfg = lerConfig(CAMINHO_EXEMPLO)
  cfg.varredura.termos = ["Fulano", "acme", "João"]
  return cfg
}

beforeEach(() => {
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), "central-varredura-"))
  escrever(".gitignore", "# local\ndados/\ndocs/\n*.tgz\n")
})
afterEach(() => fs.rmSync(raiz, { recursive: true, force: true }))

const achar = () => varrer({ raiz, cfg: cfgTeste(), dados: path.join(raiz, "dados") })

describe("varredura", () => {
  it("acha termo em comentário, em maiúsculas e sem acento", () => {
    escrever("src/a.ts", "const x = 1\n// falar com o Fulano amanhã\n")
    escrever("src/b.mjs", "export const NOME = \"ACME\"\n")
    escrever("src/c.mjs", "const quem = 'Joao'\n")
    const r = achar()
    expect(r).toContainEqual({ arquivo: "src/a.ts", linha: 2, termo: "fulano" })
    expect(r).toContainEqual({ arquivo: "src/b.mjs", linha: 1, termo: "acme" })
    expect(r).toContainEqual({ arquivo: "src/c.mjs", linha: 1, termo: "joao" })
  })

  it("acha termo no nome do arquivo e no nome de identificador em camelCase", () => {
    escrever("src/relatorio-acme.txt", "nada aqui\n")
    escrever("src/d.mjs", "const comAcme = DIR_MCP_ACME_x\n")
    const r = achar()
    expect(r).toContainEqual({ arquivo: "src/relatorio-acme.txt", linha: 0, termo: "acme" })
    expect(r.filter(a => a.arquivo === "src/d.mjs")).toHaveLength(1)
  })

  it("não confunde termo com pedaço de outra palavra", () => {
    escrever("src/e.mjs", "const acmezinho = 'macme'\n")
    expect(achar()).toEqual([])
  })

  it("não olha os caminhos do .gitignore (dados/, docs/, *.tgz)", () => {
    escrever("dados/x.json", "{\"nome\": \"Fulano\"}")
    escrever("docs/plano.md", "ACME e João")
    escrever("backup-acme.tgz", "x")
    expect(achar()).toEqual([])
  })

  it("binário que não dá para ler: confere o nome e acusa, salvo se estiver em binariosConferidos", () => {
    escrever("public/logo-acme.png", Buffer.from([0x89, 0x50, 0x00, 0x00, ...Buffer.from("Fulano")]))
    escrever("public/outro.png", Buffer.from([0x89, 0x50, 0x00, 0x00, ...Buffer.from("Fulano")]))
    escrever("docs-soltos/manual.pdf", Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0x01]))
    escrever("public/mudou.png", Buffer.from([0x89, 0x50, 0x00, 0x00, 0x02]))
    const cfg = cfgTeste()
    cfg.varredura.binariosConferidos = [
      { caminho: "public/outro.png", sha1: sha1(fs.readFileSync(path.join(raiz, "public/outro.png"))) },
      { caminho: "public/mudou.png", sha1: sha1(Buffer.from("versão antiga")) },
    ]
    expect(varrer({ raiz, cfg, dados: path.join(raiz, "dados") })).toEqual([
      { arquivo: "docs-soltos/manual.pdf", linha: 0, termo: NAO_VERIFICADO },
      { arquivo: "public/logo-acme.png", linha: 0, termo: "acme" },
      { arquivo: "public/logo-acme.png", linha: 0, termo: NAO_VERIFICADO },
      { arquivo: "public/mudou.png", linha: 0, termo: NAO_VERIFICADO },
    ])
  })

  it("abre .xlsx/.docx/.pptx (zip) e procura nos .xml de dentro; binário de dentro é acusado", () => {
    escrever("modelos/planilha.xlsx", zipar({ "xl/sharedStrings.xml": "<sst><si><t>x</t></si>\n<si><t>Fulano</t></si></sst>", "xl/media/a.png": Buffer.from([0, 1, 2]) }))
    escrever("modelos/guardado.docx", zipar({ "word/document.xml": "<w:t>ACME</w:t>" }, false))
    expect(achar()).toEqual([
      { arquivo: "modelos/guardado.docx!word/document.xml", linha: 1, termo: "acme" },
      { arquivo: "modelos/planilha.xlsx!xl/media/a.png", linha: 0, termo: NAO_VERIFICADO },
      { arquivo: "modelos/planilha.xlsx!xl/sharedStrings.xml", linha: 2, termo: "fulano" },
    ])
  })

  it("zip: entrada de texto de qualquer extensão e zip dentro de zip", () => {
    const interno = zipar({ "xl/sharedStrings.xml": "<t>ACME</t>" })
    escrever("pacote.zip", zipar({ "leia.txt": "linha\nFulano", "sem-extensao": "Joao", "interno.xlsx": interno }))
    expect(achar()).toEqual([
      { arquivo: "pacote.zip!interno.xlsx!xl/sharedStrings.xml", linha: 1, termo: "acme" },
      { arquivo: "pacote.zip!leia.txt", linha: 2, termo: "fulano" },
      { arquivo: "pacote.zip!sem-extensao", linha: 1, termo: "joao" },
    ])
  })

  it("zip dentro de zip além do limite de profundidade: não verificado", () => {
    let z = zipar({ "a.xml": "<t>nada</t>" })
    for (let i = 0; i < 6; i++) z = zipar({ [`n${i}.zip`]: z })
    escrever("fundo.zip", z)
    const r = achar()
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ linha: 0, termo: NAO_VERIFICADO })
    expect(r[0].arquivo.startsWith("fundo.zip!")).toBe(true)
  })

  it("XML: termo partido entre runs do Word é achado sem as tags", () => {
    escrever("modelos/runs.docx", zipar({ "word/document.xml": "<w:p>\n<w:r><w:t>Ful</w:t></w:r><w:r><w:t>ano</w:t></w:r>\n</w:p>" }))
    expect(achar()).toEqual([{ arquivo: "modelos/runs.docx!word/document.xml", linha: 2, termo: "fulano" }])
  })

  it("UTF-8 com byte inválido: procura no UTF-8 e no latin1", () => {
    escrever("src/misto.txt", Buffer.concat([Buffer.from("João\n", "utf8"), Buffer.from([0xff, 0x0a])]))
    expect(achar()).toEqual([{ arquivo: "src/misto.txt", linha: 1, termo: "joao" }])
  })

  it("inicial com ponto, _ ou - antes do sobrenome seguido de @", () => {
    escrever("dados/pessoas/p1.json", JSON.stringify({ nome: "Maria Clara Quaresma" }))
    escrever("src/k.ts", "// M.Quaresma@x.com\n// m_quaresma@x.com\n// m-acme@x.com\n// o quaresma assina\n")
    const r = achar().filter(a => a.arquivo === "src/k.ts")
    expect(r).toEqual([
      { arquivo: "src/k.ts", linha: 1, termo: "quaresma" },
      { arquivo: "src/k.ts", linha: 2, termo: "quaresma" },
      { arquivo: "src/k.ts", linha: 3, termo: "acme" },
    ])
  })

  it("zip quebrado: acusa como binário não verificado", () => {
    escrever("modelos/quebrado.xlsx", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]))
    expect(achar()).toEqual([{ arquivo: "modelos/quebrado.xlsx", linha: 0, termo: NAO_VERIFICADO }])
  })

  it("parte local de e-mail: nome+sobrenome e inicial+sobrenome colados, e uma letra antes do termo com @", () => {
    escrever("dados/pessoas/p1.json", JSON.stringify({ nome: "Maria Clara Quaresma" }))
    escrever("src/h.ts", "// mariaquaresma@x.com\n// mquaresma@x.com\n// racme@x.com\n// racme sem arroba\n")
    const r = achar().filter(a => a.arquivo === "src/h.ts")
    expect(r).toContainEqual({ arquivo: "src/h.ts", linha: 1, termo: "mariaquaresma" })
    expect(r).toContainEqual({ arquivo: "src/h.ts", linha: 2, termo: "mquaresma" })
    expect(r).toContainEqual({ arquivo: "src/h.ts", linha: 3, termo: "acme" })
    expect(r.some(a => a.linha === 4)).toBe(false)
  })

  it("separa sigla colada em palavra (ACMEPortal), escapes, entidades HTML e %XX", () => {
    escrever("src/i.ts", "const ACMEPortal = 1\nconst a = '\\u0046ulano'\n<p>Jo&atilde;o</p>\n<p>Jo&#227;o</p>\nhttps://x/Jo%C3%A3o\n")
    expect(achar().filter(a => a.arquivo === "src/i.ts").map(a => a.linha)).toEqual([1, 2, 3, 4, 5])
  })

  it("decodifica UTF-16 pelo BOM e cai para latin1 quando o UTF-8 não serve", () => {
    escrever("src/u16.txt", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("linha\nFulano\n", "utf16le")]))
    escrever("src/latin.txt", Buffer.from([0x4a, 0x6f, 0xe3, 0x6f, 0x0a]))
    const r = achar()
    expect(r).toContainEqual({ arquivo: "src/u16.txt", linha: 2, termo: "fulano" })
    expect(r).toContainEqual({ arquivo: "src/latin.txt", linha: 1, termo: "joao" })
  })

  it("número colado em letra, dentro de sequência maior de dígitos e PEP compacto, sem pontuação", () => {
    escrever("dados/projetos/p1.json", JSON.stringify({ pep: "504-E.11.1.00001" }))
    escrever("dados/integracoes/sap/ultimo.json", JSON.stringify({ rcs: [{ rc: "101000001" }] }))
    escrever("src/j.ts", "// RC101000001\n// 504E11100001\n// 1101000001\n// 00101000001\n// 101000002\n")
    expect(achar().filter(a => a.arquivo === "src/j.ts").map(a => a.linha)).toEqual([1, 2, 3, 4])
  })

  it("conta os termos e não deixa varredura fraca passar calada", () => {
    escrever("dados/projetos/ruim.json", "{ quebrado")
    const vazio = termosDaVarredura(cfgTeste(), path.join(raiz, "dados"))
    expect(vazio.jsonIlegiveis).toEqual([path.join(raiz, "dados", "projetos", "ruim.json")])
    expect(conferirTermos(vazio)).toMatch(/pessoas/)
    escrever("dados/pessoas/p1.json", JSON.stringify({ nome: "Maria Quaresma" }))
    expect(conferirTermos(termosDaVarredura(cfgTeste(), path.join(raiz, "dados")))).toMatch(/PEP/)
    escrever("dados/projetos/p1.json", JSON.stringify({ pep: "504-E.11.1.00001" }))
    const ok = termosDaVarredura(cfgTeste(), path.join(raiz, "dados"))
    expect(conferirTermos(ok)).toBeNull()
    expect(contarTermos(ok)).toMatchObject({ pessoas: 1, peps: 1, jsonIlegiveis: 1 })
  })

  it("nomes das pessoas de dados/pessoas (2 palavras ou mais) e o nome do usuário", () => {
    escrever("dados/pessoas/p1.json", JSON.stringify({ nome: "Maria Clara Quaresma" }))
    escrever("dados/pessoas/p2.json", JSON.stringify({ nome: "Beto" }))
    escrever("src/f.ts", "// pedir a Maria Clara Quaresma\n// Beto confere\n// maria.quaresma@x assina\n// Ana Souza revisa\n// Quaresma sozinho não\n")
    const r = achar().filter(a => a.arquivo === "src/f.ts")
    expect(r).toContainEqual({ arquivo: "src/f.ts", linha: 1, termo: "maria clara quaresma" })
    expect(r).toContainEqual({ arquivo: "src/f.ts", linha: 3, termo: "maria quaresma" })
    expect(r).toContainEqual({ arquivo: "src/f.ts", linha: 4, termo: "ana souza" })
    expect(r.some(a => a.linha === 2 || a.linha === 5)).toBe(false)
  })

  it("PEPs, AX, RCs e pedidos reais de dados/ (projetos e snapshots)", () => {
    escrever("dados/projetos/p1.json", JSON.stringify({ pep: "504-E.11.1.00001", nome: "Linha AX-1234 nova" }))
    escrever("dados/integracoes/sap/ultimo.json", JSON.stringify({ rcs: [{ rc: "101000001", pedido: "4500000001" }] }))
    escrever("src/g.ts", "// ex.: 504 - E.11.1.00001.381\n// AX 1234\n// RC 101000001\n// pedido 4500000001\n// pedido 4500000002\n")
    const r = achar().filter(a => a.arquivo === "src/g.ts").map(a => a.linha)
    expect(r).toEqual([1, 2, 3, 4])
  })

  it("termos: nome e sigla da empresa, contratada, fornecedores, domínios e termos da configuração", () => {
    const { textos } = termosDaVarredura(cfgTeste(), path.join(raiz, "dados"))
    const cfg = cfgTeste()
    for (const t of [cfg.empresa.nome, cfg.empresa.sigla, cfg.contratada.nome, ...cfg.fornecedores, ...cfg.empresa.dominiosEmail, cfg.contratada.dominioEmail, cfg.pessoas.eu, "fulano"])
      expect(textos).toContain(t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase())
  })

  it("CNPJ e CPF com dígito verificador válido; o inventado (que falha no dígito) e o liberado em permitidos passam", () => {
    // os válidos são montados aqui, com os dígitos calculados (um CNPJ ou CPF válido escrito no fonte seria acusado)
    const dv = (base, pesos) => { const r = base.reduce((a, d, i) => a + d * pesos[i], 0) % 11; return r < 2 ? 0 : 11 - r }
    const cnpj = raizNum => {
      const b = [...raizNum].map(Number)
      const d1 = dv(b, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]); const d2 = dv([...b, d1], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
      const s = `${raizNum}${d1}${d2}`
      return `${s.slice(0, 2)}.${s.slice(2, 5)}.${s.slice(5, 8)}/${s.slice(8, 12)}-${s.slice(12)}`
    }
    const cpf = raizNum => {
      const b = [...raizNum].map(Number)
      const d = n => { const r = (b.slice(0, n).reduce((a, x, i) => a + x * (n + 1 - i), 0) * 10) % 11; return r === 10 ? 0 : r }
      const d1 = d(9); b.push(d1); const d2 = d(10)
      const s = `${raizNum}${d1}${d2}`
      return `${s.slice(0, 3)}.${s.slice(3, 6)}.${s.slice(6, 9)}-${s.slice(9)}`
    }
    const [c1, c2, p1] = [cnpj("123456780001"), cnpj("987654320001"), cpf("123456789")]
    escrever("src/cnpj.ts", `// ${c1}\n// ${c1.replace(/\D/g, "")}\n// 11.111.111/0001-11\n// ${p1}\n// 111.111.111-11\n// ${c2}\n`)
    const cfg = cfgTeste()
    cfg.varredura.permitidos = [c2]
    const r = varrer({ raiz, cfg, dados: path.join(raiz, "dados") }).filter(a => a.arquivo === "src/cnpj.ts")
    expect(r.map(a => a.linha)).toEqual([1, 2, 4])
    expect(r[0].termo).toBe(`cnpj ${c1.replace(/\D/g, "")}`)
    expect(cnpjValido(c2)).toBe(true)
    expect(cpfValido(p1)).toBe(true)
    expect(cpfValido(p1.slice(0, -2) + "00")).toBe(false)
  })

  it("pessoas dos campos de pessoa dos snapshots (com quem, responsável, projetista, prestadores...)", () => {
    escrever("dados/integracoes/greendocs/ultimo.json", JSON.stringify({ itens: [{ item: "000-U-XXX-0001", comQuem: "Otavio Pires Lacerda, Suprimentos", participantes: [{ nome: "Rui Barcelos" }] }] }))
    escrever("dados/integracoes/rainbow/ultimo.json", JSON.stringify({ contratos: [{ empresas: [{ nome: "504 TERRAPLENA ENGENHARIA LTDA", cnpj: "1", prestadores: [{ nome: "LUCAS FERNANDES BRAGA" }] }] }] }))
    escrever("dados/integracoes/zeev/ultimo.json", JSON.stringify({ tarefas: [{ solicitante: "Iara Moraes" }], solicitacoes: [{ etapasZeev: [{ quem: "Gestor Técnico" }], dados: { Solicitante: "Tales Rocha" } }] }))
    escrever("dados/integracoes/alocados/ultimo.json", JSON.stringify({ projetos: [{ projetista: "Noemi Vasques", responsavelEmpresa: "Paulo Nery" }] }))
    escrever("src/p.ts", "// Otavio Lacerda\n// rui barcelos\n// Lucas Braga\n// Iara Moraes\n// Tales Rocha\n// Noemi Vasques\n// Paulo Nery\n// Gestor Técnico e Suprimentos\n")
    const linhas = achar().filter(a => a.arquivo === "src/p.ts").map(a => a.linha)
    expect([...new Set(linhas)]).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it("empresas dos snapshots (sem código e sem sufixo), códigos de fornecedor e números de documento do GreenDocs", () => {
    escrever("dados/integracoes/rainbow/ultimo.json", JSON.stringify({ contratos: [{ empresas: [{ nome: "504 TERRAPLENA ENGENHARIA LTDA" }] }] }))
    escrever("dados/integracoes/sap/ultimo.json", JSON.stringify({ contratos: [{ fornecedorCodigo: "70707", fornecedor: "VALEVERDE SERVICOS S/A" }] }))
    escrever("dados/integracoes/zeev/ultimo.json", JSON.stringify({ solicitacoes: [{ empresa: "424242 - QUARTZOLINA MONTAGENS LTDA" }] }))
    escrever("dados/integracoes/greendocs/ultimo.json", JSON.stringify({ itens: [{ item: "123-Q-ZZZ-0042", empresa: "Engenharia" }] }))
    escrever("src/e.ts", "// Terraplena Engenharia\n// fornecedor 70707\n// Valeverde\n// 424242 - Quartzolina\n// doc 123-Q-ZZZ-0042\n// a engenharia e os 707070 itens\n")
    const linhas = achar().filter(a => a.arquivo === "src/e.ts").map(a => a.linha)
    expect([...new Set(linhas)]).toEqual([1, 2, 3, 4, 5])
  })

  it("código da entidade nos números de documento (empresa.codigoDocumento)", () => {
    const cfg = cfgTeste()
    cfg.empresa.codigoDocumento = "QZX"
    escrever("src/doc.ts", "const re = /-U-QZX-/i\n")
    expect(varrer({ raiz, cfg, dados: path.join(raiz, "dados") }).filter(a => a.arquivo === "src/doc.ts").map(a => a.termo)).toContain("qzx")
  })

  it("caminho absoluto do Windows, unidade mapeada e caminho de rede; %VAR% e URL passam", () => {
    // montado em pedaços: o caminho inteiro escrito aqui seria acusado neste arquivo
    const dp = ":", b = "\\"
    escrever("src/c.mjs", [
      `const a = "C${dp}${b}${b}Users${b}${b}x"`,
      `const b = 'N${dp}${b}Pasta${b}Sub'`,
      `const c = "d${dp}/dados/x"`,
      `// ${b}${b}servidor01${b}compartilhada${b}a`,
      `const d = '%LOCALAPPDATA%${b}${b}Central${b}${b}x'`,
      "const e = 'https://x.com/a'",
      `const f = /${b}S:${b}s/`,
      `const g = "$" + "{raiz}${b}${b}SAP${b}${b}Pasta"`,
    ].join("\n"))
    const r = achar().filter(a => a.arquivo === "src/c.mjs")
    expect([...new Set(r.map(a => a.linha))]).toEqual([1, 2, 3, 4])
  })

  it("nomes de projeto (2 palavras que importam) de dados/projetos e títulos do EngV10", () => {
    escrever("dados/projetos/p1.json", JSON.stringify({ nome: "Retrofit Esteira Sul" }))
    escrever("dados/projetos/p2.json", JSON.stringify({ nome: "NR10" }))
    escrever("dados/integracoes/engv10/ultimo.json", JSON.stringify({ fasts: [{ titulo: "Troca dos Ventiladores Leste" }] }))
    escrever("src/n.ts", "// projeto Retrofit Esteira Sul\n// adequar NR10\n// troca dos ventiladores leste\n")
    expect(achar().filter(a => a.arquivo === "src/n.ts").map(a => a.linha)).toEqual([1, 3])
  })

  it("passada espremida: classe de regex, escapes e separadores não escondem empresa nem usuário", () => {
    escrever("src/q.ts", String.raw`const EU = /an[aá] ?sou[zs]a/i
const x = 'E.m.p.r.e.s.a Exemplo'
const y = /contratada\sexemplo/
`)
    const termos = achar().filter(a => a.arquivo === "src/q.ts").map(a => [a.linha, a.termo])
    expect(termos).toContainEqual([1, "anasouza (espremido)"])
    expect(termos).toContainEqual([2, "empresaexemplo (espremido)"])
    expect(termos).toContainEqual([3, "contratadaexemplo (espremido)"])
  })

  it("primeiro nome do usuário e da prioridade de e-mails em identificador e e-mail; sozinho com maiúscula passa", () => {
    escrever("src/r.ts", "const emailBruno = 1\nconst carla_id = 2\nconst bruno = 3\n// bruno@x.com\n// c.carla@x.com\n// Prezado Bruno, bom dia\nconst brunoso = 4\n")
    const r = achar().filter(a => a.arquivo === "src/r.ts")
    expect([...new Set(r.map(a => a.linha))]).toEqual([1, 2, 3, 4, 5])
  })

  it("resumo conta por pasta de primeiro nível", () => {
    const r = resumir([{ arquivo: "src/a.ts", linha: 1, termo: "x" }, { arquivo: "src/b/c.ts", linha: 2, termo: "y" }, { arquivo: "README.md", linha: 1, termo: "x" }])
    expect(r).toEqual({ src: 2, "(raiz)": 1 })
  })

  it("lerIgnorados entende pasta, curinga, âncora e negação", () => {
    escrever(".gitignore", "dados/\n/config/central.json\n*.tgz\nscripts/_local/\n!manter.tgz\n")
    const ign = lerIgnorados(raiz)
    expect(ign("dados", true)).toBe(true)
    expect(ign("src/dados", true)).toBe(true)
    expect(ign("dados", false)).toBe(false)
    expect(ign("config/central.json", false)).toBe(true)
    expect(ign("x/config/central.json", false)).toBe(false)
    expect(ign("a/b.tgz", false)).toBe(true)
    expect(ign("manter.tgz", false)).toBe(false)
    expect(ign("scripts/_local", true)).toBe(true)
    expect(ign("config/central.exemplo.json", false)).toBe(false)
  })

  it(".git/info/exclude pula só o que o git não acompanha (README e logos locais, 02/12/2026)", () => {
    escrever(".gitignore", "dados/\n")
    escrever(".git/info/exclude", "# local\n/README.md\npublic/\n/enviado.md\n")
    const ign = lerIgnorados(raiz, { acompanhados: () => ["enviado.md", "public/logo.png"] })
    expect(ign("README.md", false)).toBe(true)
    expect(ign("enviado.md", false)).toBe(false) // já está no git: sempre verificado
    expect(ign("public", true)).toBe(false) // pasta com arquivo do git dentro: entra na varredura
    expect(ign("dados", true)).toBe(true)
    // sem git: o exclude não vale
    expect(lerIgnorados(raiz, { acompanhados: () => null })("README.md", false)).toBe(false)
  })
})
