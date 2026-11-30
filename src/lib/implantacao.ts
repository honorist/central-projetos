// O que a Central preenche na ata do KOM interno de passagem para a implantação (o modelo da
// Engenharia). Só o que ela sabe: o resto fica com o "xxxxx" do modelo, para o usuário completar.

import type { Pessoa, Projeto, ResumoCronograma, Snapshots } from "./tipos"
import { comprasDoProjeto } from "./reportMensal"
import { divisaoDe, equipeDoProjeto, membrosComFuncao } from "./pessoas"
import { financeiroDoProjeto, objetivoDoProjeto } from "./vinculos"
import { divisaoDaEmpresa, ehDivisaoDaEmpresa } from "@/lib/configPublica"

type Celula = string | { trocar: [string, string | undefined][] }
export interface DadosAta { celulas: Record<string, Record<string, Celula>> }

const dataBr = (iso?: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : undefined)
const limparNome = (s?: string) => (s ?? "").replace(/\s*\(nome do Notion\)\s*/i, "").trim()

/** Meses entre duas datas AAAA-MM-DD, arredondado. */
function meses(ini?: string, fim?: string) {
  if (!ini || !fim) return undefined
  const d = (Date.parse(fim) - Date.parse(ini)) / (30.44 * 86400000)
  return d > 0 ? Math.max(1, Math.round(d)) : undefined
}

/** Ano do CAPEX pelo PEP (504-E.99.9.00001 → 2099); sem PEP, o do início. */
function anoCapex(p: Projeto) {
  const m = /^\d+-[A-Z]\.(\d{2})\./i.exec(p.pep ?? "")
  return m ? `20${m[1]}` : p.inicio?.slice(0, 4)
}

/**
 * Células do modelo que a Central preenche. Abas e células são as do modelo
 * "Engenharia - Modelo Ata de Reunião - Alinhamento Interno - Projeto".
 */
