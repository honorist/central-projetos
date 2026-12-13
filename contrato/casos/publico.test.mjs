// Casos do grupo publico: páginas de orientação sem login (conteúdo, anexos, pedido de visita) e a página HTML.
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { subir } from "../lancador.mjs"
import { caso, casoComTipo, etapaDaRota, ler, pularGrupo, requerEtapa } from "../ajuda.mjs"

const G = "publico"
const PULAR = pularGrupo(G)
const JSON_CENTRAL = { "Content-Type": "application/json", "X-Central": "1" }
let central
beforeAll(async () => { if (!PULAR) central = await subir() }, 60000)
afterAll(async () => { await central?.descer() })

const cru = (metodo, rota, corpo, extra = {}) => fetch(central.url + rota, {
  method: metodo,
  body: corpo === undefined ? undefined : (typeof corpo === "string" ? corpo : JSON.stringify(corpo)),
  headers: { ...JSON_CENTRAL, ...extra },
})

/** Resumo de uma resposta de arquivo: status, tipo, cabeçalhos que importam e o texto (os arquivos de teste são texto curto). */
async function arquivo(r) {
  const lida = await ler(r)
  const h = n => r.headers.get(n)
  return new Response(JSON.stringify({ tipo: lida.tipo, disposicao: h("content-disposition"), cache: h("cache-control"), nosniff: h("x-content-type-options"), csp: h("content-security-policy"), corpo: lida.corpo }), { status: r.status, headers: { "content-type": "application/json" } })
}

/** CPF válido montado na hora (a varredura do repositório barra CPF com dígito verificador certo escrito no arquivo). */
function cpfDeTeste(base) {
  const dv = (digitos) => {
    const soma = digitos.reduce((t, d, i) => t + d * (digitos.length + 1 - i), 0)
    const r = (soma * 10) % 11
    return r === 10 ? 0 : r
  }
  const d = base.split("").map(Number)
  d.push(dv(d))
  d.push(dv(d))
  return d.join("")
}

const VISITA = {
  empresa: "Empresa Exemplo Ltda",
  dataInicio: "2099-01-10",
  dataFim: "2099-01-10",
  horarioEntrada: "08:00",
  horarioSaida: "17:00",
  motivo: "Reunião de alinhamento inventada.",
  visitantes: [{ nome: "Pessoa Visitante Um", nascimento: "1990-01-01", documento: cpfDeTeste("123456789"), email: "visitante1@exemplo.com" }],
}

