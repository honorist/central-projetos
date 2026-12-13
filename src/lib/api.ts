// Cliente da API local (server/server.mjs).

import type { Base, Colecao, Conflito, DiaSap, Fonte, Demanda, RainbowContrato, StatusIntegracoes } from "./tipos"
import type { Usuario } from "./acesso"
import { config, type ConfigPublica } from "@/lib/configPublica"

export class ErroConflito extends Error {
  atual: Base
  constructor(mensagem: string, atual: Base) {
    super(mensagem)
    this.atual = atual
  }
}

/** Pedido sem sessão (401 com login: true): a tela de login aparece pelo evento "central:login". */
export class ErroSemLogin extends Error {}
/** Senha inicial ainda não trocada (403 com trocarSenha: true): evento "central:trocar-senha". */
export class ErroTrocarSenha extends Error {}

async function chamar<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    // X-Central: o servidor recusa escrita sem este cabeçalho (um site de fora não consegue mandá-lo)
    headers: { "Content-Type": "application/json", "X-Central": "1", ...init?.headers },
    // uma chamada presa não pode travar a tela para sempre: 60 s e a próxima consulta segue
    signal: init?.signal ?? AbortSignal.timeout(60000),
  })
  if (res.status === 204) return undefined as T
  const corpo = await res.json().catch(() => ({}))
  if (res.status === 409) throw new ErroConflito(corpo.erro, corpo.atual)
  // sessão vencida ou senha inicial pendente: o App troca a tela (login ou troca de senha)
  if (res.status === 401 && corpo.login === true) {
    window.dispatchEvent(new CustomEvent("central:login"))
    throw new ErroSemLogin(corpo.erro ?? "Entre com seu usuário")
  }
  if (res.status === 403 && corpo.trocarSenha === true) {
    window.dispatchEvent(new CustomEvent("central:trocar-senha"))
    throw new ErroTrocarSenha(corpo.erro ?? "Troque a senha antes de continuar")
  }
  if (!res.ok) throw new Error(corpo.erro ?? `Erro ${res.status}`)
  return corpo as T
}

// --- Login (29/11/2026): server/rotas/acesso.mjs ---------------------------------
const postar = (corpo: unknown) => ({ method: "POST", body: JSON.stringify(corpo) })

export const acessoEstado = () => chamar<{ temMaster: boolean; podeCriarMaster: boolean }>("/api/acesso/estado")
/** Quem está logado; sem sessão lança ErroSemLogin. */
export const acessoEu = () => chamar<{ usuario: Usuario }>("/api/acesso/eu").then(r => r.usuario)
/** Nomes e endereços que a tela mostra (config/central.json do servidor), só com sessão. */
export const lerConfigPublica = () => chamar<ConfigPublica>("/api/config")
/** Menu Link rápido: abre a janela do SAP Logon no PC onde a Central roda (na nuvem o servidor recusa). */
export const abrirSap = () => chamar<{ ok: boolean; jaEstava?: boolean }>("/api/sap/abrir", postar({}))
export const entrar = (email: string, senha: string, continuar: boolean) =>
  chamar<{ usuario: Usuario }>("/api/acesso/entrar", postar({ email, senha, continuar })).then(r => r.usuario)
/** Primeiro master: só funciona no próprio PC (o servidor recusa de fora). */
export const criarMaster = (dados: { email: string; nome: string; senha: string; continuar?: boolean }) =>
  chamar<{ usuario: Usuario }>("/api/acesso/criar-master", postar(dados)).then(r => r.usuario)
export const sair = () => chamar<void>("/api/acesso/sair", { method: "POST", body: "{}" })
/** Troca a própria senha; o cookie novo repete a escolha de "continuar conectado" feita no login. */
export const minhaSenha = (atual: string, nova: string) =>
  chamar<{ usuario: Usuario }>("/api/acesso/minha-senha", postar({ atual, nova })).then(r => r.usuario)
/** Derruba as sessões de todos os aparelhos, inclusive a deste. */
export const sairDeTodos = () => chamar<void>("/api/acesso/sair-de-todos", { method: "POST", body: "{}" })
/** Tela Usuários (só master). */
export const listarUsuarios = () => chamar<Usuario[]>("/api/acesso/usuarios")
export const criarUsuario = (dados: { email: string; nome: string; senha: string; papel?: "editor" | "leitor"; abas?: string[]; podeComprarZeev?: boolean }) =>
  chamar<{ usuario: Usuario }>("/api/acesso/usuarios", postar(dados)).then(r => r.usuario)
