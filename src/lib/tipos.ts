// Domínio da Central. Datas são strings ISO (AAAA-MM-DD ou ISO completo nos
// carimbos), valores em número (reais).

export interface Base {
  id: string
  criadoEm: string
  atualizadoEm: string
}

import { AREAS_EQUIPE, FASES, PRIORIDADES, STATUS_PROJETO, STATUS_TAREFA } from "../regras/listas.ts"

// Listas fixas: a fonte é src/regras/listas.ts (a mesma do servidor).
export { AREAS_EQUIPE, FASES, PRIORIDADES, STATUS_PROJETO, STATUS_TAREFA }

export type Fase = (typeof FASES)[number]
export type StatusProjeto = (typeof STATUS_PROJETO)[number]
export type Prioridade = (typeof PRIORIDADES)[number]
export type StatusTarefa = (typeof STATUS_TAREFA)[number]

/** Mesmos tipos do server/esquema.mjs (TIPOS_MARCO). */
export type TipoMarco = "fase" | "implantacao" | "report" | "cronograma" | "outro"
export interface Marco { data: string; tipo: TipoMarco; texto: string }

export interface Projeto extends Base {
  nome: string
  codigo?: string
  fast?: number
  pep?: string
  pepsFilhos?: string[]
  fase?: Fase
  /** Etapa da norma de gestão (lib/normaProjeto); sem ela, vale a que corresponde à fase. */
  etapaNorma?: "Estudo" | "Planejamento" | "Suprimentos" | "Engenharia" | "Implantação" | "Comissionamento" | "Encerramento"
  /** Pastas da norma que este projeto não precisa ter ("02", "13/06"). */
  pastasNaoSeAplica?: string[]
  /** Tags e materiais pedidos ao técnico de materiais (lib/materiais). */
  materiais?: { itens: import("./materiais").ItemMaterial[] }
  status?: StatusProjeto
  prioridade?: Prioridade
  responsavel?: string
  area?: string
  budget?: number
  inicio?: string
  fim?: string
  tags?: string[]
  descricao?: string
  /** Objetivos do projeto (report mensal); vazio = o do FAST no EngV10 */
  objetivos?: string
  /** Texto que identifica os itens do projeto no GreenDocs (prefixo do item, agrupamento ou nome). */
  greendocsChaves?: string[]
  /** projetos do GreenDocs sem o PEP no nome, ligados pelo usuário (29/11/2026); entram na coleta */
  greendocsProjetos?: string[]
  /** sugestões de projeto do GreenDocs que o usuário disse "Não é" */
  greendocsRecusados?: string[]
  /** pessoas (pessoaId) que o usuário tirou do organograma e não voltam sozinhas pelo GreenDocs */
  equipeRecusados?: string[]
  /** Ids ou códigos dos projetos no portal dos Alocados (da contratada). */
  alocadosIds?: string[]
  /** Centros de custo usados nas RCs pagas por CC (Zeev). */
  centrosCusto?: string[]
  /** Nº de solicitações do Zeev ligadas à mão (o PEP no Zeev ainda é outro, ou não tem PEP). */
  zeevVinculados?: string[]
  /** Termos do GreenDocs ligados à mão (antigos, sem o PEP ou de outro tipo de item); a coleta atualiza a situação. */
  termosLigados?: TermoLigado[]
  /** Cliente (área) que recebe o report mensal deste projeto. */
  clienteId?: string
  /** Nome da pasta do projeto em empresa.pastaProjetos (atas e documentos vão para lá). */
  pasta?: string
  /** Arquivos da pasta do projeto fixados no Resumo (caminho relativo à pasta). */
  arquivosFixos?: string[]
  /** Arquivos da pasta ligados ou recusados à mão em cada pedido do SAP (aba Financeiro). */
  arquivosPedidos?: Record<string, { ligados?: string[]; recusados?: string[] }>
  /** Data (AAAA-MM-DD) em que a ata de passagem para a implantação foi gerada. */
  passagemImplantacao?: string
  /** Organograma do projeto: a equipe da engenharia e da área (pessoas do cadastro). */
  equipe?: MembroEquipe[]
  /** Posição dos cartões no app Organograma (ajuste, ordemManual, observação), por pessoaId. */
  organogramaAjustes?: Record<string, Record<string, unknown>>
  /** Marcos gravados na linha do tempo (mudança de fase, ata de implantação, report, cronograma ligado). */
  marcos?: Marco[]
  /** Itens do checklist do gate marcados à mão (lib/checklist): "<gate>:<item>" -> feito. */
  checklist?: Record<string, boolean>
  /** Cronograma do MS Project (.mpp) do projeto, na pasta da carteira: só este arquivo é lido. */
  cronograma?: string
  /** Sobra da migração do Notion (21/10/2026): fica gravado nos 4 projetos importados, mas a tela não mostra nem edita. */
  notionUrl?: string
  /** De onde o projeto foi importado (URL da página do Notion); gravado pelo scripts/importar.mjs. */
  chaveImportacao?: string
  arquivado?: boolean
}

