// Build da tela do app "Status Engenharia" (status.html -> status-app/web).
// Mesmo src/ da Central: o quadro e o editor de nomes são os de components/status.
import path from "node:path"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  build: {
    outDir: "status-app/web",
    emptyOutDir: true,
    rollupOptions: { input: path.resolve(import.meta.dirname, "status.html") },
  },
  server: {
    port: 5320,
    open: "/status.html",
    proxy: { "/api": "http://127.0.0.1:4320" },
  },
})
