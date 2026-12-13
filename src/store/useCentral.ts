// Estado da Central. A fonte da verdade são os JSON no disco; aqui fica só a
// cópia em memória, recarregada quando algo muda (outro PC via OneDrive).

import { create } from "zustand"
import { toast } from "sonner"
import * as api from "@/lib/api"
import { invalidarFonte } from "@/lib/consultas"
import type {
  AnaliseApp, Base, Cliente, Cobrado, Colecao, Conflito, Descarte, Fixado, Nota, Pessoa, Projeto, ReportMensal, Semana, Snapshots, StatusIntegracoes, Tarefa, Visao,
} from "@/lib/tipos"
import type { PedidoVisita } from "@/lib/orientacoes"

type Mapa = {
  projetos: Projeto
  tarefas: Tarefa
  notas: Nota
  pessoas: Pessoa
  visoes: Visao
  descartes: Descarte
  semanas: Semana
  fixados: Fixado
  clientes: Cliente
  reports: ReportMensal
  apps: AnaliseApp
  cobrancas: Cobrado
  visitas: PedidoVisita
}

const COLECOES: Colecao[] = ["projetos", "tarefas", "notas", "pessoas", "visoes", "descartes", "semanas", "fixados", "clientes", "reports", "apps", "cobrancas", "visitas"]
const FONTES = ["sap", "zeev", "greendocs", "alocados", "engv10", "outlook", "rainbow", "demandas", "cronogramas"] as const

export interface ConflitoEdicao {
  colecao: Colecao
  minha: Base
  atual: Base
}

interface Estado {
  carregado: boolean
  offline: boolean
  projetos: Projeto[]
  tarefas: Tarefa[]
  notas: Nota[]
  pessoas: Pessoa[]
  visoes: Visao[]
  descartes: Descarte[]
  semanas: Semana[]
  fixados: Fixado[]
  clientes: Cliente[]
  reports: ReportMensal[]
  apps: AnaliseApp[]
  cobrancas: Cobrado[]
  /** pedidos de visita do formulário público (Orientações); as páginas em si são lidas pela aba */
  visitas: PedidoVisita[]
  conflitosArquivo: Conflito[]
  conflitoEdicao: ConflitoEdicao | null
  snaps: Snapshots
  status: StatusIntegracoes | null
  versoes: Record<string, number>
  /** gravações em andamento (a tela mostra "salvando..." enquanto for maior que zero) */
  salvando: number

  carregar: () => Promise<void>
  /** a carga inicial falhou (servidor local parado ou disco sem resposta): a tela mostra o aviso com "Tentar de novo" */
  falhaCarga: boolean
  verificarMudancas: () => Promise<void>
  criar: <C extends Colecao>(colecao: C, dados: Partial<Mapa[C]>) => Promise<Mapa[C] | null>
  salvar: <C extends Colecao>(colecao: C, registro: Mapa[C]) => Promise<Mapa[C] | null>
  remover: (colecao: Colecao, id: string) => Promise<void>
  /** Volta da lixeira (Desfazer da exclusão ou tela da lixeira). */
  restaurar: (colecao: Colecao, id: string) => Promise<Base | null>
  resolverConflito: (manter: "minha" | "atual") => Promise<void>
}

// Uma gravação por vez por registro, cada uma com a versão que o servidor devolveu na anterior:
// duas edições seguidas antes da primeira resposta não dão mais conflito consigo mesmo.
const filas = new Map<string, Promise<unknown>>()
const versoesConhecidas = new Map<string, string>()
// atualizadoEm que o servidor devolveu na última gravação feita daqui, por registro: a recarga não troca
// o registro da tela por uma cópia lida antes dessa gravação (não é limpo na recarga, ao contrário do de cima)
const minhasGravacoes = new Map<string, string>()

const SNAPS_VAZIOS: Snapshots = { sap: null, zeev: null, greendocs: null, alocados: null, engv10: null, outlook: null, rainbow: null, demandas: null, cronogramas: null }
const EXCLUIDO: Partial<Record<Colecao, string>> = { projetos: "Projeto excluído", tarefas: "Tarefa excluída", notas: "Nota excluída", visoes: "Visão apagada", fixados: "Item desafixado", descartes: "Voltou para a lista", pessoas: "Pessoa excluída", semanas: "Semana excluída", clientes: "Cliente excluído", reports: "Report excluído", apps: "APP excluída" }

function substituir<T extends Base>(lista: T[], r: T): T[] {
  const i = lista.findIndex(x => x.id === r.id)
  if (i < 0) return [...lista, r]
  const nova = lista.slice()
  nova[i] = r
  return nova
}