export interface Tarefa extends Base {
  titulo: string
  projetoId?: string
  status: StatusTarefa
  prioridade?: Prioridade
  prazo?: string
  responsavel?: string
  notas?: string
  origem?: "manual" | "sugerida" | "ata"
  /** Chave da pendência que gerou a sugestão, para não sugerir de novo. */
  chaveOrigem?: string
  descartada?: boolean
  concluidaEm?: string
  /** ata que gerou a tarefa (origem "ata") */
  notaId?: string
  /** RC, OS do Zeev ou documento citados na reunião */
  links?: LinkTarefa[]
  /** passos da tarefa, marcados um a um no detalhe (05/12/2026) */
  subtarefas?: Subtarefa[]
}

export interface Subtarefa { id: string; titulo: string; feito: boolean }

export interface Nota extends Base {
  projetoId?: string
  titulo: string
  data: string
  tipo?: "Ata" | "Nota" | "Decisão"
  participantes?: string[]
  texto: string
  /** ata gravada pela Central: a transcrição automática inteira ("[00:03:12] Eu: ...") */
  transcricao?: string
  /** temas da rede de reuniões, sem o "#" ("termopares", "parada-geral") */
  tags?: string[]
  /** aba Notas (29/11/2026): o que foi decidido e os riscos, organizados pela IA e revisados pelo usuário */
  decisoes?: string[]
  riscos?: string[]
  organizadaEm?: string
  /** convidados do compromisso no Outlook / lista do Teams (destinatários do rascunho da ata) */
  convidados?: string[]
}

/** Link de uma tarefa para o item citado na reunião. */
export interface LinkTarefa {
  tipo: "rc" | "zeev" | "doc"
  id: string
  rotulo: string
}

/** Áreas antigas do organograma do projeto, só para ler dados gravados antes da divisão (lista em regras/listas.ts). */
export type AreaEquipe = (typeof AREAS_EQUIPE)[number]

/**
 * Divisão de cada pessoa no cadastro: é a moldura (tracejado) dela no organograma do projeto.
 * A lista é editável na tela Pessoas (dados/divisoes.json); sem o arquivo, empresa.divisoes da configuração.
 */
export type Divisao = string

/** Cadastro único de pessoas: quem está nos organogramas dos projetos e é achado pelo nome nos sistemas. */
export interface Pessoa extends Base {
  nome: string
  /** Consultor, Engenheiro, Projetista (da contratada), Gestor ou Outro */
  papel?: string
  cargo?: string
  /** a sigla da empresa, a contratada, um fornecedor ou PJ (dá a cor do cartão) */
  empresa?: string
  /** divisão: Engenharia, Implantação ou da empresa (Área, Manutenção, Suprimentos, Outros); vira a moldura no organograma */
  divisao?: Divisao
  /** antigo (antes da divisão): só lido para sugerir a divisão */
  area?: AreaEquipe | "Suprimentos" | "Outra"
  email?: string
  /** como a pessoa aparece no GreenDocs, SAP, Zeev, Alocados ("ANA M SOUZA", "Bruno C. Dias") */
  outrosNomes?: string[]
  origem?: "organograma" | "orgchart" | "greendocs" | "zeev" | "manual"
}

/** Uma pessoa na equipe de um projeto (organograma): função e a quem responde. A divisão vem do cadastro. */
export interface MembroEquipe {
  pessoaId: string
  funcao?: string
  /** antigo: a divisão agora é a do cadastro da pessoa */
  area?: AreaEquipe
  /** pessoaId do chefe neste projeto (mesma coluna); vazio = topo da coluna */
  reportaA?: string
  /** entrou sozinha por estar com documento do projeto no GreenDocs (29/11/2026) */
  origem?: "greendocs"
}

export interface Visao extends Base {
  nome: string
  tipo: "tabela" | "quadro" | "galeria" | "linha"
  filtros?: { texto?: string; fase?: string; status?: string; responsavel?: string; area?: string }
  agruparPor?: "fase" | "status" | "responsavel" | "prioridade"
  /** ordenação da tabela, caixa "arquivados" e colunas visíveis (visões antigas não têm: ficam como estão) */
  ordem?: { col: string; desc: boolean }
  arquivados?: boolean
  colunas?: string[]
  /** visão salva de outra tabela (Pessoas, Documentos...) ou a lista de favoritos: ver lib/preferencias */
  tela?: string
  estado?: unknown
}

/** Item de integração que o usuário mandou tirar da lista (ex.: email que não precisa de resposta). */
export interface Descarte extends Base {
  /** "rc-contrato": RC de contrato que a coleta do SAP não deve mais reler na ME53N (chave = número da RC) */
  /** "acao-hoje": item que o usuário tirou de "O que pede ação" da Hoje (chave = chave da ação, ex.: "zeev:123"), 02/12/2026 */
  tipo: "email" | "rc-contrato" | "acao-hoje"
  /** Id do item na origem (EntryID do Outlook ou o número da RC). */
  chave: string
  titulo?: string
  de?: string
}

export type Colecao = "projetos" | "tarefas" | "notas" | "pessoas" | "visoes" | "descartes" | "semanas" | "fixados" | "clientes" | "reports" | "apps" | "cobrancas" | "visitas"

/**
 * Uma cobrança montada na Central (29/11/2026). "Enviada" não é gravado: sai dos Itens Enviados
 * do Outlook (src/lib/cobrados.ts). itens = chaves das ações (Acao.chave) ou "gd:<docId>".
 */
