import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "./index.css"
import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import { consultas } from "@/lib/consultas"
import { historico, roteador } from "@/lib/roteador"
import { ligarNavegacao, ligarOuvinte } from "@/lib/rota"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { HospedeConfirmar } from "@/components/Confirmar"
import { instalarRecargaDeChunk } from "@/lib/abaPreguicosa"

// chunk que sumiu depois de um build novo: recarrega a página uma vez em vez de deixar a aba sem abrir
instalarRecargaDeChunk()
ligarNavegacao(caminho => historico.push(caminho))
// o pushState do roteador roda num microtask depois do aviso: lê o endereço já trocado
ligarOuvinte(cb => historico.subscribe(() => { setTimeout(cb, 0) }))

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={consultas}>
      <TooltipProvider delayDuration={200}>
        <RouterProvider router={roteador} />
        <Toaster richColors position="top-right" />
        <HospedeConfirmar />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
)