export const alterarUsuario = (id: string, dados: { nome?: string; ativo?: boolean; senhaNova?: string; papel?: "editor" | "leitor"; abas?: string[] | null; podeComprarZeev?: boolean }) =>
  chamar<{ usuario: Usuario }>(`/api/acesso/usuarios/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(dados) }).then(r => r.usuario)

export function listar<T>(colecao: Colecao) {
  return chamar<{ registros: T[]; conflitos: Conflito[] }>(`/api/${colecao}`)
}

export function criar<T>(colecao: Colecao, dados: Partial<T>) {
  return chamar<T>(`/api/${colecao}`, { method: "POST", body: JSON.stringify({ dados }) })
}

export function atualizar<T extends Base>(colecao: Colecao, registro: T) {
  return chamar<T>(`/api/${colecao}/${registro.id}`, {
    method: "PUT",
    body: JSON.stringify({ dados: registro, versao: registro.atualizadoEm }),
  })
}

/** Volta da lixeira o registro recém-excluído (o "Desfazer"). */
export function restaurar<T>(colecao: Colecao, id: string) {
  return chamar<T>(`/api/${colecao}/${id}/restaurar`, { method: "POST" })
}

/**
 * Versões anteriores do registro (dados/_versoes), da mais nova para a mais antiga, sem os registros;
 * `versao` é o atualizadoEm com hifens e `tamanho` o tamanho da cópia em bytes.
 */
export const versoesDe = (colecao: Colecao, id: string) => chamar<{ versao: string; tamanho: number }[]>(`/api/${colecao}/${id}/versoes`)

/** Uma versão anterior do registro, lida só quando a tela abre a dela. */
export const versaoDe = <T>(colecao: Colecao, id: string, versao: string) => chamar<T>(`/api/${colecao}/${id}/versoes/${encodeURIComponent(versao)}`)

/** O que está na lixeira da coleção, do excluído mais recente para o mais antigo. */
export const lixeira = <T>(colecao: Colecao) => chamar<{ id: string; excluidoEm: string; registro: T }[]>(`/api/${colecao}/lixeira`)

/** Grava por cima, sem checar versão (usado para "manter a minha" num conflito). O servidor exige dizer isso de propósito (forcar). */
export function sobrescrever<T extends Base>(colecao: Colecao, registro: T) {
  return chamar<T>(`/api/${colecao}/${registro.id}`, {
    method: "PUT",
    body: JSON.stringify({ dados: registro, forcar: true }),
  })
}

export function remover(colecao: Colecao, id: string) {
  return chamar<void>(`/api/${colecao}/${id}`, { method: "DELETE" })
}

export function versoes() {
  return chamar<Record<string, number>>("/api/versoes")
}

/** O cancelamento da tela (signal do TanStack Query) junto com o prazo de 60 s de toda chamada. */
const comPrazo = (signal?: AbortSignal) => (signal ? { signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]) } : undefined)

export function snapshot<T>(fonte: Fonte, data = "ultimo", signal?: AbortSignal) {
  return chamar<T | null>(`/api/integracoes/${fonte}?data=${data}`, comPrazo(signal))
}

export function historico(fonte: Fonte, signal?: AbortSignal) {
  return chamar<string[]>(`/api/integracoes/${fonte}/historico`, comPrazo(signal))
}

export interface Execucao {
  rotulo: string
  /** sistema: coletas do mesmo sistema esperam na fila; sistemas diferentes rodam juntos */
  trava?: string
  /** andamento que o coletor informa ("PROGRESSO feito/total texto") */
  progresso?: { feito: number; total: number; texto: string }
  alertas?: string[]
  /** "ponte": na nuvem, a fonte do PC virou pedido e espera a Central do PC (ou já roda lá) */
  estado: "parado" | "fila" | "rodando" | "ok" | "erro" | "interrompido" | "pulado" | "ponte"
  /** pedido da ponte (só com estado "ponte") */
  ponte?: PonteExecucao
  /** por que foi pulada (falta pré-requisito neste PC, ex.: SAP GUI) */
  motivo?: string
  /** lugar na fila (1 = a próxima a começar) */
  posicao?: number
  /** quanto levou a última execução que terminou bem */
  ultimaDuracaoMs?: number
  inicio?: string
  fim?: string | null
  codigo?: number | null
  log?: string
}

export function execucoes() {
  return chamar<Record<string, Execucao>>("/api/atualizar")
}

// --- Ponte PC e nuvem (30/11/2026): server/rotas/ponte.mjs ---------------------------
export interface PonteExecucao {
  situacao: "pendente" | "rodando"
  pedidoEm: string
  iniciadoEm?: string
  pcVistoEm?: string | null
}
export interface PedidoPonte {
  id: string
  tarefa: string
  rotulo?: string
  situacao: "pendente" | "rodando" | "ok" | "erro" | "cancelado"
  pedidoEm: string
  iniciadoEm?: string
  fimEm?: string
  erro?: string
}
/** Na nuvem: chave, PC visto e pedidos. No PC: a situação do laço que atende a nuvem (a chave nunca vem). */
export type EstadoPonte =
  | { modo: "nuvem"; configurada: boolean; chaveCriadaEm: string | null; pcVistoEm: string | null; pedidos: PedidoPonte[] }
  | {
    modo: "pc"; configurada: boolean; url?: string | null; detalhe?: string
    situacao: "sem-chave" | "conectada" | "fora-do-ar" | "chave-recusada" | "bloqueada" | "credencial-invalida"
    /** assinatura da campainha (ntfy) */
    campainha?: "desligada" | "ouvindo" | "caiu"
    /** depois de tocar, pergunta à nuvem a cada 15 s até esta hora */
    atentoAte?: string | null
    ultimaConsultaEm?: string | null; ultimoContatoEm?: string | null; pedidos?: string[]
    ultimoEnvio?: { fonte: string; tarefa: string; em: string; ok: boolean; erro?: string } | null
  }

export function estadoPonte() {
  return chamar<EstadoPonte>("/api/ponte/estado")
}

/** Só o master, na nuvem: a chave e o tópico da campainha voltam só nesta resposta (os anteriores deixam de valer). */
export function gerarChavePonte() {
  return chamar<{ chave: string; topico: string }>("/api/ponte/chave", { method: "POST" })
}

export function dispararColeta(tarefa: string) {
  return chamar<Execucao>(`/api/atualizar/${tarefa}`, { method: "POST" })
}

/** Tira da fila ou, se já começou, interrompe a coleta ("tudo" = todas); fica o dado anterior. */
export function tirarDaFila(tarefa: string) {
  return chamar<Record<string, Execucao>>(`/api/atualizar/${tarefa}`, { method: "DELETE" })
}
export const interromperColeta = tirarDaFila

export interface Sugestao {
  estado: "parado" | "rodando" | "ok" | "erro"
  texto?: string
  erro?: string | null
}

export function pedirSugestao(idEmail: string) {
  return chamar<Sugestao>(`/api/resposta/${encodeURIComponent(idEmail)}`, { method: "POST" })
}

export function sugestaoResposta(idEmail: string) {
  return chamar<Sugestao>(`/api/resposta/${encodeURIComponent(idEmail)}`)
}

export interface EmailCompleto {
  id: string
  assunto?: string
  de?: string
  email_de?: string
  para?: string
  cc?: string
  recebido?: string
  corpo?: string
  lista_anexos: { nome: string; bytes?: number }[]
  /** Imagens da assinatura que não aparecem como anexo. */
  assinaturas?: number
}

export function lerEmail(idEmail: string) {
  return chamar<EmailCompleto>(`/api/email/${encodeURIComponent(idEmail)}`)
}

export function urlAnexo(idEmail: string, nome: string) {
  return `/api/email/${encodeURIComponent(idEmail)}/anexo?nome=${encodeURIComponent(nome)}`
}

/** Cria um rascunho no Outlook e abre para revisar. Nunca envia. */
/** Status aceitos pelo portal dos Alocados (o mesmo do servidor). */
export const statusPortal = () => ["Em Avaliação", "Aguardando", "Em Processo", "Em Execução", `Eng. ${config().contratada.nome}`, "Enviado", "Atrasado", "Concluído"]

/** Muda o status da OS no portal da contratada (a tela pede confirmação antes). */
export function alterarStatusPortal(os: string, status: string) {
  return chamar<{ id: string; nome?: string; de?: string; para: string; semMudanca?: boolean }>(`/api/alocados/${encodeURIComponent(os)}/status`, { method: "POST", body: JSON.stringify({ status }) })
}

/** OS como está agora no portal da contratada (não na coleta), para editar. */
export interface OsPortal { id: string; nome?: string; status?: string; avanco: number; inicio: string; previsao: string; entrega: string; projetista: string; disciplina: string; solicitante: string; observacoes: string }
export type CamposPortal = Partial<Pick<OsPortal, "status" | "avanco" | "previsao" | "entrega" | "projetista" | "disciplina" | "solicitante">> & { comentario?: string }
export interface MudancaPortal { campo: keyof CamposPortal; de?: string | number; para?: string | number }

export const lerOsPortal = (os: string) => chamar<OsPortal>(`/api/alocados/${encodeURIComponent(os)}`)
export const opcoesPortal = () => chamar<{ status: string[]; disciplinas: string[]; projetistas: string[] }>("/api/alocados/opcoes")
/** Grava no portal da contratada só o que mudou (a tela mostra "de -> para" e pede confirmação antes). */
export function alterarCamposPortal(os: string, campos: CamposPortal) {
  return chamar<{ id: string; nome?: string; mudancas: MudancaPortal[]; semMudanca?: boolean }>(`/api/alocados/${encodeURIComponent(os)}/campos`, { method: "POST", body: JSON.stringify(campos) })
}

/** Lista de nomes do Status Engenharia (dados/equipe-status.json). */
export interface PessoaEquipeStatus { nome: string; cargo?: string; nomesGreenDocs?: string[] }
export const equipeStatus = () => chamar<PessoaEquipeStatus[]>("/api/equipe-status")
export const salvarEquipeStatus = (lista: PessoaEquipeStatus[]) =>
  chamar<PessoaEquipeStatus[]>("/api/equipe-status", { method: "PUT", body: JSON.stringify(lista) })

/** Contratos da aba Contratos do Financeiro (dados/contratos-acompanhados.json); lista null = todos. */
export interface ContratoAcompanhado { contrato: string; valor?: number; fornecedorCodigo?: string; fornecedor?: string }
export const contratosAcompanhados = () => chamar<{ lista: ContratoAcompanhado[] | null }>("/api/contratos-acompanhados")
export const salvarContratosAcompanhados = (lista: ContratoAcompanhado[]) =>
  chamar<{ lista: ContratoAcompanhado[] }>("/api/contratos-acompanhados", { method: "PUT", body: JSON.stringify(lista) })

/** Contratos avulsos só para verificar no Rainbow (dados/rainbow-avulsos.json); "fornecedor" ajuda a achar a contratada. */
export const rainbowAvulsos = () => chamar<{ lista: ContratoAcompanhado[] }>("/api/rainbow-avulsos")
export const salvarRainbowAvulsos = (lista: ContratoAcompanhado[]) =>
  chamar<{ lista: ContratoAcompanhado[] }>("/api/rainbow-avulsos", { method: "PUT", body: JSON.stringify(lista) })

/** Contratos da aba Contratos tirados da verificação do Rainbow na tela Terceiros (dados/rainbow-excluidos.json). */
export const rainbowExcluidos = () => chamar<{ lista: ContratoAcompanhado[] }>("/api/rainbow-excluidos")
export const salvarRainbowExcluidos = (lista: ContratoAcompanhado[]) =>
  chamar<{ lista: ContratoAcompanhado[] }>("/api/rainbow-excluidos", { method: "PUT", body: JSON.stringify(lista) })

export interface OutlookAuto {
  ativo: boolean
  intervaloMin: number
  /** com o Outlook fechado a coleta abre um sem janela e fecha no fim, neste intervalo */
  intervaloFechadoMin: number
  outlookAberto: boolean | null
  ultimaTentativa: string | null
  ultimoOk: string | null
  /** por que a última rodada não atualizou (ex.: "Outlook clássico fechado"); vazio = ok */
  motivo: string
}

export function outlookAuto() {
  return chamar<OutlookAuto>("/api/outlook-auto")
}

/**
 * Senhas dos sistemas (cofre do Windows no PC; fora do Windows, cifrado com a chave do servidor). A senha nunca volta: só "definido".
 * `servidor` no campo: vem da variável de ambiente do servidor (vence a gravada; a tela não deixa gravar por cima).
 */
export interface CampoCredencial { chave: string; rotulo: string; secreto: boolean; opcional: boolean; definido: boolean; valor?: string; servidor?: boolean }
export interface CredencialSistema { id: string; rotulo: string; dica?: string; campos: CampoCredencial[]; completo: boolean; salvoEm: string | null }
/** `cifra`: presente fora do Windows (AES-256-GCM com a chave local do servidor); ausente, é o DPAPI do Windows. */
export interface Credenciais { arquivo: string; sistemas: CredencialSistema[]; cifra?: string }

export const credenciais = () => chamar<Credenciais>("/api/credenciais")
/** Senha vazia mantém a guardada; texto vazio apaga o campo. */
export const salvarCredencial = (id: string, valores: Record<string, string>) =>
  chamar<Credenciais>(`/api/credenciais/${id}`, { method: "PUT", body: JSON.stringify({ valores }) })
export const apagarCredencial = (id: string) => chamar<Credenciais>(`/api/credenciais/${id}`, { method: "DELETE" })
/** Só o login: ok true/false, ou null quando o sistema só testa na coleta (Zeev, SAP). */
export const testarCredencial = (id: string) => chamar<{ ok: boolean | null; mensagem: string }>(`/api/credenciais/${id}/testar`, { method: "POST" })
/** Backup do cofre: as senhas saem cifradas com a senha que você escolher (AES-GCM). */
export const exportarCofre = (senha: string) => chamar<{ arquivo: unknown }>("/api/credenciais/exportar", { method: "POST", body: JSON.stringify({ senha }) })
export const importarCofre = (senha: string, arquivo: unknown) => chamar<Credenciais>("/api/credenciais/importar", { method: "POST", body: JSON.stringify({ senha, arquivo }) })

/** Saúde de cada coleta (painel em Configurar). */
export interface SaudeFonte { ultimaOk: string | null; ultimaFalha: string | null; execucoes: number; taxaFalha: number | null; duracaoMediaMs: number | null; bytes: number; dias: number; ok: boolean | null; erro: string | null }
export const saude = () => chamar<Record<string, SaudeFonte>>("/api/saude")

/** O que a Central fez fora dela (portal, Outlook) e nas senhas. */
export interface Auditoria { quando: string; acao: string; [k: string]: unknown }
export const auditoria = () => chamar<Auditoria[]>("/api/auditoria")

/** SAP dia a dia (curva do PEP, RC parada, previsão de estouro). */
export const serieSap = () => chamar<DiaSap[]>("/api/series/sap")
/** Documentos parados no GreenDocs, um ponto por semana (tendência da Hoje). */
export const serieDocsParados = () => chamar<{ data: string; parados: number; pilha?: { rotulo: string; valor: number }[]; porProjeto?: { rotulo: string; valor: number; partes?: { rotulo: string; valor: number }[] }[] }[]>("/api/series/greendocs")

/** Resumo do business case para apresentação, feito pelo Claude e guardado (cache por FAST). */
export const resumoFast = (numero: number, refazer = false) => chamar<{ texto: string; geradoEm: string }>(`/api/resumo-fast/${numero}${refazer ? "?refazer=1" : ""}`, { method: "POST" })
export const resumoFastGuardado = (numero: number) => chamar<{ texto: string; geradoEm: string } | null>(`/api/resumo-fast/${numero}`)

/** Ata: rascunho no Outlook para os convidados (nunca envia) e #tags/@pessoas pelo Claude. */
export const rascunhoAta = (notaId: string) => chamar<{ ok: boolean; para: string[] }>(`/api/notas/${encodeURIComponent(notaId)}/rascunho`, { method: "POST" })
/** Proposta da IA para a aba Notas (29/11/2026): o usuário revisa antes de gravar. prazo null = "sem prazo". */
export interface Organizacao { decisoes: string[]; combinados: { texto: string; quem: string | null; prazo: string | null }[]; riscos: string[] }
export const organizarNota = (dados: { texto: string; projetoId: string; data: string }) => chamar<Organizacao>("/api/notas/organizar", { method: "POST", body: JSON.stringify(dados) })
/** APP com IA (29/11/2026): proposta para o usuário revisar. P e G de 1 a 10 ou null; fase do formulário ou null. */
export interface RiscoSugerido { etapa: string | null; fase: "PREPARATIVO" | "EXECUÇÃO" | null; problema: string; p: number | null; g: number | null; motivo: string | null; causa: string | null; acao: string | null }
export type MelhoriaRisco = Omit<RiscoSugerido, "etapa" | "fase">
export const riscosDaAtividade = (dados: { atividade: string; appId: string }) => chamar<{ linhas: RiscoSugerido[]; motor: "claude" | "groq" }>("/api/apps/ia/riscos", { method: "POST", body: JSON.stringify(dados), signal: AbortSignal.timeout(250000) })
export const melhorarRisco = (dados: { appId: string; linha: { etapa?: string; problema?: string; causa?: string; acao?: string } }) => chamar<MelhoriaRisco & { motor: "claude" | "groq" }>("/api/apps/ia/melhorar", { method: "POST", body: JSON.stringify(dados), signal: AbortSignal.timeout(250000) })
export const etiquetarNota = (notaId: string) => chamar<import("./tipos").Nota>(`/api/notas/${encodeURIComponent(notaId)}/etiquetar`, { method: "POST" })

export interface PcCentral {
  pc: string
  este: boolean
  visto: string
  servidorDesde: string
  memoriaLivreGB: number
  memoriaTotalGB: number
  coletas: Record<string, { ok?: string; falha?: string; pulado?: string }>
  backupCofre: string | null
}
export const pcs = () => chamar<PcCentral[]>("/api/pcs")

/** Diagnóstico deste PC (Integrações): cada item com ok (true), falha (false) ou "não se aplica" (null). */
export interface Diagnostico {
  pc: string
  quando: string
  ok: boolean
  falhas: number
  itens: { nome: string; ok: boolean | null; detalhe: string; dica?: string }[]
}
export const diagnostico = () => chamar<Diagnostico>("/api/diagnostico")

/** Arquivo do documento no GreenDocs (PDF abre no painel). */
export const urlArquivoGreendocs = (docId: number | string) => `/api/greendocs/arquivo/${docId}`

/** Gera o pptx da programação semanal no servidor e devolve o arquivo para baixar. */
export async function slideProgramacao(dados: unknown): Promise<{ blob: Blob; nome: string; caminho: string }> {
  const res = await fetch("/api/programacao/slide", { method: "POST", headers: { "Content-Type": "application/json", "X-Central": "1" }, body: JSON.stringify(dados) })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).erro ?? `Erro ${res.status}`)
  const caminho = decodeURIComponent(res.headers.get("X-Arquivo") ?? "")
  return { blob: await res.blob(), nome: caminho.split(/[\\/]/).pop() || "Slide_Programacao.pptx", caminho }
}

/** IA dos textos (29/11/2026): Groq se a chave estiver em Configurar, senão o Claude deste PC. */
export const iaQual = () => chamar<{ motor: "groq" | "claude"; modelo?: string }>("/api/ia/qual")
export interface UsoIa {
  motor: "groq" | "claude"; modelo?: string
  hoje: { pedidos: number; tokens: number }
  limites: { pedidosMin: number; pedidosDia: number; tokensMin: number; tokensDia: number }
  groq: { limiteDia: number | null; restantesDia: number | null; renovaDiaSeg: number | null; limiteMin: number | null; restantesMin: number | null; renovaMinSeg: number | null; em: string } | null
}
export const usoIa = () => chamar<UsoIa>("/api/ia/uso")
export const melhorarTexto = (html: string) => chamar<{ html: string; motor: string; modelo?: string }>("/api/ia/melhorar", { method: "POST", body: JSON.stringify({ html }), signal: AbortSignal.timeout(130000) })

/** anexos: só PPTX gerados pela Central na pasta dos reports (o servidor recusa outro caminho). */
export function criarRascunho(dados: { para?: string; cc?: string; assunto: string; html: string; anexos?: string[] }) {
  return chamar<{ id: string; para?: string; assunto?: string }>("/api/rascunho", { method: "POST", body: JSON.stringify(dados) })
}

/** PPTX do report mensal de um cliente (o servidor grava na pasta Report Mensal e devolve o arquivo). */
export async function pptxReport(dados: unknown): Promise<{ blob: Blob; nome: string; caminho: string }> {
  const res = await fetch("/api/reports/pptx", { method: "POST", headers: { "Content-Type": "application/json", "X-Central": "1" }, body: JSON.stringify(dados), signal: AbortSignal.timeout(120000) })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).erro ?? `Erro ${res.status}`)
  const caminho = decodeURIComponent(res.headers.get("X-Arquivo") ?? "")
  return { blob: await res.blob(), nome: caminho.split(/[\\/]/).pop() || "Report.pptx", caminho }
}

/** As divisões das pessoas (lista editável na tela Pessoas). */
export const divisoes = () => chamar<{ lista: string[] }>("/api/divisoes")
export const gravarDivisoes = (lista: string[]) => chamar<{ lista: string[] }>("/api/divisoes", { method: "PUT", body: JSON.stringify({ lista }) })

/** Paradas gerais de G1 e G2 (tela Hoje). Gravar manda a versão lida; 409 = o outro PC gravou depois. */
export const paradas = () => chamar<import("./tipos").Paradas>("/api/paradas")
export const gravarParadas = (p: import("./tipos").Paradas, versao?: string) =>
  chamar<import("./tipos").Paradas>("/api/paradas", { method: "PUT", body: JSON.stringify({ paradas: { G1: p.G1, G2: p.G2 }, versao }) })
/** Avanço físico do cronograma de cada projeto ativo com cronograma ligado (a 1ª leitura de um .mpp pode demorar). */
export const resumosCronogramas = () => chamar<Record<string, import("./tipos").AvancoFisico>>("/api/cronogramas/resumos", { signal: AbortSignal.timeout(300000) })
/** Procura um documento no GreenDocs pelo número (para ligar um termo à mão). */
export const buscarTermoGreendocs = (texto: string) =>
  chamar<{ docId: number; item: string; rev?: string; etapa?: string; concluido: boolean; comQuem?: string; desde?: string; proximo?: string; proximaEtapa?: string; proximoFim?: boolean }[]>(`/api/greendocs/termo?texto=${encodeURIComponent(texto)}`, { signal: AbortSignal.timeout(90000) })
/** Termos aprovados já baixados para a pasta de cada projeto: projeto -> "gd:<docId>" -> { rel }. */
export const arquivosBaixados = () => chamar<Record<string, Record<string, { tipo: string; item: string; rev?: string; rel: string }>>>("/api/arquivos-baixados")

/** O que dá para importar para o cadastro de pessoas (Organograma, Status Engenharia, apelidos do GreenDocs). */
export const importarPessoas = () => chamar<{ fontes: { fonte: string; pessoas?: number; erro?: string }[]; pessoas: import("./pessoas").PessoaImportada[] }>("/api/pessoas/importar")

/** Slide PPTX do organograma da equipe do projeto (o layout é o mesmo da tela e do PNG). */
export async function organogramaPptx(dados: { titulo: string; layout: unknown }): Promise<{ blob: Blob; nome: string }> {
  const res = await fetch("/api/organograma/pptx", { method: "POST", headers: { "Content-Type": "application/json", "X-Central": "1" }, body: JSON.stringify(dados), signal: AbortSignal.timeout(60000) })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).erro ?? `Erro ${res.status}`)
  const caminho = decodeURIComponent(res.headers.get("X-Arquivo") ?? "")
  return { blob: await res.blob(), nome: caminho.split(/[\\/]/).pop() || "Equipe.pptx" }
}

/** Nomes das pastas de projeto em empresa.pastaProjetos (só os nomes). */
export const pastasProjetos = () => chamar<{ pasta: string; pastas: string[]; daColeta?: DaColetaArquivos }>("/api/projetos-pastas")

/** Ata do KOM interno de passagem para a implantação: o servidor grava na pasta do projeto e devolve o .xlsx. */
export async function ataImplantacao(id: string, dados: { celulas: unknown; hoje: string }): Promise<{ blob: Blob; nome: string; caminho: string }> {
  const res = await fetch(`/api/projetos/${encodeURIComponent(id)}/ata-implantacao`, { method: "POST", headers: { "Content-Type": "application/json", "X-Central": "1" }, body: JSON.stringify(dados), signal: AbortSignal.timeout(60000) })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).erro ?? `Erro ${res.status}`)
  const caminho = decodeURIComponent(res.headers.get("X-Arquivo") ?? "")
  return { blob: await res.blob(), nome: caminho.split(/[\\/]/).pop() || "Ata KOM interno.xlsx", caminho }
}

/** Nomes dos cronogramas (.mpp) da pasta da carteira: só nomes, nenhum é aberto. */
export const cronogramasArquivos = () => chamar<{ pasta: string; arquivos: string[]; daColeta?: import("./tipos").DaColeta }>("/api/cronogramas/arquivos")
/** O cronograma ligado ao projeto (só ele é lido): físico, término, curva prevista e marcos. */
export const cronogramaDoProjeto = (id: string) => chamar<import("./tipos").ResumoCronograma>(`/api/projetos/${encodeURIComponent(id)}/cronograma`, { signal: AbortSignal.timeout(180000) })

/** Prévia do report (o PowerPoint deste PC exporta cada slide como imagem; fica 1 h no %TEMP%). */
export const previaReport = (dados: unknown) =>
  chamar<{ id: string; slides: number }>("/api/reports/previa", { method: "POST", body: JSON.stringify(dados), signal: AbortSignal.timeout(240000) })
export const urlPreviaReport = (id: string, n: number) => `/api/reports/previa/${encodeURIComponent(id)}/${n}`

/** Foto do report de um projeto: vai em base64 dentro do JSON; volta o nome gravado. */
export const enviarFotoReport = (reportId: string, nome: string, base64: string) =>
  chamar<{ nome: string }>(`/api/reports/fotos/${encodeURIComponent(reportId)}`, { method: "POST", body: JSON.stringify({ nome, base64 }), signal: AbortSignal.timeout(120000) })
export interface ArquivoProjeto { rel: string; nome: string; dir: string; tamanho: number; modificado: string | null }
/** Aba Arquivos: o que tem na pasta do projeto no OneDrive (só nomes, datas e tamanhos). */
export const arquivosProjeto = (projetoId: string) =>
  chamar<{ pasta: string; arquivos: ArquivoProjeto[]; cortado: boolean }>(`/api/projetos/${encodeURIComponent(projetoId)}/arquivos`, { signal: AbortSignal.timeout(60000) })
/** Abre o arquivo (rel) no programa do Windows, ou mostra ele marcado na pasta; sem rel, abre a pasta. */
export const abrirArquivoProjeto = (projetoId: string, rel?: string, mostrar = false) =>
  chamar<{ ok: boolean; url?: string }>(`/api/projetos/${encodeURIComponent(projetoId)}/abrir`, { method: "POST", body: JSON.stringify({ rel, mostrar }) })
/** Arquivo arrastado para a página do projeto: vai para a pasta do projeto (ou a subpasta dir dela) no OneDrive (nunca sobrescreve). */
export const enviarArquivoProjeto = (projetoId: string, nome: string, base64: string, dir?: string) =>
  chamar<{ arquivo: string; nome: string }>(`/api/projetos/${encodeURIComponent(projetoId)}/arquivo`, { method: "POST", body: JSON.stringify({ nome, base64, dir }), signal: AbortSignal.timeout(180000) })
/** Na nuvem a lista vem do PC do trabalho (02/12/2026): qual PC e quando; os arquivos abrem no SharePoint. */
export interface DaColetaArquivos { pc: string; em: string | null }
export interface PastaItem { nome: string; rel: string; itens: number; novos: number; modificado: string | null }
export interface PastaArquivo { nome: string; rel: string; tamanho: number; modificado: string | null }
/** Um nível da pasta do projeto, como o Explorer: subpastas (inclusive vazias) e arquivos. rel vazio = raiz. */
export const pastaProjeto = (projetoId: string, rel = "", desde?: string) =>
  chamar<{ rel: string; pastas: PastaItem[]; arquivos: PastaArquivo[]; daColeta?: DaColetaArquivos }>(`/api/projetos/${encodeURIComponent(projetoId)}/pasta?rel=${encodeURIComponent(rel)}&desde=${encodeURIComponent(desde ?? "")}`, { signal: AbortSignal.timeout(60000) })
/** Quantos arquivos do projeto mudaram desde a última visita à aba Arquivos. */
export const novidadesProjeto = (projetoId: string, desde: string) =>
  chamar<{ novos: number }>(`/api/projetos/${encodeURIComponent(projetoId)}/novidades?desde=${encodeURIComponent(desde)}`, { signal: AbortSignal.timeout(60000) })
export type EstadoOneDrive = "nuvem" | "local" | "fixo" | "sincronizando" | "erro" | "aviso" | "excluido"
/** Status do OneDrive de cada item de uma subpasta (nome do item = estado). */
export const statusOneDriveProjeto = (projetoId: string, rel = "") =>
  chamar<Record<string, EstadoOneDrive>>(`/api/projetos/${encodeURIComponent(projetoId)}/status-onedrive?rel=${encodeURIComponent(rel)}`, { signal: AbortSignal.timeout(40000) })
/** Busca no conteúdo dos arquivos do projeto: o que o índice já leu e o andamento da leitura. */
export const conteudoProjeto = (projetoId: string, q: string) =>
  chamar<{ achados: { rel: string; trecho: string }[]; montando: boolean; feitos: number; total: number; pulados: number }>(`/api/projetos/${encodeURIComponent(projetoId)}/conteudo?q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(40000) })
