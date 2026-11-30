// Troca da própria senha (29/11/2026): obrigatória no primeiro acesso (tela cheia) ou pelo menu do topo (janela).

import { useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { minhaSenha, sair } from "@/lib/api"
import { problemaDaSenha } from "@/lib/acesso"
import { CampoAcesso, ErroAcesso, MolduraAcesso } from "./TelaLogin"

function FormTrocarSenha({ aoTrocar }: { aoTrocar: () => void }) {
  const [atual, setAtual] = useState("")
  const [nova, setNova] = useState("")
  const [repetir, setRepetir] = useState("")
  const [erro, setErro] = useState("")
  const [ocupado, setOcupado] = useState(false)
  return (
    <form className="space-y-4" onSubmit={async e => {
      e.preventDefault()
      const problema = problemaDaSenha(nova, repetir)
      if (problema) { setErro(problema); return }
      setErro(""); setOcupado(true)
      try { await minhaSenha(atual, nova); aoTrocar() } catch (x) { setErro((x as Error).message); setOcupado(false) }
    }}>
      <CampoAcesso id="senha-atual" rotulo="Senha atual" type="password" autoComplete="current-password" autoFocus value={atual} onChange={e => setAtual(e.target.value)} />
      <CampoAcesso id="senha-nova" rotulo="Senha nova" type="password" autoComplete="new-password" value={nova} onChange={e => setNova(e.target.value)} />
      <CampoAcesso id="senha-repetir" rotulo="Repetir a senha nova" type="password" autoComplete="new-password" value={repetir} onChange={e => setRepetir(e.target.value)} />
      <ErroAcesso texto={erro} />
      <Button type="submit" className="h-10 w-full text-base" disabled={ocupado}>
        {ocupado && <Loader2 className="size-4 animate-spin" />}Trocar senha
      </Button>
    </form>
  )
}

/** Primeiro acesso (ou senha redefinida pelo master): sem trocar, a Central não abre. */
export function TrocarSenhaObrigatoria() {
  return (
    <MolduraAcesso titulo="Troque a senha inicial para continuar">
      {/* recarrega para o store carregar já com a senha trocada */}
      <FormTrocarSenha aoTrocar={() => window.location.reload()} />
      {/* navegador de outra pessoa: dá para sair sem trocar */}
      <Button type="button" variant="ghost" size="sm" className="mt-3 w-full" onClick={async () => {
        try { await sair(); window.location.reload() } catch (e) { toast.error((e as Error).message) }
      }}>Sair</Button>
    </MolduraAcesso>
  )
}

/** "Trocar senha" do menu do topo. */
export function DialogoTrocarSenha({ aberto, onFechar }: { aberto: boolean; onFechar: () => void }) {
  return (
    <Dialog open={aberto} onOpenChange={a => !a && onFechar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Trocar senha</DialogTitle>
          <DialogDescription>Depois da troca, os outros aparelhos pedem para entrar de novo.</DialogDescription>
        </DialogHeader>
        {aberto && <FormTrocarSenha aoTrocar={() => { toast.success("Senha trocada."); onFechar() }} />}
      </DialogContent>
    </Dialog>
  )
}
