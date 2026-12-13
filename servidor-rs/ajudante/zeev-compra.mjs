// Ajudante da Nova compra no Zeev (server/zeev-compra.mjs): o servidor em Rust roteia, lê e grava os padrões e fala
// com a ponte; aqui roda o mesmo código de server/ (leitura de valor de src/regras, montagem da RC, pedido e leitura
// dos textos da IA, conferência da RC e o preencher.mjs do MCP do Zeev, que abre o Chrome visível e PARA antes do
// envio). Nunca envia.
//   { acao: "padroes-chaves" }                                -> as chaves do processos/rc-capex.json do MCP
//   { acao: "gerar", dados, projeto, corpo, padroes }         -> { rc, textos, motorTexto, avisoTexto? }
//   { acao: "conferir", projeto, pep, rc }                    -> { total } (o total da auditoria do preencher)
//   { acao: "validar" | "preencher", rc }                     -> { resultado, etapa } (só no PC, fora da nuvem)
// `padroes` é o que o Rust leu (`{ ok }`) ou o erro da leitura (`{ erro, sintaxe }`), lançado só quando a montagem
// da RC pede os padrões, como no Node. O "acabou de abrir" do preencher fica no Rust, que vive entre um pedido e
// outro; por isso a etapa que o MCP devolveu volta junto.

import path from "node:path"
import { pathToFileURL } from "node:url"
import { obterConfig, primeiroNome } from "../../server/config.mjs"
import { atender } from "./comum.mjs"
import { desviarUso } from "./uso-ia.mjs"

const consultor = () => primeiroNome(obterConfig().pessoas.eu)

await atender(async p => {
  // o cofre e o uso da IA olham CENTRAL_DADOS ao carregar; o Rust passa a pasta que ele usa
  if (p.dados) process.env.CENTRAL_DADOS = p.dados
  if (p.acao === "padroes-chaves") {
    const { chavesDoMcp } = await import("../../server/zeev-compra.mjs")
    return chavesDoMcp()
  }
  if (p.acao === "gerar") {
    // a IA da compra é só o Groq (tarefa zeev-compra): o uso contado volta ao Rust, que soma no ia-uso sem corrida
    await desviarUso()
    const { perguntarTarefa } = await import("../../server/ia-padrao.mjs")
    const { criarZeevCompra } = await import("../../server/zeev-compra.mjs")
    const padroes = {
      ler: async () => {
        if (p.padroes?.erro !== undefined) throw new (p.padroes.sintaxe ? SyntaxError : Error)(p.padroes.erro)
        return p.padroes?.ok
      },
    }
    const zeev = criarZeevCompra({ perguntar: pedido => perguntarTarefa("zeev-compra", pedido, 60000), padroes, consultor: consultor() })
    const { pep, tipo, contrato, itens, observacao, datas } = p.corpo ?? {}
    return zeev.gerar({ projeto: p.projeto, pep, tipo, contrato, itens, observacao, datas })
  }
  if (p.acao === "conferir") {
    const { criarZeevCompra } = await import("../../server/zeev-compra.mjs")
    const { total } = await import("../../server/rotas/zeev-compra.mjs")
    criarZeevCompra({ consultor: consultor() }).conferir(p.rc, { projeto: p.projeto, pep: p.pep })
    return { total: Math.round(total(p.rc) * 100) / 100 }
  }
  if (p.acao === "validar" || p.acao === "preencher") {
    const { criarZeevCompra } = await import("../../server/zeev-compra.mjs")
    let etapa
    // o mesmo endereço do importarPadrao de server/zeev-compra.mjs, guardando a etapa da resposta do MCP
    const importarMcp = async () => {
      const mcp = await import(pathToFileURL(path.join(process.env.ZEEV_MCP_DIR ?? obterConfig().mcps.zeev, "preencher.mjs")).href)
      return { prepararOuPreencher: async args => { const r = await mcp.prepararOuPreencher(args); etapa = r?.etapa; return r } }
    }
    const zeev = criarZeevCompra({ importarMcp, consultor: consultor() })
    const resultado = await zeev[p.acao](p.rc)
    return { resultado, etapa: etapa ?? null }
  }
  throw new Error(`Ação desconhecida: ${p.acao}`)
})
