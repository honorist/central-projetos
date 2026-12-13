// Dados inventados para a suíte de contrato. O repositório é público: nada aqui vem de dado real.
// Grava no mesmo formato em disco que server/armazem.mjs lê:
//   <dados>/<colecao>/<id>.json            registros das coleções
//   <dados>/_versoes/<colecao>/<id>/<atualizadoEm com hifens>.json   versão anterior
//   <dados>/_lixeira/<colecao>/<id>.<ISO com hifens>.json            excluídos
// e os arquivos soltos que as rotas leem direto (divisoes.json, paradas.json, contratos-acompanhados.json,
// quadros/<projeto>/cena.json, materiais/config.json, integracoes/cronogramas/ultimo.json).
// O Node lê esta pasta direto; o Rust recebe a mesma pasta pelo subcomando `importar` (ver comandoDeImportar em
// lancador.mjs), que precisa ler exatamente este formato.
import fs from "node:fs"
import path from "node:path"

const T0 = "2026-01-10T12:00:00.000Z"
const T1 = "2026-01-11T12:00:00.000Z"

function gravar(arquivo, dados) {
  fs.mkdirSync(path.dirname(arquivo), { recursive: true })
  fs.writeFileSync(arquivo, JSON.stringify(dados, null, 2) + "\n", "utf8")
}

/** Cada registro leva criadoEm e atualizadoEm, como o armazém grava. */
const reg = (id, campos, atualizadoEm = T1) => ({ id, ...campos, criadoEm: T0, atualizadoEm })

export const PROJETOS = [
  reg("p_exemplo1", { nome: "Projeto Exemplo A", area: "Geral", fase: "FEL 1", status: "Em andamento", prioridade: "Média" }),
  reg("p_exemplo2", { nome: "Projeto Exemplo B", area: "Geral", fase: "FEL 2", status: "Em andamento", prioridade: "Alta" }),
  reg("p_exemplo3", { nome: "Projeto Exemplo C", area: "Geral", fase: "FEL 3", status: "Em andamento", prioridade: "Baixa" }),
]
export const PESSOAS = [
  reg("u_exemplo1", { nome: "Pessoa Teste 1", cargo: "Analista Exemplo", divisao: "Engenharia" }),
  reg("u_exemplo2", { nome: "Pessoa Teste 2", cargo: "Coordenador Exemplo", divisao: "Engenharia" }),
  reg("u_exemplo3", { nome: "Pessoa Teste 3", cargo: "Técnico Exemplo", divisao: "Implantação" }),
]
export const NOTAS = [
  reg("n_exemplo1", { titulo: "Nota Exemplo 1", texto: "Texto inventado da nota 1.", projetoId: "p_exemplo1" }),
  reg("n_exemplo2", { titulo: "Nota Exemplo 2", texto: "Texto inventado da nota 2.", projetoId: "p_exemplo2" }),
]
export const ORIENTACOES = [
  reg("ori_cracha", { titulo: "Orientação Exemplo de Crachá", etapas: [] }),
  reg("ori_visita", { titulo: "Orientação Exemplo de Visita", etapas: [] }),
]

const COLECOES_SEMEADAS = { projetos: PROJETOS, pessoas: PESSOAS, notas: NOTAS, orientacoes: ORIENTACOES }

/** Grava a semente em `pastaDados` (a pasta é criada se não existir). */
export function semear(pastaDados) {
  for (const [colecao, registros] of Object.entries(COLECOES_SEMEADAS)) {
    for (const r of registros) gravar(path.join(pastaDados, colecao, `${r.id}.json`), r)
  }
  // uma versão anterior do primeiro projeto: o nome é o atualizadoEm com hifens
  const antigo = reg("p_exemplo1", { nome: "Projeto Exemplo A (antes)", area: "Geral", fase: "FEL 1", status: "Em andamento" }, T0)
  gravar(path.join(pastaDados, "_versoes", "projetos", "p_exemplo1", `${T0.replace(/[:.]/g, "-")}.json`), antigo)
  // um projeto excluído ontem, na lixeira com a data no nome (a lixeira das coleções é limpa após 90 dias,
  // então a data tem de ser recente, não fixa)
  const ontem = new Date(Date.now() - 86400000).toISOString()
  const excluido = reg("p_excluido1", { nome: "Projeto Exemplo Excluído", area: "Geral", fase: "FEL 1", status: "Em andamento" })
  gravar(path.join(pastaDados, "_lixeira", "projetos", `p_excluido1.${ontem.replace(/[:.]/g, "-")}.json`), excluido)

  // divisoes: lista de textos
  gravar(path.join(pastaDados, "divisoes.json"), ["Engenharia", "Implantação", "EMPX - Área"])
  // paradas gerais: uma por unidade
  gravar(path.join(pastaDados, "paradas.json"), {
    G1: { inicio: "2026-03-01", duracaoDias: 10, projetoIds: ["p_exemplo1", "p_exemplo2"] },
    G2: { inicio: "2026-06-01", duracaoDias: 12, projetoIds: ["p_exemplo3"] },
    atualizadoEm: T1,
  })
  // contratos acompanhados (aba Contratos)
  gravar(path.join(pastaDados, "contratos-acompanhados.json"), [
    { contrato: "4000000001", valor: 1000, fornecedorCodigo: "100001", fornecedor: "Fornecedor A" },
    { contrato: "4000000002", fornecedor: "Fornecedor B" },
  ])
  // quadros: o desenho de dois projetos (e uma imagem colada no primeiro)
  for (const projeto of ["p_exemplo1", "p_exemplo2"]) {
    gravar(path.join(pastaDados, "quadros", projeto, "cena.json"), { projeto, elementos: [{ id: "e1", type: "rectangle" }], fundo: {}, criadoEm: T0, atualizadoEm: T1 })
  }
  gravar(path.join(pastaDados, "quadros", "p_exemplo1", "imagens", "img_exemplo1.json"), { id: "img_exemplo1", mimeType: "image/png", dataURL: "data:image/png;base64,iVBORw0KGgo=", created: 1768000000000 })
  // cronogramas: coleta guardada (a pasta de rede não existe nos testes)
  gravar(path.join(pastaDados, "integracoes", "cronogramas", "ultimo.json"), {
    data: "2026-01-11", coletadoEm: T1, pc: "PC-EXEMPLO", pasta: "Cronogramas Exemplo",
    arquivos: ["Cronograma Exemplo A.mpp", "Cronograma Exemplo B.mpp"], resumos: {}, erros: {},
  })
  // materiais: a configuração dos pedidos (um arquivo só, quatro campos de texto; os modelos .xlsx não são semeados)
  gravar(path.join(pastaDados, "materiais", "config.json"), { solicitante: "Pessoa Teste 1", consultor: "Pessoa Teste 2", para: "compras@exemplo.com", cc: "copia@exemplo.com" })
}
