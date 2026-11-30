// Limite de erro por aba: um erro em qualquer tela (snapshot num formato inesperado, por
// exemplo) derrubava a Central inteira em branco. Agora só a aba mostra o erro, com o botão
// de recarregar, e as outras continuam funcionando.

import { Component, type ErrorInfo, type ReactNode } from "react"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"

export class ErroDaAba extends Component<{ children: ReactNode; nome?: string }, { erro: Error | null }> {
  state = { erro: null as Error | null }
  static getDerivedStateFromError(erro: Error) { return { erro } }
  componentDidCatch(erro: Error, info: ErrorInfo) { console.error(`Erro na aba ${this.props.nome ?? ""}:`, erro, info.componentStack) }
  render() {
    const { erro } = this.state
    if (!erro) return this.props.children
    return (
      <div className="rounded-xl border border-destructive/40 bg-card p-5">
        <p className="flex items-center gap-2 font-semibold text-destructive"><AlertTriangle className="size-4" />Esta aba deu erro</p>
        <p className="mt-1 text-sm text-muted-foreground">O resto da Central continua funcionando. Detalhe: {erro.message}</p>
        <div className="mt-3 flex gap-2">
          <Button size="sm" onClick={() => this.setState({ erro: null })}>Tentar de novo</Button>
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>Recarregar a Central</Button>
        </div>
      </div>
    )
  }
}