export interface Cobrado extends Base {
  itens: string[]
  quem: string
  para: string
  assunto: string
  criadaEm: string
  via: "rascunho" | "copiado"
  /** quando o e-mail foi achado nos Enviados (gravado na 1ª vez; vale depois que sai da janela de 90 dias) */
  enviadaEm?: string
}

/** Fases sugeridas para a etapa no FR-PC-0309 (coluna "ETAPA CRÍTICA" do modelo oficial); o campo aceita outra, digitada. */
export const FASES_APP = ["PREPARATIVO", "EXECUÇÃO"] as const
export type FaseApp = (typeof FASES_APP)[number]

/** Uma linha da análise da APP; os campos da prevenção ficam na mesma linha (valem quando prevencao = true). */
export interface LinhaApp {
  /** chave da linha na tela (não é o ID da APP) */
  uid: string
  /** o ID que aparece na planilha: "1", "1.1", "1.1.1". Automático: sai da posição e do nível (renumerar, lib/analiseApp) */
  idTexto?: string
  /** 1 = nível, 2 = subnível, 3 = subnível do subnível; sem valor é 1 */
  nivel?: number
  etapa?: string
  duracao?: string
  /** "x" na coluna ETAPA + CRÍTICA do modelo da pasta App */
  critica?: boolean
  /** PREPARATIVO, EXECUÇÃO ou outra que o usuário digitar */
  fase?: string
  problema?: string
  /** probabilidade e gravidade, 1 a 10 */
  p?: number
  g?: number
  /** o problema vai para a aba Prevenção */
  prevencao?: boolean
  causa?: string
  acao?: string
  responsavel?: string
  /** data AAAA-MM-DD (sai dd/mm/aaaa no Excel) */
  prazo?: string
  status?: string
  /** evidência descrita em texto */
  evidencia?: string
  /** evidência anexada: nomes dos arquivos em dados/apps-anexos/<id da APP>/ */
  anexos?: string[]
}

/** APP (Análise de Problemas Potenciais, P-PC-0291 / FR-PC-0309) de um projeto. */
export interface AnaliseApp extends Base {
  projetoId: string
  numero?: string
  servico?: string
  local?: string
  quando?: string
  responsavel?: string
  /** texto livre, como na planilha ("10/02/2026", "23/02 a 07/03/2026") */
  data?: string
  depto?: string
  /** só no FR-PC-0309 (coluna ÁREA da aba PREVENÇÃO); vazio usa o local */
  area?: string
  /** só no modelo da pasta App */
  riscoNaoExecutar?: string
  linhas?: LinhaApp[]
  assinaturas?: { nome: string; cargo?: string }[]
}

/** Área cliente que recebe o report mensal (um e-mail por cliente, só com os projetos dele). */
export interface Cliente extends Base {
  nome: string
  /** e-mails separados por ; */
  para?: string
  cc?: string
}

export type Farol = "verde" | "amarelo" | "vermelho"

/** O que o report usa do cronograma do MS Project do projeto (scripts/cronograma-ler.mjs). */
export interface ResumoCronograma {
  nome: string
  arquivo: string
  dataStatus?: string
  /** % físico previsto e realizado na data de status (colunas "% Prev./% Concl. Fís." do modelo) */
  previsto?: number
  realizado?: number
  desvio?: number
  fonte: string
  /** veio da coleta do PC do trabalho: a pasta da carteira não abre neste computador */
  daColeta?: DaColeta
  /** término: linha de base e o atual (tendência) */
  baseline?: string
  tendencia?: string
  inicio?: string
  /** início na linha de base */
  inicioBaseline?: string
  /** EAP: tarefas de nível 1 e 2 do cronograma (lib/eap) */
  pacotes?: import("./eap").PacoteEap[]
  curvaPrevista: { mes: string; previsto: number }[]
  /** realizado acumulado no fim de cada mês, do início real até a data de status (início e fim reais das tarefas) */
  curvaRealizada?: { mes: string; realizado: number }[]
  marcos: { nome: string; data: string; concluido: boolean }[]
  modificadoEm?: string
}

/** O report de um projeto num mês (o que o usuário escreveu, com base nas sugestões da Central). */
export interface ReportMensal extends Base {
  projetoId: string
  /** AAAA-MM do mês de referência */
  mes: string
  objetivos?: string
  entregas?: string[]
  proximos?: string[]
  riscos?: string
  /** a frase principal do mês (visão geral e e-mail); vazio = a 1ª entrega */
  destaque?: string
  /** "Precisamos de vocês": decisões, aprovações, acessos e liberações que dependem do cliente */
  apoio?: string[]
  /** padrão "Não houve ocorrência" */
  seguranca?: string
  comentarios?: string
  status?: { escopo?: Farol; prazo?: Farol; custo?: Farol }
  /** % de avanço físico na data de status (do cronograma ou digitado) */
  fisico?: { previsto?: number; realizado?: number; fonte?: "cronograma" | "manual"; dataStatus?: string }
  /** término: linha de base x tendência (AAAA-MM-DD); o desvio em dias sai daqui */
  prazo?: { baseline?: string; tendencia?: string }
  /** custo final estimado (CFE); sem ele vale o orçamento. Over run = CFE / orçamento - 1 */
  cfe?: number
  /** nomes das fotos guardadas em dados/reports/fotos/<id>/ */
  fotos?: string[]
  /** plano de recuperação (sai no slide do projeto só quando o prazo está atrasado) */
  recuperacao?: { causa?: string; novaData?: string; acoes?: { acao: string; responsavel?: string; ate?: string; dias?: number }[] }
}