describe.skipIf(PULAR)("conteúdo das páginas", () => {
  it("GET /api/publico/orientacoes/:slug", async () => {
    const rota = { rota: "GET /api/publico/orientacoes/:slug" }
    await caso(G, rota, "cracha sem login", await central.anonimo("GET", "/api/publico/orientacoes/cracha"))
    await caso(G, rota, "visita sem login", await central.anonimo("GET", "/api/publico/orientacoes/visita"))
    await caso(G, rota, "slug desconhecido", await central.anonimo("GET", "/api/publico/orientacoes/outra"))
    await caso(G, rota, "slug com maiuscula", await central.anonimo("GET", "/api/publico/orientacoes/Cracha"))
    // o conteúdo publicado muda quando o master edita a página, e só os campos de conteúdo saem
    const ver = await (await central.master("GET", "/api/orientacoes/ori_cracha")).json()
    const edit = await central.master("PUT", "/api/orientacoes/ori_cracha", { dados: { titulo: "Crachá de exemplo", subtitulo: "Texto inventado", etapas: [{ titulo: "Primeira etapa", texto: "Passo inventado", prazo: "2 dias" }], secoes: [{ titulo: "Dúvidas", cor: "azul", lista: ["a", "b"], contatos: [{ nome: "Contato Exemplo", email: "contato@exemplo.com" }] }], endereco: { texto: "Rua Exemplo, 1", mapa: "https://exemplo.com/mapa" } }, versao: ver.atualizadoEm })
    expect(edit.status).toBe(200)
    await caso(G, rota, "cracha editado", await central.anonimo("GET", "/api/publico/orientacoes/cracha"))
    await caso(G, rota, "metodo diferente de GET", await central.anonimo("DELETE", "/api/publico/orientacoes/cracha"))
    await caso(G, rota, "caminho desconhecido sob publico", await central.anonimo("GET", "/api/publico/nao-existe"))
  })

  it("GET /api/publico/orientacoes/:slug/anexo/:nome", async () => {
    const rota = { rota: "GET /api/publico/orientacoes/:slug/anexo/:nome" }
    await caso(G, rota, "anexo ainda nao existe", await central.anonimo("GET", "/api/publico/orientacoes/cracha/anexo/guia.pdf"))
    await caso(G, rota, "extensao nao permitida", await central.anonimo("GET", "/api/publico/orientacoes/cracha/anexo/pagina.html"))
    await caso(G, rota, "slug desconhecido", await central.anonimo("GET", "/api/publico/orientacoes/outra/anexo/guia.pdf"))
    await caso(G, rota, "tentativa de sair da pasta", await central.anonimo("GET", "/api/publico/orientacoes/cracha/anexo/..%2F..%2Fusuarios.json"))
    await caso(G, rota, "caminho com segmento a mais", await central.anonimo("GET", "/api/publico/orientacoes/cracha/anexo/guia.pdf/mais"))
  })

  // o envio do anexo é rota interna da etapa 4 (rotas.json); os casos que dependem dele esperam essa etapa
  it.skipIf(requerEtapa(etapaDaRota("POST /api/orientacoes/:pagina/anexo")))("GET /api/publico/orientacoes/:slug/anexo/:nome com anexos enviados", async () => {
    const rota = { rota: "GET /api/publico/orientacoes/:slug/anexo/:nome" }
    const pdf = Buffer.from("%PDF-1.4 anexo inventado").toString("base64")
    const png = Buffer.from("png inventado").toString("base64")
    const xls = Buffer.from("planilha inventada").toString("base64")
    for (const [nome, base64] of [["guia.pdf", pdf], ["foto.png", png], ["modelo.xlsx", xls]]) {
      const up = await central.master("POST", "/api/orientacoes/ori_cracha/anexo", { nome, base64 })
      expect(up.status).toBe(201)
    }
    await caso(G, rota, "pdf abre no navegador", await arquivo(await central.anonimo("GET", "/api/publico/orientacoes/cracha/anexo/guia.pdf")))
    await caso(G, rota, "imagem abre no navegador", await arquivo(await central.anonimo("GET", "/api/publico/orientacoes/cracha/anexo/foto.png")))
    await caso(G, rota, "planilha baixa como anexo", await arquivo(await central.anonimo("GET", "/api/publico/orientacoes/cracha/anexo/modelo.xlsx")))
    await caso(G, rota, "arquivo inexistente com acento e espaco", await central.anonimo("GET", "/api/publico/orientacoes/cracha/anexo/n%C3%A3o%20existe.pdf"))
    await caso(G, rota, "outra pagina nao tem o arquivo", await central.anonimo("GET", "/api/publico/orientacoes/visita/anexo/guia.pdf"))
  })
})