export interface DesenhoGd {
  item: string; rev: string; titulo: string; disciplina: string; etapa: string; tipo: "DE" | "DOC"; docId: number; projetoGd: string
  /** liberado ou no Meridian; false = fluxo em andamento (o botão traz a revisão atual mesmo assim, 02/12/2026) */
  final?: boolean
  situacao: "novo" | "revisao" | "baixado"; anterior?: { rev: string; rel: string }
  /** subpasta onde vai cair ("05 – Desenhos e Projetos › Civil") e se ela ainda vai ser criada */
  destino?: string; pastaNova?: boolean
  /** algum arquivo da pasta já tem o código do item no nome (salvo à mão ou baixado antes) */
  naPasta?: boolean
}
/** Desenhos e documentos liberados ou migrados para o Meridian no GreenDocs do projeto, com o que já foi baixado para a pasta. */
export const desenhosGreendocs = (projetoId: string) =>
  chamar<{ itens: DesenhoGd[] }>(`/api/projetos/${encodeURIComponent(projetoId)}/greendocs-desenhos`, { signal: AbortSignal.timeout(300000) })
/** Baixa os escolhidos para "05 – Desenhos e Projetos\<Disciplina>". */
export const baixarDesenhosGreendocs = (projetoId: string, docIds: number[]) =>
  chamar<{ feitos: { item: string; rev: string; rel: string; superado: string | null }[]; falhas: { item: string; erro: string }[]; pasta: string
    /** nuvem: o PC do trabalho ainda está baixando (segue sozinho; a lista da aba Arquivos atualiza quando ele terminar) */
    emAndamento?: boolean; total?: number }>(
    `/api/projetos/${encodeURIComponent(projetoId)}/greendocs-desenhos`, { method: "POST", body: JSON.stringify({ docIds }), signal: AbortSignal.timeout(900000) })