/** Item fixado no topo da Hoje (OS, RC, FAST, documento): vale em todos os PCs (OneDrive). */
export interface Fixado extends Base {
  tipo: "zeev" | "rc" | "fast" | "doc" | "projeto"
  /** número/código na origem (id do Zeev, RC, FAST, item do GreenDocs, id do projeto) */
  chave: string
  titulo: string
  /** rota da Central que abre o item */
  rota: string
}

export interface Conflito {
  colecao: Colecao
  arquivo: string
  erro?: string
}

// --- Snapshots das integrações (gravados pela rotina diária) -------------

export interface SnapshotBase {
  data: string
  coletadoEm: string
  ok: boolean
  erro?: string | null
}

export interface SapPep {
  pep: string
  descricao?: string
  budget?: number
  real: number
  compromisso: number
  saldo?: number
  /** Colunas da S_ALR como o SAP mostra: plano/reserva, disposto (real + compromisso) e disponível. */
  planres?: number
  disposto?: number
  disponivel?: number
  /** real e compromisso dos "Anos precedentes" da S_ALR: o acumulado até 31/12 do ano passado */
  realAnterior?: number
  compromissoAnterior?: number
  /** "BRL", "USD" ou vazio quando a tela do SAP não mostrou (S_ALR costuma não mostrar). */
  moeda?: string
}

export interface SapRc {
  rc: string
  item?: string
  pep?: string
  descricao?: string
  valor: number
  statusMe5a?: string
  /** Etapas de liberação já feitas e pendentes (GE, GC, GT, DC). */
  liberadas?: string[]
  pendentes?: string[]
  pedido?: string
  fornecedor?: string
  criadaEm?: string
  moeda?: string
  /** Valor em dólar (o SAP mostra BRL e USD; a Central exibe USD). */
  valorUsd?: number
  /** Preenchido quando o US$ não veio direto do SAP (estimativa e de onde veio). */
  valorUsdObs?: string
  /** Item marcado para eliminação (lixeira na ME53N): não conta como aberta. */
  eliminada?: boolean
  /** Próxima etapa e responsável, ex.: "GE com Ana Souza". */
  aguardando?: string
  /** Preenchido na gravação ao comparar com o dia anterior. */
  liberadaDesdeOntem?: boolean
  /** A ME53N não mostrou todos os itens da RC (sem acesso a parte deles): só os visíveis foram lidos. */
  itensOcultos?: boolean
}

/** Pedido com valor no PEP (partidas individuais da S_ALR: real e compromisso). */
export interface SapPedido {
  pedido: string
  pep?: string
  descricao?: string
  fornecedor?: string
  /** Código do fornecedor no SAP (o nome vem da ME53N quando a RC é lida). */
  fornecedorCodigo?: string
  realUsd?: number
  realBrl?: number
  compromissoUsd?: number
  compromissoBrl?: number
  rcs?: string[]
}

/** Item de pedido de um contrato, como a ME2N mostra (data dd/mm/aaaa; valor = quantidade x preço líquido). */
export interface SapItemContrato {
  pedido: string; item: string; data: string; texto: string; eliminado: boolean
  quantidade: number; preco: number; valor: number; moeda: string; aFornecer: number
  /** RC que gerou o pedido e o texto de cabeçalho dela (o que é o serviço, PEP, consultor) */
  rc?: string; textoRc?: string
  /** situação do pedido na ME23N; sobra = o não entregue do item encerrado, que voltou ao saldo do contrato */
  situacao?: SituacaoPedido; sobra?: number
}

/** aberto = falta entregar; concluido = entregue por inteiro; encerrado = remessa/fatura final antes de entregar tudo */
export type SituacaoPedido = "aberto" | "concluido" | "encerrado" | "eliminado"

