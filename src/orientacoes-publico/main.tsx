// Página pública de orientação (07/12/2026): /orientacoes/cracha e /orientacoes/visita, sem login.
// Bundle próprio (orientacoes.html): só a página, o formulário de visita e as rotas /api/publico/. Nada do app
// da Central (store, API, menu) entra aqui, e o servidor recusa qualquer outra rota sem sessão.

import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "../index.css"
import { ehSlug } from "@/lib/orientacoes"
import { Aviso, Publica } from "./Publica"

const slug = location.pathname.split("/").filter(Boolean)[1]
createRoot(document.getElementById("root")!).render(
  <StrictMode>{ehSlug(slug) ? <Publica slug={slug} /> : <Aviso texto="Página não encontrada." />}</StrictMode>,
)