export function dadosAtaImplantacao(p: Projeto, snaps: Snapshots, cronograma: ResumoCronograma | undefined, hoje: string, pessoas: Pessoa[] = []): DadosAta {
  const fin = financeiroDoProjeto(p, snaps.sap)
  // a equipe do organograma do projeto: quem tem cada função da ata e os clientes internos
  const equipe = equipeDoProjeto(p, pessoas)
  const comFuncao = (re: RegExp) => membrosComFuncao(p, pessoas, re).map(m => m.pessoa.nome)
  const nomes = (l: string[]) => (l.length ? l.join(", ") : undefined)
  const consultor = nomes(comFuncao(/consultor|coordenador do projeto/)) ?? p.responsavel
  // "Rótulo: *" troca a linha inteira do modelo que começa com o rótulo, seja qual for o nome que o modelo traz
  // (o servidor, em preencherModelo); sem ninguém com a função, fica o nome do modelo
  const linhaEquipe = (rotulo: string, re: RegExp): [string, string | undefined] => {
    const n = nomes(comFuncao(re))
    return [`${rotulo}: *`, n ? `${rotulo}: ${n}` : undefined]
  }
  const cliente = (area: "Operação" | "Manutenção" | "Segurança"): [string, string | undefined] => {
    // pela divisão do cadastro: Operação = divisão Área da empresa, Manutenção = divisão Manutenção; Segurança =
    // quem da empresa tem segurança no cargo/função. Com "cliente" na função, só esses.
    const daEmpresa = equipe.filter(m => ehDivisaoDaEmpresa(divisaoDe(m.pessoa)))
    const daColuna = area === "Operação" ? daEmpresa.filter(m => divisaoDe(m.pessoa) === divisaoDaEmpresa("Área"))
      : area === "Manutenção" ? daEmpresa.filter(m => divisaoDe(m.pessoa) === divisaoDaEmpresa("Manutenção"))
        : daEmpresa.filter(m => divisaoDe(m.pessoa) === divisaoDaEmpresa("Segurança") || /seguran/i.test(`${m.funcao ?? ""} ${m.pessoa.cargo ?? ""}`))
    const clientes = daColuna.filter(m => /cliente/i.test(m.funcao ?? ""))
    const daArea = clientes.length ? clientes : daColuna
    return [`${area}: xxxxx (Nome/E-mail)`, daArea.length ? `${area}: ${daArea.map(m => `${m.pessoa.nome}${m.pessoa.email ? ` (${m.pessoa.email})` : ""}`).join("; ")}` : undefined]
  }
  // lista de presença: a equipe toda (até as 30 linhas do modelo, 11 a 40)
  const presenca: Record<string, string> = {}
  equipe.slice(0, 30).forEach((m, i) => {
    presenca[`A${11 + i}`] = m.pessoa.nome
    if (m.pessoa.email) presenca[`C${11 + i}`] = m.pessoa.email
    if (m.pessoa.empresa) presenca[`F${11 + i}`] = m.pessoa.empresa
  })
  const emReal = fin.moeda === "BRL"
  const valorPedido = (x: (typeof fin.pedidos)[number]) => (emReal ? (x.realBrl ?? 0) + (x.compromissoBrl ?? 0) : (x.realUsd ?? 0) + (x.compromissoUsd ?? 0))
  const pedidos = [...fin.pedidos].sort((a, b) => valorPedido(b) - valorPedido(a))
  // contratada: os fornecedores dos pedidos, o de maior valor primeiro
  const porFornecedor = new Map<string, number>()
  for (const x of pedidos) { const n = limparNome(x.fornecedor); if (n) porFornecedor.set(n, (porFornecedor.get(n) ?? 0) + valorPedido(x)) }
  const fornecedores = [...porFornecedor].sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 3)
  const pcs = pedidos.slice(0, 3).map(x => `${x.pedido}${limparNome(x.fornecedor) ? ` (${limparNome(x.fornecedor)})` : ""}`)
  const marco = (re: RegExp) => cronograma?.marcos.find(m => re.test(m.nome))
  const dataBook = marco(/data\s*-?\s*book/i), aceite = marco(/aceite/i)
  const duracao = meses(p.inicio, p.fim)
  const objetivo = objetivoDoProjeto(p, snaps.engv10).texto.replace(/\n\s*\n+/g, "\n").trim()
  const compras = comprasDoProjeto(fin, hoje.slice(0, 7), snaps.sap?.cambio?.usdBrl)
  const mostradas = compras.slice(0, 8)
  // curta: "Pedido 4599990001: Serviços NR-20 · ACME (RC 109999001)"; RC sem pedido diz a situação
  const situacao = (c: (typeof compras)[number]) => (c.tipo === "pedido" ? /\((RC [^)]+)\)/.exec(c.situacao)?.[1] : c.situacao)
  const linhaCompra = (c: (typeof compras)[number]) => `- ${c.tipo === "pedido" ? "Pedido" : "RC"} ${c.numero}: ${[c.descricao, limparNome(c.fornecedor)].filter(Boolean).join(" · ")}${situacao(c) ? ` (${situacao(c)})` : ""}`

  return {
    celulas: {
      "Lista de presença": {
        G4: dataBr(hoje)!,
        ...(consultor ? { D5: consultor } : {}),
        D6: [p.pep, p.nome].filter(Boolean).join(" – "),
        ...(anoCapex(p) ? { B7: `CAPEX ${anoCapex(p)}` } : {}),
        D7: "REUNIÃO KOM INTERNO – Passagem para implantação",
        ...presenca,
      },
      "Ata de reunião": {
        // 1.1: os nomes da equipe do projeto no lugar do modelo (o que a equipe não tem fica como no modelo)
        B9: { trocar: [
          ["Consultor (coordenador do projeto): xxxxx", consultor ? `Consultor (coordenador do projeto): ${consultor}` : undefined],
          linhaEquipe("Coordenador de Implantação", /coordenador de implantacao/),
          linhaEquipe("Líder de Implantação", /lider de implantacao/),
          linhaEquipe("Planejamento", /planejamento/),
          linhaEquipe("Técnico de Segurança do Trabalho", /seguranca do trabalho/),
          linhaEquipe("Técnido de Materiais", /materiais/),
          linhaEquipe("Controle de documentação", /documentacao/),
        ] },
        // 4.1: clientes internos (colunas Operação, Manutenção e Segurança do organograma)
        B20: { trocar: [cliente("Operação"), cliente("Manutenção"), cliente("Segurança")] },
        B10: { trocar: [["Contratada: xxxxx", fornecedores.length ? `Contratada: ${fornecedores.join(", ")}` : undefined]] },
        C10: { trocar: [["Descrição breve do escopo: xxxxx", objetivo ? `Descrição breve do escopo: ${objetivo}` : undefined]] },
        B12: { trocar: [
          ["- Numeração do PC: xxxxx", pcs.length ? `- Numeração do PC: ${pcs.join(", ")}` : undefined],
          ["- Duração do Projeto: xxxxx", duracao ? `- Duração do Projeto: ${duracao} meses` : undefined],
          ["- Início Contratual: xxxxx", p.inicio ? `- Início Contratual: ${dataBr(p.inicio)} (linha de base do cronograma)` : undefined],
          ["- Término Contratual: xxxxx", p.fim ? `- Término Contratual: ${dataBr(p.fim)} (linha de base do cronograma)` : undefined],
          ["- Data Book: xxxxx", dataBook ? `- Data Book: ${dataBr(dataBook.data)}` : undefined],
          ["- Aceite Final: xxxxx", aceite ? `- Aceite Final: ${dataBr(aceite.data)}` : undefined],
        ] },
        // 5.2: o que já foi comprado ou está em compra no SAP (os prazos de entrega o usuário completa)
        ...(mostradas.length ? { C25: [`Compras no SAP (${dataBr(snaps.sap?.data) ?? "última coleta"}):`, ...mostradas.map(linhaCompra), ...(compras.length > mostradas.length ? [`+ ${compras.length - mostradas.length} outras (ver na Central)`] : []), "Prazos de entrega: xxxxx"].join("\n") } : {}),
      },
    },
  }
}