/** Andamento do último "Trazer do GreenDocs" do projeto (barra da aba Arquivos, 02/12/2026). */
export interface AndamentoGreendocs { situacao: "pendente" | "rodando" | "ok" | "erro" | "cancelado"; feitos: number; falhas: number; total: number; inicio: string; fim?: string; erro?: string }
export const andamentoGreendocs = (projetoId: string) =>
  chamar<{ andamento: AndamentoGreendocs | null }>(`/api/projetos/${encodeURIComponent(projetoId)}/greendocs-andamento`, { signal: AbortSignal.timeout(20000) })
/** Link do SharePoint da pasta do projeto (rel vazio) ou de um arquivo/subpasta dela. */
export const linkSharePointProjeto = (projetoId: string, rel = "") =>
  chamar<{ url: string }>(`/api/projetos/${encodeURIComponent(projetoId)}/sharepoint?rel=${encodeURIComponent(rel)}`, { signal: AbortSignal.timeout(40000) })
export const urlFotoReport =(reportId: string, nome: string) => `/api/reports/fotos/${encodeURIComponent(reportId)}/${encodeURIComponent(nome)}`
export const removerFotoReport = (reportId: string, nome: string) => chamar<void>(urlFotoReport(reportId, nome), { method: "DELETE" })

export function statusIntegracoes() {
  return chamar<StatusIntegracoes>("/api/integracoes/status")
}

