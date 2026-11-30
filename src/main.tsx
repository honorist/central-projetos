import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "./index.css"
import App from "./App"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { HospedeConfirmar } from "@/components/Confirmar"
import { instalarRecargaDeChunk } from "@/lib/abaPreguicosa"

// chunk que sumiu depois de um build novo: recarrega a página uma vez em vez de deixar a aba sem abrir
instalarRecargaDeChunk()

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TooltipProvider delayDuration={200}>
      <App />
      <Toaster richColors position="top-right" />
      <HospedeConfirmar />
    </TooltipProvider>
  </StrictMode>,
)