/** Situação de um pedido lida na ME23N (memória entre coletas; só o aberto volta ao SAP na coleta). */
export interface StatusPedido {
  pedido: string
  moeda?: string
  /** data do pedido (aaaa-mm-dd), da ME2N */
  data?: string
  /** faturado = fatura lançada no SAP (10/12/2026); sem o campo = não lido (ME23N ou coleta antiga) */
  itens: { item: string; valor: number; eliminado: boolean; remessaFinal: boolean; faturaFinal: boolean; entregue: number; faturado?: number }[]
  situacao: SituacaoPedido
  /** não entregue dos itens encerrados (na moeda do pedido) */
  sobra: number
  /** aaaa-mm-dd */
  conferidoEm: string
  /** "ME2N": pedido só de contrato, situação pela ME2N da etapa 3 (sem ME23N; não detecta "encerrado com saldo");
   *  "ME2N-ALLES": ME2N com a lista completa (entradas, faturas e remessa/fatura final), o mesmo que a ME23N dá; sem fonte: ME23N */
  fonte?: "ME2N" | "ME2N-ALLES"
}
/** Liberação do pedido na ME23N (estratégia como a da RC). */
export interface LiberacaoPedido {
  /** salvo incompleto pelo comprador ("memorizado"): o SAP ainda não lança compromisso no PEP */
  memorizado: boolean
  /** o pedido não tem estratégia de liberação (vale assim que é gravado) */
  semEstrategia?: boolean
  liberadas: string[]
  pendentes: string[]
  /** próxima etapa e responsável, ex.: "27 com Fulano" */
  aguardando?: string
  /** aaaa-mm-dd */
  conferidaEm: string
}
export interface SapContrato {
  contrato: string; fornecedor?: string; fornecedorCodigo: string
  /** limite do contrato informado na OS mais recente do Zeev (vale quando o SAP não deixa abrir o contrato) */
  limite?: number
  /** "Val.fixado" do cabeçalho do contrato no SAP (ME33K > F6), quando o usuário tem autorização para ele */
  valorFixado?: number
  /** de onde veio o valor que o saldo usa: o SAP (valorFixado) ou a OS do Zeev (limite) */
  origemValor?: "sap" | "zeev"
  /** validade do contrato no SAP (dd/mm/aaaa) */
  validadeInicio?: string
  validadeFim?: string
  os: string[]; itens: SapItemContrato[]; moeda?: string
  /** RCs do contrato (ME5A pelo fornecedor fixo) com o texto e os pedidos de cada uma (memória entre coletas) */
  rcs?: { rc: string; texto?: string; pedidos: string[] }[]
  /** totalPedidos já sem a sobra dos pedidos encerrados com saldo (devolvido = soma dessas sobras) */
  pedidos: number; totalPedidos: number; aFornecer: number; saldo?: number; devolvido?: number
}

export interface SnapshotSap extends SnapshotBase {
  peps: SapPep[]
  rcs: SapRc[]
  pedidos?: SapPedido[]
  /** contratos das OS (memória do Zeev) com todos os pedidos de cada um (ME2N do fornecedor) */
  contratos?: SapContrato[]
  /** situação de cada pedido (ME23N), pelo número do pedido */
  statusPedidos?: Record<string, StatusPedido>
  /** liberação dos pedidos das RCs (ME23N), pelo número do pedido */
  liberacaoPedidos?: Record<string, LiberacaoPedido>
  /** PTAX de venda do dia da coleta (Banco Central) */
  cambio?: Cambio
}

export interface Cambio { usdBrl: number; data: string; fonte: string }

/** SAP de um dia, só o que as séries no tempo usam (GET /api/series/sap). */
export interface DiaSap {
  data: string
  cambio?: Cambio
  peps: Pick<SapPep, "pep" | "budget" | "real" | "compromisso" | "saldo" | "moeda">[]
  rcs: Pick<SapRc, "rc" | "item" | "pep" | "descricao" | "valorUsd" | "pendentes" | "aguardando" | "pedido" | "eliminada">[]
  /** contratos no dia: valor (Val.fixado do SAP ou limite da OS), total dos pedidos e o que falta medir */
  contratos?: { contrato: string; valor?: number; totalPedidos: number; aFornecer: number; validadeFim?: string }[]
}

export interface ZeevItem {
  id: string
  processo?: string
  titulo?: string
  etapa?: string
  comQuem?: string
  desde?: string
  dias?: number
  pep?: string
  cc?: string
  rc?: string
  url?: string
  situacao?: string
  aberta?: boolean
  prazo?: string
  /** tarefa: passou do prazo */
  atrasada?: boolean
  /** data da solicitação (dd/mm/aaaa, como vem do Zeev) */
  aberturaEm?: string
  /** última movimentação (aaaa-mm-dd): etapa mais recente do relatório do Zeev, ou o dia em que a Central viu mudar */
  ultimaAtualizacao?: string
  primeiraVez?: string
  ultimaVez?: string
  /** em andamento e sem ser vista nem conferida no Zeev há mais de 7 dias: aberta=false até a coleta achar (08/12/2026) */
  situacaoDesconhecidaDesde?: string
  /** a última situação conhecida antes de virar desconhecida (08/12/2026) */
  situacaoAnterior?: string
  dados?: Record<string, string>
  /** RC CAPEX: "Descrição" das linhas de serviço do formulário (ou o começo da justificativa) */
  descritivo?: string
  justificativa?: string
  /** OS: "Nome da empresa" do formulário */
  empresa?: string
  /** OS: "Estimativa de Custo"; RC: total da requisição (R$) */
  estimativa?: string
  /** RC: descrição dos itens da tabela "Dados da compra" */
  itens?: string
  /** formulário inteiro, lido da estrutura da página (OS e RC; versão 3 da leitura) */
  formulario?: ZeevBloco[]
  /** tabelas do formulário (itens da RC, LPU da OS, detalhamento CAPEX), todas as colunas */
  tabelas?: ZeevTabela[]
  anexos?: ZeevAnexo[]
  /** histórico do relatório: cada etapa com quando, quem e o resultado */
  etapasZeev?: ZeevEtapa[]
  formularioV?: number
}

