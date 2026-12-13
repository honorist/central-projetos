// Roteador da Central (TanStack Router), pelo hash: os endereços continuam #/projetos, #/projeto/p_xxx...
// e funcionam servidos por arquivo, sem configurar o servidor. Toda tela é desenhada pelo App, que lê as
// partes do endereço por useRota (lib/rota): a rota "$" aceita qualquer caminho.
import { createElement } from "react"
import { createHashHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router"
import App from "@/App"

const raiz = createRootRoute({ component: () => createElement(App) })
const inicio = createRoute({ getParentRoute: () => raiz, path: "/" })
const qualquer = createRoute({ getParentRoute: () => raiz, path: "$" })

export const historico = createHashHistory()
export const roteador = createRouter({
  routeTree: raiz.addChildren([inicio, qualquer]),
  history: historico,
  // a rolagem é devolvida por lembrarRolagem (espera a tela crescer e ignora os painéis por cima)
  // função e não false: com false o roteador ainda leva a tela ao topo a cada navegação
  scrollRestoration: () => false,
})

declare module "@tanstack/react-router" {
  interface Register { router: typeof roteador }
}