// Quadro branco (Excalidraw) do projeto: server/quadros.mjs
export type ImagemQuadro = { id: string; mimeType: string; dataURL: string; created: number }
export type CenaQuadro = { projeto: string; elementos: unknown[]; fundo: Record<string, unknown>; criadoEm: string; atualizadoEm: string }
/** O desenho do projeto, ou null se ainda não tem quadro. */
export async function obterQuadro(projeto: string): Promise<CenaQuadro | null> {
  try { return await chamar<CenaQuadro>(`/api/quadro/${projeto}`) } catch (e) { if (e instanceof Error && /sem quadro/.test(e.message)) return null; throw e }
}
export const imagensQuadro = (projeto: string) => chamar<Record<string, ImagemQuadro>>(`/api/quadro/${projeto}/imagens`)
export const salvarImagemQuadro = (projeto: string, img: ImagemQuadro) =>
  chamar<{ id: string; nova: boolean }>(`/api/quadro/${projeto}/imagem`, { method: "POST", body: JSON.stringify(img) })
/** Grava o desenho; versao = atualizadoEm lido (sem ela, só com forcar). Conflito vira ErroConflito. */
export const salvarQuadro = (projeto: string, elementos: unknown[], fundo: Record<string, unknown>, versao: string | undefined, forcar = false) =>
  chamar<CenaQuadro>(`/api/quadro/${projeto}`, { method: "PUT", body: JSON.stringify({ elementos, fundo, versao, forcar }) })

