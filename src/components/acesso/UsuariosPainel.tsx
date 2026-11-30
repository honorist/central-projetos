// Tela Usuários em Integrações (29/11/2026), só para o master: criar, redefinir senha, desativar e reativar.

import { useCallback, useEffect, useState } from "react"
import { Loader2, UserPlus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Secao } from "@/components/comum"
import { acessoEu, alterarUsuario, criarUsuario, listarUsuarios } from "@/lib/api"
import { confirmar } from "@/lib/confirmar"
import { eMaster, problemaDaSenha, ROTULO_PAPEL, type Usuario } from "@/lib/acesso"
import { cn } from "@/lib/utils"
import { CampoAcesso, ErroAcesso } from "./TelaLogin"

const AVISO_SENHA = "Passe a senha inicial para a pessoa. No primeiro acesso ela troca."
const quando = (iso?: string) => iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "nunca"

/** Janela do "Novo usuário" (com nome e e-mail) ou do "Redefinir senha" (só a senha inicial). */
function DialogoSenhaInicial({ alvo, onFechar, aoGravar }: {
  alvo: { tipo: "novo" } | { tipo: "redefinir"; usuario: Usuario } | null
  onFechar: () => void
  aoGravar: () => void
}) {
  const [nome, setNome] = useState("")
  const [email, setEmail] = useState("")
  const [senha, setSenha] = useState("")
  const [repetir, setRepetir] = useState("")
  const [erro, setErro] = useState("")
  const [ocupado, setOcupado] = useState(false)
  const [antes, setAntes] = useState(alvo)
  // janela aberta de novo: começa vazia (ajuste de estado no render, como o IndicadorGravacao)
  if (antes !== alvo) { setAntes(alvo); setNome(""); setEmail(""); setSenha(""); setRepetir(""); setErro(""); setOcupado(false) }
  const novo = alvo?.tipo === "novo"
  return (
    <Dialog open={!!alvo} onOpenChange={a => !a && onFechar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{novo ? "Novo usuário" : "Redefinir senha"}</DialogTitle>
          <DialogDescription>{alvo?.tipo === "redefinir" && <><b>{alvo.usuario.nome}</b> ({alvo.usuario.email}). </>}{AVISO_SENHA}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={async e => {
          e.preventDefault()
          if (!alvo) return
          const problema = problemaDaSenha(senha, repetir)
          if (problema) { setErro(problema); return }
          setErro(""); setOcupado(true)
          try {
            if (alvo.tipo === "novo") await criarUsuario({ nome, email, senha })
            else await alterarUsuario(alvo.usuario.id, { senhaNova: senha })
            toast.success(alvo.tipo === "novo" ? "Usuário criado." : "Senha redefinida. As sessões dele foram encerradas.")
            aoGravar(); onFechar()
          } catch (x) { setErro((x as Error).message); setOcupado(false) }
        }}>
          {novo && <CampoAcesso id="usuario-nome" rotulo="Nome" autoComplete="off" autoFocus value={nome} onChange={e => setNome(e.target.value)} />}
          {novo && <CampoAcesso id="usuario-email" rotulo="E-mail" type="email" autoComplete="off" inputMode="email" value={email} onChange={e => setEmail(e.target.value)} />}
          <CampoAcesso id="usuario-senha" rotulo="Senha inicial" type="password" autoComplete="new-password" autoFocus={!novo} value={senha} onChange={e => setSenha(e.target.value)} />
          <CampoAcesso id="usuario-repetir" rotulo="Repetir a senha" type="password" autoComplete="new-password" value={repetir} onChange={e => setRepetir(e.target.value)} />
          <ErroAcesso texto={erro} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onFechar}>Cancelar</Button>
            <Button type="submit" disabled={ocupado}>{ocupado && <Loader2 className="size-4 animate-spin" />}{novo ? "Criar" : "Redefinir senha"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Situacao({ ativo }: { ativo: boolean }) {
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-2xs font-extrabold",
      ativo ? "bg-[var(--marca-verde)]/10 text-[var(--marca-verde-escuro)]" : "bg-muted text-muted-foreground")}>
      {ativo ? "Ativo" : "Desativado"}
    </span>
  )
}

function ListaUsuarios() {
  const [lista, setLista] = useState<Usuario[] | null>(null)
  const [erro, setErro] = useState("")
  const [alvo, setAlvo] = useState<{ tipo: "novo" } | { tipo: "redefinir"; usuario: Usuario } | null>(null)
  const recarregar = useCallback(() => {
    listarUsuarios().then(l => { setLista(l); setErro("") }).catch(e => setErro((e as Error).message))
  }, [])
  useEffect(() => { recarregar() }, [recarregar])
  const mudarAtivo = async (u: Usuario, ativo: boolean) => {
    if (!ativo && !await confirmar({ titulo: `Desativar ${u.nome}?`, texto: "A pessoa sai na hora de todos os aparelhos e não entra mais até ser reativada.", acao: "Desativar", perigo: true })) return
    try { await alterarUsuario(u.id, { ativo }); toast.success(ativo ? "Usuário reativado." : "Usuário desativado."); recarregar() } catch (e) { toast.error((e as Error).message) }
  }
  return (
    <Secao titulo="Usuários" acao={<Button size="sm" onClick={() => setAlvo({ tipo: "novo" })}><UserPlus className="size-4" />Novo usuário</Button>}>
      {erro && <ErroAcesso texto={erro} />}
      {!lista && !erro && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Carregando...</p>}
      {lista && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="py-1">Nome</th><th>E-mail</th><th>Papel</th><th>Último acesso</th><th>Situação</th><th /></tr></thead>
            <tbody>
              {lista.map(u => (
                <tr key={u.id} className="border-t">
                  <td className="py-1.5 pr-3 font-semibold">{u.nome}</td>
                  <td className="pr-3">{u.email}</td>
                  <td className="pr-3">{ROTULO_PAPEL[u.papel]}</td>
                  <td className="whitespace-nowrap pr-3 text-xs text-muted-foreground">{quando(u.ultimoAcesso)}</td>
                  <td className="pr-3"><Situacao ativo={u.ativo} /></td>
                  <td className="py-1.5">
                    {/* o master troca a própria senha pelo menu do topo e não pode ser desativado */}
                    {!eMaster(u) && (
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button variant="outline" size="sm" onClick={() => setAlvo({ tipo: "redefinir", usuario: u })}>Redefinir senha</Button>
                        {u.ativo
                          ? <Button variant="outline" size="sm" onClick={() => mudarAtivo(u, false)}>Desativar</Button>
                          : <Button variant="outline" size="sm" onClick={() => mudarAtivo(u, true)}>Reativar</Button>}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <DialogoSenhaInicial alvo={alvo} onFechar={() => setAlvo(null)} aoGravar={recarregar} />
    </Secao>
  )
}

/** Em Integrações: só aparece para o master (o servidor também recusa os outros). */
export function UsuariosPainel() {
  const [master, setMaster] = useState(false)
  useEffect(() => { acessoEu().then(u => setMaster(eMaster(u))).catch(() => setMaster(false)) }, [])
  return master ? <ListaUsuarios /> : null
}