export const useCentral = create<Estado>((set, get) => {
  /** Lê do disco as coleções pedidas (padrão: todas); as outras ficam como estão. */
  async function carregarColecoes(quais: readonly Colecao[] = COLECOES) {
    const res = await Promise.all(quais.map(c => api.listar<Base>(c)))
    // conflitos de arquivo: os das coleções relidas são os novos; os das outras continuam valendo
    const parcial: Partial<Estado> = { conflitosArquivo: [...get().conflitosArquivo.filter(x => !quais.includes(x.colecao)), ...res.flatMap(r => r.conflitos)] }
    quais.forEach((c, i) => {
      // A lista foi pedida ao servidor ANTES de chegar: se nesse meio tempo um registro foi gravado daqui
      // (ou ainda está gravando), a cópia lida é mais velha que a da tela e não pode entrar por cima dela.
      // Em 27/11/2026 isso apagou campos de uma APP: a recarga devolvia o registro de 1 s antes e a gravação
      // seguinte, montada em cima dele, levava a versão velha para o disco.
      const naTela = new Map((get()[c] as Base[]).map(r => [r.id, r]))
      ;(parcial as Record<string, unknown>)[c] = res[i].registros.map(lido => {
        const chave = `${c}:${lido.id}`
        const meu = naTela.get(lido.id)
        const gravado = minhasGravacoes.get(chave)
        return meu && (filas.has(chave) || (gravado !== undefined && lido.atualizadoEm < gravado)) ? meu : lido
      })
    })
    // o disco é a verdade de novo nessas coleções: a próxima gravação usa o atualizadoEm recém-lido
    for (const k of [...versoesConhecidas.keys()]) if (quais.some(c => k.startsWith(`${c}:`))) versoesConhecidas.delete(k)
    set(parcial)
  }

  /** Snapshots das fontes pedidas (padrão: todas) + situação; as outras ficam como estão. */
  async function carregarIntegracoes(fontes: readonly (typeof FONTES)[number][] = FONTES) {
    const [status, ...lista] = await Promise.all([
      api.statusIntegracoes(),
      ...fontes.map(f => api.snapshot(f).catch(() => null)),
    ])
    set(s => {
      const snaps = { ...s.snaps }
      fontes.forEach((f, i) => {
        ;(snaps as Record<string, unknown>)[f] = lista[i]
      })
      return { status, snaps }
    })
  }

  return {
    carregado: false,
    offline: false,
    falhaCarga: false,
    projetos: [],
    tarefas: [],
    notas: [],
    pessoas: [],
    visoes: [],
    descartes: [],
    semanas: [],
    fixados: [],
    clientes: [],
    reports: [],
    apps: [],
    cobrancas: [],
    visitas: [],
    conflitosArquivo: [],
    conflitoEdicao: null,
    snaps: SNAPS_VAZIOS,
    status: null,
    versoes: {},
    salvando: 0,

    async carregar() {
      try {
        // tudo em paralelo; a rota de versões (a mais sensível ao OneDrive) não pode prender a tela em "Carregando"
        const [versoes] = await Promise.all([api.versoes().catch(() => ({}) as Record<string, number>), carregarColecoes(), carregarIntegracoes()])
        set({ versoes, carregado: true, offline: false, falhaCarga: false })
      } catch {
        set({ carregado: true, offline: true, falhaCarga: true })
      }
    },

    async verificarMudancas() {
      // a carga inicial falhou: em vez de conferir mudanças, tenta carregar tudo de novo (o servidor pode ter voltado)
      if (get().falhaCarga) return get().carregar()
      try {
        const novas = await api.versoes()
        const antigas = get().versoes
        // só a coleção que mudou é relida (antes, uma tarefa nova fazia reler as dez)
        const colecoesMudadas = COLECOES.filter(c => novas[c] !== antigas[c])
        // o servidor manda uma versão por fonte ("integracoes:outlook"): só o snapshot que mudou é baixado
        // de novo (antes, o Outlook sozinho fazia baixar os ~2,5 MB das seis fontes a cada 5 min)
        const porFonte = FONTES.filter(f => `integracoes:${f}` in novas)
        const fontesMudadas = porFonte.length
          ? porFonte.filter(f => novas[`integracoes:${f}`] !== antigas[`integracoes:${f}`])
          : novas.integracoes !== antigas.integracoes ? [...FONTES] : []
        if (colecoesMudadas.length) await carregarColecoes(colecoesMudadas)
        if (fontesMudadas.length) await carregarIntegracoes(fontesMudadas)
        // as buscas avulsas das telas (useQuery com "fonte:<nome>" na chave) são refeitas também
        for (const f of fontesMudadas) void invalidarFonte(f)
        // set só quando algo mudou: `set({ versoes })` a cada 10 s fazia a tela inteira re-renderizar sem motivo
        const mudouAlgo = Object.keys(novas).some(k => novas[k] !== antigas[k]) || Object.keys(antigas).length !== Object.keys(novas).length
        if (mudouAlgo || get().offline) set({ versoes: novas, offline: false })
      } catch {
        if (!get().offline) set({ offline: true })
      }
    },

    async criar(colecao, dados) {
      try {
        const r = await api.criar<Mapa[typeof colecao]>(colecao, dados)
        set({ [colecao]: [...(get()[colecao] as Base[]), r] } as Partial<Estado>)
        return r
      } catch (e) {
        toast.error(`Não foi possível criar: ${(e as Error).message}`)
        return null
      }
    },

    async salvar(colecao, registro) {
      const chave = `${colecao}:${registro.id}`
      const antes = (get()[colecao] as Base[]).find(x => x.id === registro.id)
      // Otimista: a tela muda na hora, o disco confirma em seguida.
      set({ [colecao]: substituir(get()[colecao] as Base[], registro), salvando: get().salvando + 1 } as Partial<Estado>)
      // campo tirado do registro vai como null (JSON não transmite undefined): o servidor apaga a chave
      const dados: Record<string, unknown> = { ...registro }
      for (const k of Object.keys(antes ?? {})) if (!(k in registro)) dados[k] = null
      const anterior = filas.get(chave) ?? Promise.resolve()
      const minha = anterior.catch(() => {}).then(async () => {
        const versao = versoesConhecidas.get(chave) ?? registro.atualizadoEm
        const r = await api.atualizar(colecao, { ...dados, atualizadoEm: versao } as Base)
        versoesConhecidas.set(chave, r.atualizadoEm)
        minhasGravacoes.set(chave, r.atualizadoEm)
        // a tela pode já ter uma edição mais nova na fila: do servidor só entram os carimbos
        const naTela = (get()[colecao] as Base[]).find(x => x.id === r.id)
        set({ [colecao]: substituir(get()[colecao] as Base[], naTela ? { ...naTela, criadoEm: r.criadoEm, atualizadoEm: r.atualizadoEm } : r) } as Partial<Estado>)
        return r
      })
      filas.set(chave, minha)
      try {
        return (await minha) as Mapa[typeof colecao]
      } catch (e) {
        if (e instanceof api.ErroConflito) {
          versoesConhecidas.set(chave, (e.atual as Base).atualizadoEm)
          set({ conflitoEdicao: { colecao, minha: registro, atual: e.atual } })
          return null
        }
        toast.error(`Não foi possível salvar: ${(e as Error).message}`)
        // a gravação falhou: sai da fila antes de reler, para o registro do disco voltar para a tela
        if (filas.get(chave) === minha) filas.delete(chave)
        await carregarColecoes()
        return null
      } finally {
        set({ salvando: Math.max(0, get().salvando - 1) })
        if (filas.get(chave) === minha) filas.delete(chave)
      }
    },

    async remover(colecao, id) {
      set({ [colecao]: (get()[colecao] as Base[]).filter(x => x.id !== id) } as Partial<Estado>)
      versoesConhecidas.delete(`${colecao}:${id}`)
      minhasGravacoes.delete(`${colecao}:${id}`)
      try {
        await api.remover(colecao, id)
        // toda exclusão tem Desfazer: o registro volta da lixeira com o mesmo id (links e fixados continuam valendo)
        toast(EXCLUIDO[colecao] ?? "Excluído", { action: { label: "Desfazer", onClick: () => { get().restaurar(colecao, id) } } })
      } catch (e) {
        toast.error(`Não foi possível remover: ${(e as Error).message}`)
        await carregarColecoes()
      }
    },

    async restaurar(colecao, id) {
      try {
        const r = await api.restaurar<Base>(colecao, id)
        set({ [colecao]: substituir(get()[colecao] as Base[], r) } as Partial<Estado>)
        return r
      } catch (e) {
        toast.error(`Não deu para restaurar: ${(e as Error).message}`)
        return null
      }
    },

    async resolverConflito(manter) {
      const c = get().conflitoEdicao
      if (!c) return
      set({ conflitoEdicao: null })
      if (manter === "atual") {
        set({ [c.colecao]: substituir(get()[c.colecao] as Base[], c.atual) } as Partial<Estado>)
        return
      }
      try {
        const r = await api.sobrescrever(c.colecao, c.minha)
        versoesConhecidas.set(`${c.colecao}:${r.id}`, r.atualizadoEm)
        minhasGravacoes.set(`${c.colecao}:${r.id}`, r.atualizadoEm)
        set({ [c.colecao]: substituir(get()[c.colecao] as Base[], r) } as Partial<Estado>)
      } catch (e) {
        toast.error(`Não deu para manter a sua versão: ${(e as Error).message}`)
        await carregarColecoes()
      }
    },
  }
})

export function nomePessoas(): string[] {
  const { pessoas, projetos } = useCentral.getState()
  const nomes = new Set<string>([...pessoas.map(p => p.nome), ...projetos.map(p => p.responsavel ?? "")])
  nomes.delete("")
  return [...nomes].sort((a, b) => a.localeCompare(b, "pt-BR"))
}