describe.skipIf(PULAR)("pedido de visita", () => {
  it("POST /api/publico/visita", async () => {
    const rota = { rota: "POST /api/publico/visita" }
    // a semente deixa o formulário fechado
    await caso(G, rota, "formulario fechado", await central.anonimo("POST", "/api/publico/visita", VISITA))
    const ver = await (await central.master("GET", "/api/orientacoes/ori_visita")).json()
    const abre = await central.master("PUT", "/api/orientacoes/ori_visita", { dados: { formularioVisita: true }, versao: ver.atualizadoEm })
    expect(abre.status).toBe(200)
    await caso(G, { rota: "GET /api/publico/orientacoes/:slug" }, "visita com formulario aberto", await central.anonimo("GET", "/api/publico/orientacoes/visita"))

    // pedidos inválidos não contam no limite por origem
    await caso(G, rota, "sem empresa", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, empresa: "" }))
    await caso(G, rota, "data no passado", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, dataInicio: "2020-01-01", dataFim: "2020-01-01" }))
    await caso(G, rota, "data impossivel", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, dataInicio: "2099-02-30" }))
    await caso(G, rota, "fim antes do inicio", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, dataFim: "2099-01-09" }))
    await caso(G, rota, "saida antes da entrada", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, horarioSaida: "07:00" }))
    await caso(G, rota, "sem motivo", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, motivo: "  " }))
    await caso(G, rota, "sem visitantes", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, visitantes: [] }))
    await caso(G, rota, "nome incompleto", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, visitantes: [{ ...VISITA.visitantes[0], nome: "Pessoa" }] }))
    await caso(G, rota, "CPF invalido", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, visitantes: [{ ...VISITA.visitantes[0], documento: "111.111.111-11" }] }))
    await caso(G, rota, "email invalido", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, visitantes: [{ ...VISITA.visitantes[0], email: "sem-arroba" }] }))
    await caso(G, rota, "nascimento no futuro", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, visitantes: [{ ...VISITA.visitantes[0], nascimento: "2098-01-01" }] }))
    await caso(G, rota, "estrangeiro sem documento", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, visitantes: [{ ...VISITA.visitantes[0], estrangeiro: true, documento: "" }] }))
    await caso(G, rota, "corpo nao e objeto", await central.anonimo("POST", "/api/publico/visita", "[]"))

    // cinco pedidos válidos cabem no limite por origem; o sexto volta 429
    await caso(G, rota, "pedido valido", await central.anonimo("POST", "/api/publico/visita", VISITA))
    await caso(G, rota, "pedido de estrangeiro com refeicao e internet", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, refeicao: true, internet: true, dataFim: "2099-01-12", visitantes: [{ nome: "Visitor Example", nascimento: "1985-05-05", estrangeiro: true, documento: "ab123456", email: "visitor@exemplo.com" }] }))
    await caso(G, rota, "campo isca preenchido grava como suspeito", await central.anonimo("POST", "/api/publico/visita", { ...VISITA, site: "http://spam.exemplo" }))
    await caso(G, rota, "quarto pedido", await central.anonimo("POST", "/api/publico/visita", VISITA))
    await caso(G, rota, "quinto pedido", await central.anonimo("POST", "/api/publico/visita", VISITA))
    await caso(G, rota, "sexto pedido passa do limite", await central.anonimo("POST", "/api/publico/visita", VISITA))
    // quem chega por proxy conta pela própria origem só se o servidor escuta fora do PC; aqui conta a do socket
    await caso(G, rota, "sem cabecalho da Central", await fetch(`${central.url}/api/publico/visita`, { method: "POST", body: JSON.stringify(VISITA) }))

    // os cinco pedidos gravados aparecem na coleção interna (a lista só tem o que vale conferir do formato)
    const lista = await (await central.master("GET", "/api/visitas")).json()
    expect(lista.registros).toHaveLength(5)
    const resumo = lista.registros.map(v => ({ empresa: v.empresa, estado: v.estado, suspeito: v.suspeito === true, visitantes: v.visitantes.length, refeicao: v.refeicao, internet: v.internet, dataFim: v.dataFim, documentosGravados: v.visitantes.map(x => typeof x.documento === "string" && x.documento.length) })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    await caso(G, rota, "o que ficou gravado", new Response(JSON.stringify(resumo), { headers: { "content-type": "application/json" } }))
  })
})

describe.skipIf(PULAR)("página HTML", () => {
  it("GET /orientacoes/:slug", async () => {
    const rota = { rota: "GET /orientacoes/:slug" }
    const cab = r => ({ cache: r.headers.get("cache-control"), nosniff: r.headers.get("x-content-type-options"), referrer: r.headers.get("referrer-policy") })
    const um = await central.anonimo("GET", "/orientacoes/cracha")
    const cabecalhos = cab(um)
    const lida = await ler(um)
    await caso(G, rota, "cracha sem login", new Response(JSON.stringify({ tipo: lida.tipo, ...cabecalhos, corpo: lida.corpo }), { status: um.status, headers: { "content-type": "application/json" } }))
    const dois = await central.anonimo("GET", "/orientacoes/visita/")
    await caso(G, rota, "visita com barra no fim", new Response(JSON.stringify({ tipo: (await ler(dois)).tipo }), { status: dois.status, headers: { "content-type": "application/json" } }))
    await caso(G, rota, "slug desconhecido", await central.anonimo("GET", "/orientacoes/outra"))
    await caso(G, rota, "POST cai no front estatico (200 com o index)", await central.anonimo("POST", "/orientacoes/cracha", {}))
  })
})