export interface ZeevCampo { chave?: string; rotulo: string; valor: string }
export interface ZeevBloco { bloco: string; campos: ZeevCampo[] }
export interface ZeevTabela { bloco: string; colunas: { chave?: string; rotulo: string }[]; linhas: string[][] }
export interface ZeevAnexo { nome: string; url?: string; onde?: string }
export interface ZeevEtapa {
  etapa: string
  /** aaaa-mm-dd hh:mm */
  inicio?: string
  fim?: string
  /** etapa em andamento: o prazo dela */
  prazo?: string
  aberta?: boolean
  atrasada?: boolean
  resultado?: string
  obs?: string
  quem?: string
  /** e-mail de quem está na etapa (para a cobrança) */
  emails?: string
  papel?: string
  /** subprocesso (ex.: a RC CAPEX aberta pela OS): o resumo que o Zeev mostra */
  resumo?: string
}

export interface SnapshotZeev extends SnapshotBase {
  /** só as em andamento (telas de pendência) */
  solicitacoes: ZeevItem[]
  tarefas: ZeevItem[]
  /** memória de todas as solicitações já vistas (aba Zeev) */
  historico?: ZeevItem[]
}

export interface GdItem {
  projeto?: string
  agrupamento?: string
  item: string
  rev?: string
  titulo?: string
  disciplina?: string
  fornecedor?: string
  tipo?: string
  etapa?: string
  comQuem?: string
  desde?: string
  diasParado?: number
  prazo?: string
  atrasoDias?: number
  docId?: number | string
  novoParado?: boolean
  /** A = pendente comigo; B = termo que eu criei; C = desenho/documento de projeto meu. */
  bloco?: "A" | "B" | "C"
  /** Empresa de quem está com o item (a empresa, a contratada, fornecedor). */
  empresa?: string
  criador?: string
  concluido?: boolean
  /** quem já mexeu no documento (histórico), com a empresa pela etapa (29/11/2026) */
  participantes?: { nome: string; empresa: string }[]
  /** mantido da coleta anterior sem confirmação desde esta data (AAAA-MM-DD); sai depois de 7 dias (08/12/2026) */
  mantidoDesde?: string
}

/** Termo do ciclo do projeto no GreenDocs, achado pelo PEP (abertura, recebimento, encerramento). */
export interface TermoProjeto {
  pep: string
  tipo: "TAP" | "TRP" | "TRD" | "TEP" | "SM"
  item: string
  rev?: string
  docId?: number
  concluido: boolean
  etapa?: string
  comQuem?: string
  /** Desde quando o termo em andamento está na etapa atual (AAAA-MM-DD, do histórico). */
  desde?: string
  /** Quem vem depois no fluxo (gerentes escolhidos no documento) e em que etapa; proximoFim = a etapa atual é a última aprovação. */
  proximo?: string
  proximaEtapa?: string
  proximoFim?: boolean
  /** SM: tudo o que foi preenchido no formulário (lido na coleta só quando a SM muda; 29/11/2026) */
  campos?: Record<string, string>
  camposLidosEm?: string
  /** SM: campos mantidos da coleta anterior (a releitura falhou) desde esta data; saem depois de 7 dias (08/12/2026) */
  camposMantidosDesde?: string
  /** mantido da coleta anterior sem confirmação desde esta data (AAAA-MM-DD); sai depois de 7 dias (08/12/2026) */
  mantidoDesde?: string
}

/** ligadoEm (ISO, 08/12/2026): a situação guardada só vale com a pessoa até a coleta seguinte ler o termo. */
export type TermoLigado = Omit<TermoProjeto, "pep" | "concluido"> & { concluido?: boolean; ligadoEm?: string }

export interface SnapshotGreendocs extends SnapshotBase {
  itens: GdItem[]
  termos?: TermoProjeto[]
  /** slide da reunião de segunda (gerado pelo status_engenharia do MCP na mesma coleta) */
  statusEquipe?: StatusEquipe
  /** todos os projetos do GreenDocs com a quantidade de itens (sugestões de ligar, 29/11/2026) */
  catalogoGd?: { nome: string; itens: number }[]
  /** quem mexeu nos documentos concluídos, por projeto do GreenDocs (lidos aos poucos) */
  participantesConcluidos?: Record<string, { nome: string; empresa: string }[]>
}

export interface StatusPendente {
  item: string; rev?: string; titulo?: string; projeto?: string; etapa: string
  desde?: string; dias: number; comQuem?: string; docId?: number
}

export interface StatusConcluido {
  item: string; rev?: string; titulo?: string; projeto?: string; etapa: string
  acao?: string; em?: string; etapaAtual?: string; docId?: number
}

export interface StatusPessoa {
  nome: string
  cargo?: string
  /** quem divide exatamente os mesmos itens vira uma linha só (ex.: "Julio / Alice*") */
  membros: string[]
  grupo: boolean
  situacao: "pendente" | "zerado" | "sem movimento"
  concluidos: number
  pendentes: number
  /** documentos parados há 0-7, 8-30, 31-90, 91-365 e mais de 365 dias */
  faixas: [number, number, number, number, number]
  maisAntigo: number | null
  onde: string
  encontradoNoGreenDocs?: boolean
  itensPendentes: StatusPendente[]
  itensConcluidos: StatusConcluido[]
}