// Sistema de demandas (Quadro de Notas): sessão, "Entrar", demanda nova (já confirmada na tela) e vínculos com projeto
export interface SessaoDemandas { cloudflare: "ok" | "vencida" | "sem"; sistema: "ok" | "sem-senha" | "recusada"; janelaAberta?: boolean }
export const sessaoDemandas = () => chamar<SessaoDemandas>("/api/demandas/sessao")
/** Sessões conferidas pelo servidor (Zeev), de hora em hora: estado "ok" | "vencida" | "nao-verificado". */
export const sessoes = () => chamar<{ sistema: string; estado: "ok" | "vencida" | "nao-verificado"; texto: string; em?: string }[]>("/api/sessoes")
/** Abre a janela de login manual do Zeev (quem digita é o usuário). */
export const entrarZeev = () => chamar<{ iniciado: boolean }>("/api/sessoes/zeev/entrar", { method: "POST", body: "{}" })
export const entrarDemandas = () => chamar<{ iniciado?: boolean; jaAberto?: boolean }>("/api/demandas/entrar", { method: "POST", body: "{}" })
/** Pela nuvem a demanda vai ao PC do trabalho pela ponte e volta (02/12/2026): até 4 min, com a renovação da Cloudflare. */
const ESPERA_DEMANDA_MS = 240000
export interface CamposNovaDemanda { titulo: string; tipo: string; projetoId: string; sistema: string; descricao: string; forcar?: boolean }
export const criarDemanda = (campos: CamposNovaDemanda) =>
  chamar<{ criada: boolean; erro?: string; duplicada?: Demanda; demanda?: Demanda | null }>("/api/demandas/demandas", { method: "POST", body: JSON.stringify(campos), signal: AbortSignal.timeout(ESPERA_DEMANDA_MS) })
