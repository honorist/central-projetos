// Cache das buscas das telas (TanStack Query). As coleções da Central (projetos, tarefas...) continuam no
// store (useCentral): lá ficam a gravação otimista, a fila por registro e o conflito de edição. Aqui ficam
// as leituras avulsas (um snapshot, um pedido, a ponte), que antes cada tela buscava num useEffect.
import { QueryClient, queryOptions, useQuery } from "@tanstack/react-query"
import { acessoEu, contratosAcompanhados } from "@/lib/api"

export const consultas = new QueryClient({
  defaultOptions: {
    queries: {
      // a Central confere as versões a cada poucos segundos e invalida o que mudou (ver invalidarFonte)
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
})

/** Uma fonte (sap, zeev...) ganhou snapshot novo: as buscas que dependem dela são refeitas. */
export function invalidarFonte(fonte: string) {
  return consultas.invalidateQueries({ predicate: q => q.queryKey.includes(`fonte:${fonte}`) })
}

/** Usuário logado (permissões); a mesma busca serve a todas as telas que perguntam se é master. */
export function useAcessoEu() {
  return useQuery({ queryKey: ["acesso-eu"], queryFn: acessoEu, staleTime: 5 * 60_000 })
}

/**
 * Contratos escolhidos na aba Contratos (lista null = todos os que a coleta trouxe). O erro sai como erro, não como
 * null: null no cache parecia "sem escolha" e a tela não tentava de novo.
 */
export const consultaContratosAcompanhados = queryOptions({
  queryKey: ["contratos-acompanhados"],
  queryFn: () => contratosAcompanhados().then(r => r.lista),
})