export interface StatusEquipe {
  posicao: string
  periodo: string
  dias: number
  totalItens: number
  erros: number
  pessoasTotal: number
  pessoasComPendencia: number
  pessoasZeradas: number
  pessoas: StatusPessoa[]
  arquivos: { slide?: string | null; resumo?: string; pendentes?: string; concluidos?: string }
  /** quem tem pendência no GreenDocs e não está na lista da equipe (sugestão para incluir) */
  naoListados?: { nome: string; pendentes: number }[]
}

export interface AlocadoProjeto {
  id: string
  codigo?: string
  nome: string
  projetista?: string
  responsavelEmpresa?: string
  status?: string
  avanco?: number
  previsao?: string
  entrega?: string
  prioridade?: string
  atrasado?: boolean
  disciplina?: string
  recebido?: string
  /** marca "PRIORIDADE" na observação ou na nota fixada do portal */
  prioridadeValidada?: boolean
  /** última linha das observações do portal */
  observacao?: string
  /** concluídas: quando o registro foi alterado no portal (o portal não guarda data de conclusão) */
  concluidoEm?: string
  observacoes?: string
}

export interface SnapshotAlocados extends SnapshotBase {
  projetos: AlocadoProjeto[]
  backlog: AlocadoProjeto[]
  /** concluídas nos últimos 21 dias (realizado da programação semanal) */
  concluidos?: AlocadoProjeto[]
}

export type BlocoSemana = "realizado" | "semana" | "backlog" | "pendencia"

export interface ItemSemana {
  os: string
  bloco: BlocoSemana
  prioridade: boolean
  meta?: string
  data?: string
  /** data mudada à mão na programação; sem isso a data segue a previsão do portal */
  dataManual?: boolean
  situacao?: string
  /** realizado parcial: o que foi feito e o que falta */
  parcial?: boolean
  feito?: string
  falta?: string
}

/** Combinado da reunião semanal dos alocados (dados/semanas/s_xxx.json). */
export interface Semana extends Base {
  /** segunda-feira da semana, AAAA-MM-DD */
  inicio: string
  fim: string
  itens: ItemSemana[]
}

export interface Fast {
  numero: number
  titulo: string
  status?: string
  responsavel?: string
  fase?: string
  pep?: string
  /** Id do documento no EngV10 (Firestore). */
  id?: string
  area?: string
  papelDoUsuario?: string
  criadoEm?: string
  atualizadoEm?: string
  descricao?: string
  orcamento?: { valor?: number; moeda?: string; status?: string }
  /** GUT do FAST (nota de priorização). */
  nota?: number
  /** Campos como o site mostra: rótulo -> valor. */
  campos?: Record<string, string>
  /** Business case completo, seção por seção, como cadastrado no EngV10 (a do orçamento traz a tabela). */
  businessCase?: { status?: string; secoes: { titulo: string; texto: string; orcamento?: OrcamentoFast }[] }
}

/** Orçamento do FAST como o portal EngV10 mostra (valores em R$; total em US$ pelo câmbio do orçamento). */
export interface OrcamentoFast {
  grupos: { codigo: string; descricao: string; subtotal: number; itens: { codigo: string; descricao: string; disciplina?: string; unidade?: string; qtde: number; unitario: number; total: number; moedaOrigem?: string }[] }[]
  subtotal: number
  contingenciaPct: number
  contingencia: number
  reservaRiscos: number
  total: number
  cambioUsd?: number
  totalUsd?: number
  /** AAAA-MM-DD */
  aprovacao?: string
  duracaoMeses?: number
}

export interface SnapshotEngv10 extends SnapshotBase {
  fasts: Fast[]
}

export interface EmailImportante {
  id: string
  de?: string
  email_de?: string
  assunto?: string
  recebido?: string
  para?: string
  cc?: string
  importancia?: string
  sinalizado?: boolean
  lido?: boolean
  anexos?: number
  previa?: string
  pontos?: number
  motivos?: string[]
}

export interface Compromisso {
  id: string
  assunto?: string
  inicio: string
  fim?: string
  dia_inteiro?: boolean
  local?: string
  organizador?: string
  minha_resposta?: string
  disponibilidade?: string
  recorrente?: boolean
  teams?: boolean
  participantes?: string
}

export interface SnapshotOutlook extends SnapshotBase {
  conta?: string
  naoLidos?: number
  emails: EmailImportante[]
  agenda: Compromisso[]
  /** Itens Enviados dos últimos 90 dias (só assunto, para, cc e hora): conferem as cobranças (29/11/2026) */
  enviados?: EmailEnviado[]
}

export interface EmailEnviado { assunto: string; para: string; cc?: string; data: string }