export const vinculosDemandas = () => chamar<Record<string, string>>("/api/demandas/vinculos")
export const vincularDemanda = (demandaId: number, projetoId: string) =>
  chamar<Record<string, string>>("/api/demandas/vinculos", { method: "PUT", body: JSON.stringify({ demandaId, projetoId }) })
// Sistema de demandas: edição de demanda já criada (regra do site: em avaliação e minha). PUT sem confirmado só devolve a prévia.
export interface MudancaDemanda { campo: string; antes: string; depois: string }
export interface DetalheDemanda {
  erro?: string
  demanda: Demanda
  projetoId: string
  informacoes: { texto: string; em?: string }[]
  motivoNaoEditar: string | null
  tipos: string[]
  projetos: { id: string; rotulo: string }[]
  limites: { titulo: number; sistema: number; descricao: number }
}
export interface EdicaoDemanda { titulo: string; tipo: string; projetoId: string; sistema: string; descricao: string }
const rotaDemanda = (codigo: string) => `/api/demandas/demandas/${encodeURIComponent(codigo)}`
export const detalheDemanda = (codigo: string) => chamar<DetalheDemanda>(rotaDemanda(codigo), { signal: AbortSignal.timeout(ESPERA_DEMANDA_MS) })
export const editarDemanda = (codigo: string, campos: EdicaoDemanda, confirmado: boolean) =>
  chamar<{ editada: boolean; previa?: boolean; conferido?: boolean; erro?: string; mudancas?: MudancaDemanda[] }>(rotaDemanda(codigo),
    { method: "PUT", body: JSON.stringify({ ...campos, confirmado }), signal: AbortSignal.timeout(ESPERA_DEMANDA_MS) })
export const melhorarDemanda = (codigo: string, campos: EdicaoDemanda & { informacoes: { texto: string }[]; projeto: string }) =>
  chamar<{ descricao: string }>(`${rotaDemanda(codigo)}/melhorar`, { method: "POST", body: JSON.stringify(campos), signal: AbortSignal.timeout(320000) })

