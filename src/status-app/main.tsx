import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "../index.css"
import { Toaster } from "@/components/ui/sonner"
import { AppStatus } from "./AppStatus"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppStatus />
    <Toaster richColors position="top-right" />
  </StrictMode>,
)