/** Documento de segurança faltando, vencido ou a vencer (Rainbow); "Empresa" = documento da própria empresa. */
export interface RainbowPendencia {
  tipo: "Empresa" | "Prestador"
  prestador?: string; matricula?: string
  grupo?: string; documento: string
  /** como o Rainbow escreve: Vencido, Falta, A vencer, Vence em N dias */
  situacao: string
  /** o que o Rainbow disse quando a data desmente (validade passada e ele ainda diz "A vencer") */
  situacaoRainbow?: string
  nivel: "vencido" | "falta" | "avencer"
  /** dd/mm/aaaa */
  validade?: string
  /** dias até vencer (negativo = vencido há tantos dias) */
  dias?: number
}
export interface RainbowPrestador { nome: string; funcao?: string; matricula?: string; pendente: boolean }
export interface RainbowEmpresa {
  nome: string; cnpj: string
  /** principal = a contratada (fornecedor do SAP); subcontratada = as demais empresas com o mesmo contrato */
  papel: "principal" | "subcontratada"
  prestadores: RainbowPrestador[]
  pendencias: RainbowPendencia[]
  erro?: string
  /** entrou pelo pedido do contrato (o "contrato" do Rainbow com o número do pedido), não pelo código do contrato */
  viaPedido?: string[]
  /** quantos prestadores o Rainbow conta no(s) pedido(s) */
  noPedido?: number
  /** a empresa tem mais ativos que o pedido e o Rainbow não diz quem: só a contagem, sem a lista */
  listaParcial?: boolean
  ativosDaEmpresa?: number
}
export interface RainbowContrato {
  contrato: string; codigoRainbow: string; encontrado: boolean
  descricao?: string; situacao?: string; fimVigencia?: string; diasParaFim?: number
  /** nenhuma empresa do contrato casou com o fornecedor do SAP */
  semPrincipal?: boolean
  /** contrato avulso (tela Terceiros): só verificação, fora dos números e da aba Contratos */
  avulso?: boolean
  empresas: RainbowEmpresa[]
}
export interface SnapshotRainbow extends SnapshotBase {
  /** janela do "a vencer" usada na coleta */
  dias?: number
  contratos: RainbowContrato[]
  alertas?: string[]
}

/** Demanda/nota do Quadro de Notas do sistema de demandas, já resumida pelo coletor (demandas.mjs do MCP de demandas). */
export interface Demanda {
  id: number
  codigo: string
  codigoDemanda: string
  titulo: string
  descricao: string
  status: string
  statusTexto: string
  coluna: "avaliacao" | "fila" | "encerrada" | "outros"
  tipo: string
  sistema: string
  projetoId: number | null
  projeto: string
  solicitante: string | null
  consultor: string | null
  criadoEm: string | null
  horasEstimadas: number | null
  aguardandoEstimativa: boolean
  horasApontadas: number
  bloqueado: boolean
  bloqueio: string | null
  motivoPausa: string | null
  motivoRecusa: string | null
  iniciadoEm: string | null
  concluidoEm: string | null
  ultimaMovimentacao: string | null
  diasParado: number | null
}
export interface SnapshotDemandas extends SnapshotBase {
  demandas: Demanda[]
  tipos: string[]
  projetos: { id: number; rotulo: string }[]
  consultores: string[]
}
/** Cronogramas lidos no PC do trabalho (pasta da carteira na rede interna, 30/11/2026). */
export interface SnapshotCronogramas extends SnapshotBase {
  pasta: string
  arquivos: string[]
  resumos: Record<string, ResumoCronograma>
  erros?: Record<string, string>
  pc?: string
}
/** Lista ou resumo que veio da coleta do PC do trabalho (a pasta não abre aqui). */
export interface DaColeta { coletadoEm: string; pc?: string }

export interface Snapshots {
  sap: SnapshotSap | null
  zeev: SnapshotZeev | null
  greendocs: SnapshotGreendocs | null
  alocados: SnapshotAlocados | null
  engv10: SnapshotEngv10 | null
  outlook: SnapshotOutlook | null
  rainbow: SnapshotRainbow | null
  demandas: SnapshotDemandas | null
  cronogramas: SnapshotCronogramas | null
}

export type Fonte = keyof Snapshots

export interface StatusIntegracoes {
  fontes: Record<Fonte, { data: string; coletadoEm: string; ok: boolean; erro: string | null; semDadoBom?: boolean } | null>
  rotina: { executadaEm?: string; alertas?: string[] } | null
  /** cópias de conflito do OneDrive dentro de dados/integracoes (dois PCs coletando ao mesmo tempo) */
  conflitos?: { fonte: string; arquivo: string }[]
  /** quantas vezes, nos últimos 5 min, o servidor respondeu da memória porque o disco (OneDrive) não respondeu a tempo */
  disco?: { lentoUltimos5min: number; ultimo: string | null }
}

/** Paradas gerais das unidades (tela Hoje, dados/paradas.json). */
export type Unidade = "G1" | "G2"
export interface Parada {
  inicio?: string
  duracaoDias?: number
  janelaInicio?: string
  janelaFim?: string
  projetoIds: string[]
  obs?: string
}
export interface Paradas { G1: Parada; G2: Parada; atualizadoEm?: string }
/** Avanço físico do cronograma ligado (resumo por projeto, /api/cronogramas/resumos). */
export type AvancoFisico = {
  previsto?: number; realizado?: number; desvio?: number; dataStatus?: string
  /** EAP: os pacotes do cronograma (lib/eap) */
  pacotes?: import("./eap").PacoteEap[]
  /** curva S da tela Hoje (02/12/2026): planejado e real acumulados no fim de cada mês */
  curvaPrevista?: { mes: string; previsto: number }[]; curvaRealizada?: { mes: string; realizado: number }[]
} | { erro: string }