// --- Nova compra no Zeev (03/12/2026): server/rotas/zeev-compra.mjs ------------------------------
export interface RcZeev { processo: "rc-capex"; valores: Record<string, string>; linhas: Record<string, string>[] }
export interface CompraGerada { rc: RcZeev; textos: { justificativa: string; descricoes: string[] }; motorTexto: "ia" | "modelo"; avisoTexto?: string }
/** Uma empresa (contrato) de serviço: nome, final do PEP (01, 04 ou 05) e os campos do formulário. */
export type EmpresaServico = { nome: string; final: string } & Record<string, string>
export interface PadroesCompra { servicos: EmpresaServico[]; equipamento: Record<string, string> }
// ---- tags e materiais (04/12/2026): modelos da planilha do técnico de materiais, destinatário e a planilha do pedido
export interface ColunaModelo { titulo: string; exemplo: string; auto?: boolean }
export interface ModeloMaterial { abas: { nome: string; colunas: ColunaModelo[] }[] }
export interface ConfigMateriais { solicitante: string; consultor: string; para: string; cc: string }
export interface DadosMateriais { modelos: Record<import("./materiais").TipoMaterial, ModeloMaterial | null>; config: ConfigMateriais; outlook: boolean }
export const dadosMateriais = () => chamar<DadosMateriais>("/api/materiais")
export const gravarConfigMateriais = (c: ConfigMateriais) => chamar<ConfigMateriais>("/api/materiais/config", { method: "PUT", body: JSON.stringify(c) })
export const enviarModeloMaterial = (tipo: string, base64: string) =>
  chamar<{ modelos: DadosMateriais["modelos"] }>(`/api/materiais/modelos/${encodeURIComponent(tipo)}`, { method: "PUT", body: JSON.stringify({ base64 }), signal: AbortSignal.timeout(120000) })
export const planilhaMateriais = (projetoId: string, tipo: string, ids: string[]) =>
  chamar<{ nome: string; base64: string }>("/api/materiais/planilha", { ...postar({ projetoId, tipo, ids }), signal: AbortSignal.timeout(120000) })
export const rascunhoMateriais = (projetoId: string, tipo: string, ids: string[]) =>
  chamar<{ ok: boolean; nome: string }>("/api/materiais/rascunho", { ...postar({ projetoId, tipo, ids }), signal: AbortSignal.timeout(120000) })

/** Gerar e o Zeev demoram (a IA e o formulário ao vivo; pela nuvem passa pelo PC): até 4 min. */
const LONGO = () => AbortSignal.timeout(240000)
export const gerarCompra = (dados: { projetoId: string; pep: string; contrato?: string; tipo: "servico" | "equipamento"; itens: import("./novaCompra").ItemApi[]; observacao?: string; datas?: Record<string, string> }) =>
  chamar<CompraGerada>("/api/zeev/compra/gerar", { ...postar(dados), signal: LONGO() })
export const validarCompra = (rc: RcZeev, projetoId: string, pep: string) =>
  chamar<{ ok: boolean; erros: string[]; avisos: string[]; resumo: { rotulo: string; valor: string }[] }>("/api/zeev/compra/validar", { ...postar({ rc, projetoId, pep }), signal: LONGO() })
export const preencherCompra = (rc: RcZeev, projetoId: string, pep: string) =>
  chamar<{ ok: boolean; preenchidos: string[]; vazios: string[]; erros?: string[]; aviso_final?: string }>("/api/zeev/compra/preencher", { ...postar({ rc, projetoId, pep }), signal: LONGO() })
export const lerPadroesCompra = () => chamar<PadroesCompra>("/api/zeev/compra/padroes")
export const gravarPadroesCompra = (p: PadroesCompra) => chamar<PadroesCompra>("/api/zeev/compra/padroes", { method: "PUT", body: JSON.stringify(p) })

// --- Orientações (07/12/2026): páginas públicas de crachá e de visita, anexos e pedidos de visita no Zeev ---
type ResultadoZeevVisita = { ok: boolean; erros?: string[]; avisos?: string[]; resumo?: { rotulo: string; valor: string }[]; vazios?: string[]; aviso_final?: string }

/** Página (ori_cracha, ori_visita) ou padrões do Zeev (ori_zeev); null se ainda não existe. */
export async function lerOrientacao<T>(id: string): Promise<T | null> {
  try { return await chamar<T>(`/api/orientacoes/${id}`) } catch (e) {
    if (e instanceof Error && /não encontrado/i.test(e.message)) return null
    throw e
  }
}
/** Grava com a versão lida (409 se outra aba gravou depois); sem versão (registro novo) grava direto. */
export const salvarOrientacao = <T extends { id: string; atualizadoEm?: string }>(reg: T) =>
  chamar<T>(`/api/orientacoes/${reg.id}`, { method: "PUT", body: JSON.stringify(reg.atualizadoEm ? { dados: reg, versao: reg.atualizadoEm } : { dados: reg, forcar: true }) })
export const anexosOrientacao = (id: string) => chamar<{ nome: string; tamanho: number; modificadoEm: string }[]>(`/api/orientacoes/${id}/anexos`)
export const enviarAnexoOrientacao = (id: string, nome: string, base64: string) =>
  chamar<{ nome: string }>(`/api/orientacoes/${id}/anexo`, { method: "POST", body: JSON.stringify({ nome, base64 }), signal: AbortSignal.timeout(180000) })
export const removerAnexoOrientacao = (id: string, nome: string) => chamar<void>(`/api/orientacoes/${id}/anexo/${encodeURIComponent(nome)}`, { method: "DELETE" })
/** Confere (validar) ou abre o Chrome do PC com o Acesso Visitantes preenchido e parado antes do envio. */
export const visitaNoZeev = (id: string, validar: boolean) =>
  chamar<ResultadoZeevVisita>(`/api/visitas/${id}/zeev`, { method: "POST", body: JSON.stringify({ validar }), signal: AbortSignal.timeout(240000) })

/** Consulta única no Rainbow (tela Terceiros): um contrato ou uma pessoa; o CPF nunca volta (07/12/2026). */
export interface DocPessoaRainbow { grupo?: string; documento: string; situacao?: string; validade?: string; dias?: number; nivel: "ok" | "vencido" | "falta" | "avencer" }
export interface PessoaRainbow { nome: string; empresa: string; funcao?: string; matricula?: string; desligado?: boolean; documentos: DocPessoaRainbow[] }
export interface ConsultaRainbow { id: string; tipo: "contrato" | "pessoa"; busca: string; feitaEm: string; contratos?: RainbowContrato[]; pessoas?: PessoaRainbow[]; alertas?: string[] }
export const consultasRainbow = () => chamar<{ lista: ConsultaRainbow[] }>("/api/rainbow-consultas")
export const consultarRainbow = (tipo: "contrato" | "pessoa", valor: string) =>
  chamar<{ id: string; tarefa: string } & Execucao>("/api/rainbow-consulta", { method: "POST", body: JSON.stringify({ tipo, valor }) })
export const apagarConsultaRainbow = (id: string) =>
  chamar<{ lista: ConsultaRainbow[] }>(`/api/rainbow-consultas/${encodeURIComponent(id)}`, { method: "DELETE" })
